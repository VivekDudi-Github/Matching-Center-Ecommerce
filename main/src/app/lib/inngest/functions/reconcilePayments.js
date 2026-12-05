
import { cron } from "inngest";
import { inngest } from "../client";
import { prisma } from "@/app/lib/prisma";

const CAPTURE_STALE_MS = 60 * 1000;
const WEBHOOK_STALE_MS = 20 * 1000;

const BATCH_SIZE = 50;
const MAX_WEBHOOK_ATTEMPTS = 8;

class RazorpayApiError extends Error {
  constructor(message, statusCode = null) {
    super(message);
    this.name = "RazorpayApiError";
    this.statusCode = statusCode;
  }
}

/* -------------------------------------------------------
   RAZORPAY API
------------------------------------------------------- */

function getRazorpayCredentials() {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;

  if (!keyId || !keySecret) {
    throw new Error("RAZORPAY_CREDENTIALS_MISSING");
  }

  return {
    authorization:
      "Basic " +
      Buffer.from(`${keyId}:${keySecret}`).toString("base64"),
  };
}

async function razorpayRequest(path, { method = "GET", body } = {}) {
  const credentials = getRazorpayCredentials();

  let response;

  try {
    response = await fetch(
      `https://api.razorpay.com/v1${path}`,
      {
        method,
        headers: {
          Authorization: credentials.authorization,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: body ? JSON.stringify(body) : undefined,
        cache: "no-store",
      }
    );
  } catch {
    throw new RazorpayApiError("RAZORPAY_NETWORK_ERROR");
  }

  const data = await response.json().catch(() => null);

  if (!response.ok) {
    throw new RazorpayApiError(
      data?.error?.description || "RAZORPAY_API_ERROR",
      response.status
    );
  }

  if (!data || typeof data !== "object") {
    throw new RazorpayApiError("INVALID_RAZORPAY_RESPONSE");
  }

  return data;
}

async function fetchRazorpayPayment(paymentId) {
  return razorpayRequest(
    `/payments/${encodeURIComponent(paymentId)}`
  );
}

async function captureRazorpayPayment(paymentId, amountPaise) {
  return razorpayRequest(
    `/payments/${encodeURIComponent(paymentId)}/capture`,
    {
      method: "POST",
      body: {
        amount: amountPaise,
        currency: "INR",
      },
    }
  );
}

/* -------------------------------------------------------
   PAYMENT VALIDATION
------------------------------------------------------- */

// Prisma Decimal -> exact integer paise.
// Avoids floating-point conversion for payment amounts.
function amountToPaise(value) {
  const raw = value?.toString();

  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(raw || "");

  if (!match) {
    throw new Error("INVALID_INTERNAL_PAYMENT_AMOUNT");
  }

  const rupees = BigInt(match[1]);
  const paise = BigInt((match[2] || "").padEnd(2, "0") || "0");

  const result = rupees * 100n + paise;

  if (result > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("PAYMENT_AMOUNT_TOO_LARGE");
  }

  return Number(result);
}

function paymentMatchesInternalRecords(remote, attempt, payment) {
  try {
    const attemptAmount = amountToPaise(attempt.amount);
    const paymentAmount = amountToPaise(payment.amount);

    return (
      remote?.id === attempt.gatewayPaymentId &&
      remote?.order_id === payment.gatewayOrderId &&
      remote?.currency === "INR" &&
      Number.isSafeInteger(Number(remote?.amount)) &&
      Number(remote.amount) === attemptAmount &&
      attemptAmount === paymentAmount
    );
  } catch {
    return false;
  }
}

function isCaptured(remote) {
  return (
    remote?.status === "captured" &&
    remote?.captured === true
  );
}

function isCancelledOrder(order) {
  return ["Cancelled", "CancelRequested"].includes(order.status);
}

/* -------------------------------------------------------
   DATABASE LOCKING

   Keep the lock order consistent with your webhook worker:

   Order -> InventoryReservation -> Payment -> PaymentAttempt

------------------------------------------------------- */

async function lockAttemptContext(tx, attemptId) {
  // Read IDs first so we know which rows to lock.
  const pointer = await tx.paymentAttempt.findUnique({
    where: { id: attemptId },
    select: {
      id: true,
      paymentId: true,
      payment: {
        select: {
          id: true,
          orderId: true,
        },
      },
    },
  });

  if (!pointer) return null;

  const orderId = pointer.payment.orderId;
  const paymentId = pointer.paymentId;

  await tx.$queryRaw`
    SELECT "id"
    FROM "Order"
    WHERE "id" = ${orderId}
    FOR UPDATE
  `;

  await tx.$queryRaw`
    SELECT "id"
    FROM "InventoryReservation"
    WHERE "orderId" = ${orderId}
    FOR UPDATE
  `;

  await tx.$queryRaw`
    SELECT "id"
    FROM "Payment"
    WHERE "id" = ${paymentId}
    FOR UPDATE
  `;

  await tx.$queryRaw`
    SELECT "id"
    FROM "PaymentAttempt"
    WHERE "id" = ${attemptId}
    FOR UPDATE
  `;

  // Read fresh values after acquiring locks.
  const attempt = await tx.paymentAttempt.findUnique({
    where: { id: attemptId },
    include: {
      payment: true,
    },
  });

  if (!attempt) return null;

  const payment = attempt.payment;

  const order = await tx.order.findUnique({
    where: { id: payment.orderId },
  });

  const reservation = await tx.inventoryReservation.findUnique({
    where: { orderId },
  });

  return {
    attempt,
    payment,
    order,
    reservation,
  };
}

/* -------------------------------------------------------
   WEBHOOK EVENT STATE
------------------------------------------------------- */

async function updateRelatedWebhookEvents(
  tx,
  gatewayPaymentId,
  status,
  errorMessage = null
) {
  if (!gatewayPaymentId) return;

  const isReview = status === "REVIEW_REQUIRED";

  await tx.webhookEvent.updateMany({
    where: {
      gatewayPaymentId,
      ...(isReview
        ? {
            status: {
              not: "IGNORED",
            },
          }
        : {
            status: {
              in: ["PENDING", "PROCESSING", "FAILED"],
            },
          }),
    },
    data: {
      status,
      processedAt: status === "PROCESSED" ? new Date() : null,
      lastError: errorMessage,
    },
  });
}

/* -------------------------------------------------------
   CAPTURED PAYMENT FINALIZATION
------------------------------------------------------- */

async function finalizeCapturedAttempt(attemptId, remotePayment) {
  return prisma.$transaction(async (tx) => {
    const context = await lockAttemptContext(tx, attemptId);

    if (!context) {
      return { action: "ATTEMPT_NOT_FOUND" };
    }

    const {
      attempt,
      payment,
      order,
      reservation,
    } = context;

    const gatewayPaymentId = attempt.gatewayPaymentId;

    if (!paymentMatchesInternalRecords(remotePayment, attempt, payment)) {
      return { action: "IDENTITY_MISMATCH" };
    }

    if (!isCaptured(remotePayment)) {
      return { action: "NOT_CAPTURED" };
    }

    // Already finalized for this exact Razorpay payment ID.
    if (attempt.status === "CAPTURED") {
      return { action: "ALREADY_CAPTURED" };
    }

    // Check who originally won before updating this attempt.
    const winningAttempt = await tx.paymentAttempt.findFirst({
      where: {
        paymentId: payment.id,
        status: "CAPTURED",
      },
      orderBy: {
        createdAt: "asc",
      },
      select: {
        gatewayPaymentId: true,
      },
    });

    await tx.paymentAttempt.update({
      where: { id: attempt.id },
      data: {
        status: "CAPTURED",
        capturedAt: new Date(),
        failureCode: null,
        failureDescription: null,
      },
    });

    // The aggregate payment was already paid by another attempt.
    // This payment is a second collection and needs review/refund.
    if (payment.status === "Paid") {
      if (winningAttempt?.gatewayPaymentId === gatewayPaymentId) {
        await updateRelatedWebhookEvents(
          tx,
          gatewayPaymentId,
          "PROCESSED"
        );

        return { action: "ALREADY_PAID_BY_THIS_ATTEMPT" };
      }

      await updateRelatedWebhookEvents(
        tx,
        gatewayPaymentId,
        "REVIEW_REQUIRED",
        "ORDER_ALREADY_PAID_BY_ANOTHER_ATTEMPT"
      );

      return { action: "DUPLICATE_CAPTURE_REQUIRES_REVIEW" };
    }

    // Do not overwrite an already-refunded aggregate payment.
    if (payment.status === "Refunded") {
      await updateRelatedWebhookEvents(
        tx,
        gatewayPaymentId,
        "REVIEW_REQUIRED",
        "CAPTURED_PAYMENT_ALREADY_REFUNDED"
      );

      return { action: "REFUNDED_PAYMENT_REQUIRES_REVIEW" };
    }

    // Money has been captured, so record that financial fact.
    await tx.payment.update({
      where: { id: payment.id },
      data: { status: "Paid" },
    });

    // Captured money does not automatically make an invalid
    // or cancelled order eligible for fulfilment.
    if (
      isCancelledOrder(order) ||
      !reservation ||
      reservation.status === "RELEASED"
    ) {
      await updateRelatedWebhookEvents(
        tx,
        gatewayPaymentId,
        "REVIEW_REQUIRED",
        "PAYMENT_CAPTURED_BUT_ORDER_OR_RESERVATION_IS_NOT_ELIGIBLE"
      );

      return { action: "CAPTURED_REQUIRES_REVIEW" };
    }

    // HELD means stock is still reserved. CLAIMED means a capture
    // operation owns the reservation. Both can become CONSUMED.
    if (
      ["HELD", "CLAIMED"].includes(reservation.status)
    ) {
      await tx.inventoryReservation.update({
        where: { id: reservation.id },
        data: {
          status: "CONSUMED",
          consumedAt: new Date(),
        },
      });
    }

    // Do not regress later order statuses.
    if (order.status === "Pending") {
      await tx.order.update({
        where: { id: order.id },
        data: {
          status: "Confirmed",
        },
      });
    }

    await updateRelatedWebhookEvents(
      tx,
      gatewayPaymentId,
      "PROCESSED"
    );

    return { action: "CAPTURE_FINALIZED" };
  });
}

/* -------------------------------------------------------
   MARK A DEFINITIVELY FAILED PAYMENT ATTEMPT
------------------------------------------------------- */

async function markAttemptFailed(attemptId, remotePayment) {
  return prisma.$transaction(async (tx) => {
    const context = await lockAttemptContext(tx, attemptId);

    if (!context) {
      return { action: "ATTEMPT_NOT_FOUND" };
    }

    const {
      attempt,
      payment,
      reservation,
    } = context;

    if (
      ["CAPTURED", "REFUNDED"].includes(attempt.status)
    ) {
      return { action: "ATTEMPT_ALREADY_FINALIZED" };
    }

    await tx.paymentAttempt.update({
      where: { id: attempt.id },
      data: {
        status: "FAILED",
        failureCode: remotePayment.error_code || "PAYMENT_FAILED",
        failureDescription:
          remotePayment.error_description ||
          remotePayment.error_reason ||
          "Razorpay reports that this payment failed.",
      },
    });

    // A different unresolved attempt may still own the reservation.
    const otherActiveAttempts = await tx.paymentAttempt.count({
      where: {
        paymentId: payment.id,
        id: { not: attempt.id },
        status: {
          in: [
            "AUTHORIZED",
            "CAPTURE_PENDING",
            "REVIEW_REQUIRED",
          ],
        },
      },
    });

    if (
      otherActiveAttempts === 0 &&
      payment.status !== "Paid" &&
      payment.status !== "Refunded" &&
      reservation?.status === "CLAIMED"
    ) {
      // Do not restore inventory here.
      // Return the reservation to HELD so the existing expiry worker
      // can release it at reverseAt if no new attempt succeeds.
      await tx.inventoryReservation.update({
        where: { id: reservation.id },
        data: {
          status: "HELD",
          claimedAt: null,
        },
      });
    }

    if (payment.status === "Processing") {
      await tx.payment.update({
        where: { id: payment.id },
        data: { status: "Pending" },
      });
    }

    await updateRelatedWebhookEvents(
      tx,
      attempt.gatewayPaymentId,
      "PROCESSED"
    );

    return { action: "ATTEMPT_FAILED" };
  });
}

/* -------------------------------------------------------
   MARK AN ATTEMPT FOR MANUAL REVIEW
------------------------------------------------------- */

async function markAttemptReviewRequired(
  attemptId,
  errorCode,
  description
) {
  return prisma.$transaction(async (tx) => {
    const context = await lockAttemptContext(tx, attemptId);

    if (!context) {
      return { action: "ATTEMPT_NOT_FOUND" };
    }

    const { attempt } = context;

    // Never regress a successfully captured attempt.
    if (
      ["CAPTURED", "REFUNDED"].includes(attempt.status)
    ) {
      return { action: "ATTEMPT_ALREADY_FINALIZED" };
    }

    await tx.paymentAttempt.update({
      where: { id: attempt.id },
      data: {
        status: "REVIEW_REQUIRED",
        failureCode: errorCode,
        failureDescription: description,
      },
    });

    await updateRelatedWebhookEvents(
      tx,
      attempt.gatewayPaymentId,
      "REVIEW_REQUIRED",
      description
    );

    return { action: "REVIEW_REQUIRED" };
  });
}

/* -------------------------------------------------------
   ELIGIBILITY CHECK BEFORE RETRYING CAPTURE

   We only retry capture if the reservation is still CLAIMED
   and the original capture request began before expireAt.

   We deliberately do not hold a DB transaction open while
   calling Razorpay.
------------------------------------------------------- */

async function canRetryCapture(attemptId) {
  return prisma.$transaction(async (tx) => {
    const context = await lockAttemptContext(tx, attemptId);

    if (!context) return false;

    const {
      attempt,
      payment,
      order,
      reservation,
    } = context;

    return (
      attempt.status === "CAPTURE_PENDING" &&
      ["Pending", "Processing"].includes(payment.status) &&
      !isCancelledOrder(order) &&
      reservation?.status === "CLAIMED" &&
      attempt.captureRequestedAt !== null &&
      attempt.captureRequestedAt <= order.expireAt
    );
  });
}

/* -------------------------------------------------------
   UPDATE ATTEMPT TIMESTAMP

   Keeps an unresolved attempt from being fetched/captured
   again on every cron tick.
------------------------------------------------------- */

async function touchPendingAttempt(attemptId) {
  await prisma.paymentAttempt.updateMany({
    where: {
      id: attemptId,
      status: "CAPTURE_PENDING",
    },
    data: {
      status: "CAPTURE_PENDING",
    },
  });
}

/* -------------------------------------------------------
   RECONCILE ONE CAPTURE_PENDING ATTEMPT
------------------------------------------------------- */

async function reconcileOneAttempt(attemptId) {
  const attempt = await prisma.paymentAttempt.findUnique({
    where: { id: attemptId },
    include: {
      payment: {
        include: {
          order: true,
        },
      },
    },
  });

  if (!attempt || attempt.status !== "CAPTURE_PENDING") {
    return { action: "SKIPPED" };
  }

  if (!attempt.gatewayPaymentId) {
    return markAttemptReviewRequired(
      attemptId,
      "MISSING_GATEWAY_PAYMENT_ID",
      "Capture-pending attempt has no Razorpay payment ID."
    );
  }

  const payment = attempt.payment;

  // First fetch: determine the actual Razorpay state.
  const remotePayment = await fetchRazorpayPayment(
    attempt.gatewayPaymentId
  );

  if (
    !paymentMatchesInternalRecords(
      remotePayment,
      attempt,
      payment
    )
  ) {
    return markAttemptReviewRequired(
      attemptId,
      "RAZORPAY_PAYMENT_MISMATCH",
      "Fetched Razorpay payment does not match the internal payment ID, order ID, amount, or currency."
    );
  }

  // The capture may have succeeded even though the original
  // worker did not finish its database transaction.
  if (isCaptured(remotePayment)) {
    return finalizeCapturedAttempt(attemptId, remotePayment);
  }

  // Razorpay definitively reports that this attempt failed.
  if (remotePayment.status === "failed") {
    return markAttemptFailed(attemptId, remotePayment);
  }

  // We only retry capture for an authorized payment.
  if (remotePayment.status !== "authorized") {
    await touchPendingAttempt(attemptId);

    return {
      action: "WAITING_FOR_RAZORPAY_STATE",
      status: remotePayment.status,
    };
  }

  const eligible = await canRetryCapture(attemptId);

  if (!eligible) {
    return markAttemptReviewRequired(
      attemptId,
      "CAPTURE_RETRY_NOT_ELIGIBLE",
      "Payment is still authorized, but the order or inventory reservation is no longer eligible for capture."
    );
  }

  const amountPaise = amountToPaise(attempt.amount);

  let captureResponse = null;
  let captureError = null;

  // Since the GET above confirmed "authorized", retry capture.
  try {
    captureResponse = await captureRazorpayPayment(
      attempt.gatewayPaymentId,
      amountPaise
    );
  } catch (error) {
    captureError = error;
  }

  // A verified captured response is sufficient.
  // No extra GET is necessary on this normal success path.
  if (
    captureResponse &&
    paymentMatchesInternalRecords(
      captureResponse,
      attempt,
      payment
    ) &&
    isCaptured(captureResponse)
  ) {
    return finalizeCapturedAttempt(
      attemptId,
      captureResponse
    );
  }

  // The capture response was absent, ambiguous, or unexpected.
  // Fetch once to determine whether Razorpay captured it anyway.
  const latestPayment = await fetchRazorpayPayment(
    attempt.gatewayPaymentId
  );

  if (
    !paymentMatchesInternalRecords(
      latestPayment,
      attempt,
      payment
    )
  ) {
    return markAttemptReviewRequired(
      attemptId,
      "RAZORPAY_RECONCILIATION_MISMATCH",
      "Payment could not be safely reconciled after the capture request."
    );
  }

  if (isCaptured(latestPayment)) {
    return finalizeCapturedAttempt(
      attemptId,
      latestPayment
    );
  }

  if (latestPayment.status === "failed") {
    return markAttemptFailed(attemptId, latestPayment);
  }

  // A permanent 4xx capture error with the payment still authorized
  // should not be retried indefinitely.
  const permanentClientError =
    captureError?.statusCode >= 400 &&
    captureError?.statusCode < 500 &&
    ![408, 409, 425, 429].includes(captureError.statusCode);

  if (permanentClientError) {
    return markAttemptReviewRequired(
      attemptId,
      "RAZORPAY_CAPTURE_REJECTED",
      captureError.message
    );
  }

  // Still authorized or an inconclusive state:
  // retain CLAIMED inventory and retry reconciliation later.
  await touchPendingAttempt(attemptId);

  return {
    action: "CAPTURE_STILL_UNRESOLVED",
    status: latestPayment.status,
  };
}

/* -------------------------------------------------------
   WEBHOOK INBOX RECOVERY

   The DB write and inngest.send() are not one atomic operation.
   This redelivers webhook records that may have been persisted
   but never successfully dispatched.
------------------------------------------------------- */

async function recoverPendingWebhookEvents() {
  const now = Date.now();

  const staleBefore = new Date(now - WEBHOOK_STALE_MS);

  // Stop repeatedly dispatching records that exhausted retries.
  const exhausted = await prisma.webhookEvent.updateMany({
    where: {
      status: {
        in: ["PENDING", "FAILED"],
      },
      attempts: {
        gte: MAX_WEBHOOK_ATTEMPTS,
      },
    },
    data: {
      status: "REVIEW_REQUIRED",
      lastError: "AUTOMATIC_WEBHOOK_RETRY_LIMIT_REACHED",
    },
  });

  const events = await prisma.webhookEvent.findMany({
    where: {
      status: {
        in: ["PENDING", "FAILED"],
      },
      attempts: {
        lt: MAX_WEBHOOK_ATTEMPTS,
      },
      receivedAt: {
        lte: staleBefore,
      },
    },
    select: {
      id: true,
    },
    orderBy: {
      receivedAt: "asc",
    },
    take: BATCH_SIZE,
  });

  return {
    eventIds: events.map((event) => event.id),
    exhaustedCount: exhausted.count,
  };
}

/* -------------------------------------------------------
   INNGEST SCHEDULED FUNCTION
------------------------------------------------------- */

export const reconcilePayments = inngest.createFunction(
  {
    id: "reconcile-payments",
    retries: 2,
    concurrency: {
      limit: 1,
    },
    triggers: [
      cron("*/1 * * * *"),
    ],
  },
  async ({ step, logger }) => {
    const cutoff = new Date(Date.now() - CAPTURE_STALE_MS);

    // 1. Load stale capture-pending attempts.
    const attemptIds = await step.run(
      "load-stale-capture-attempts",
      async () => {
        const attempts = await prisma.paymentAttempt.findMany({
          where: {
            status: "CAPTURE_PENDING",
            gatewayPaymentId: {
              not: null,
            },
            updatedAt: {
              lte: cutoff,
            },
          },
          select: {
            id: true,
          },
          orderBy: {
            updatedAt: "asc",
          },
          take: BATCH_SIZE,
        });

        return attempts.map((attempt) => attempt.id);
      }
    );

    let reconciledAttempts = 0;
    let failedAttempts = 0;

    // 2. Reconcile payment attempts one by one.
    for (const attemptId of attemptIds) {
      const result = await step.run(
        `reconcile-attempt-${attemptId}`,
        async () => {
          try {
            return await reconcileOneAttempt(attemptId);
          } catch (error) {
            return {
              action: "RETRY_LATER",
              error:
                error instanceof Error
                  ? error.message
                  : "UNKNOWN_RECONCILIATION_ERROR",
            };
          }
        }
      );

      if (result?.action === "RETRY_LATER") {
        failedAttempts++;

        logger.error("Payment reconciliation failed", {
          attemptId,
          error: result.error,
        });
      } else {
        reconciledAttempts++;

        logger.info("Payment reconciliation completed", {
          attemptId,
          action: result?.action,
        });
      }
    }

    // 3. Find webhook inbox records that need redispatching.
    const webhookRecovery = await step.run(
      "load-pending-webhook-events",
      recoverPendingWebhookEvents
    );

    let dispatchedEvents = 0;
    let dispatchFailures = 0;

    // 4. Dispatch each event independently.
    for (const webhookEventId of webhookRecovery.eventIds) {
      const result = await step.run(
        `redispatch-webhook-${webhookEventId}`,
        async () => {
          try {
            await inngest.send({
              name: "razorpay/webhook.received",
              data: {
                webhookEventId,
              },
            });

            return { sent: true };
          } catch (error) {
            return {
              sent: false,
              error:
                error instanceof Error
                  ? error.message
                  : "UNKNOWN_DISPATCH_ERROR",
            };
          }
        }
      );

      if (result.sent) {
        dispatchedEvents++;
      } else {
        dispatchFailures++;

        logger.error("Webhook redispatch failed", {
          webhookEventId,
          error: result.error,
        });
      }
    }

    const summary = {
      reconciledAttempts,
      failedAttempts,
      dispatchedEvents,
      dispatchFailures,
      exhaustedWebhookEvents:
        webhookRecovery.exhaustedCount,
    };

    logger.info("Payment reconciliation completed", summary);

    return summary;
  }
);

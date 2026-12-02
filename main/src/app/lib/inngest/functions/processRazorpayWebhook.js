
import { NonRetriableError } from "inngest";
import { Prisma } from "@prisma/client";

import { inngest } from "../client";
import { prisma } from "@/app/lib/prisma"; 
import Razorpay from "razorpay";

const EXPECTED_EVENT_TYPE = {
  "payment.authorized": "authorized",
  "payment.captured": "captured",
  "payment.failed": "failed",
};

const TERMINAL_WEBHOOK_STATUSES = [
  "PROCESSED",
  "IGNORED",
  "REVIEW_REQUIRED",
];

class RazorpayApiError extends Error {
  constructor(status, code) {
    super(`RAZORPAY_API_${status}`);
    this.name = "RazorpayApiError";
    this.status = status;
    this.code = code;
  }
}

// Convert the database amount in rupees to integer paise.
// Do not use floating-point arithmetic for payment comparisons.
function toPaise(amount) {
  const decimal = new Prisma.Decimal(amount.toString()).mul(100);

  if (!decimal.isInteger()) {
    throw new Error("INVALID_DATABASE_PAYMENT_AMOUNT");
  }

  const value = BigInt(decimal.toFixed(0));

  if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("PAYMENT_AMOUNT_OUT_OF_RANGE");
  }

  return Number(value);
}

function isCaptured(payment) {
  return payment?.status === "captured" || payment?.captured === true;
}

function getWebhookPaymentEntity(eventData) {
  return eventData?.payload?.payment?.entity ?? null;
}

function isValidPaymentId(value) {
  return typeof value === "string" && value?.length > 0;
}

function validateGatewayPayment(payment, context) {
  if (!payment || typeof payment !== "object") {
    return "INVALID_GATEWAY_PAYMENT";
  }

  if (payment.id !== context.gatewayPaymentId) {
    return "GATEWAY_PAYMENT_ID_MISMATCH";
  }

  if (payment.order_id !== context.gatewayOrderId) {
    return "GATEWAY_ORDER_ID_MISMATCH";
  }

  if (payment.currency !== "INR") {
    return "CURRENCY_MISMATCH";
  }

  if (
    !Number.isSafeInteger(payment.amount) ||
    payment.amount !== context.amountPaise
  ) {
    return "PAYMENT_AMOUNT_MISMATCH";
  }

  // Notes were validated during webhook intake.
  const remoteStoreOrderId = payment.notes?.storeOrderId;

  if (
    remoteStoreOrderId &&
    remoteStoreOrderId !== context.orderId
  ) {
    return "STORE_ORDER_ID_MISMATCH";
  }

  return null;
}

async function updateWebhookStatus(id, status, lastError = null) {
  await prisma.webhookEvent.update({
    where: { id },
    data: {
      status,
      lastError,
      ...(status === "PROCESSED"
        ? { processedAt: new Date() }
        : {}),
    },
  });
}

async function markWebhookReview(id, code) {
  await updateWebhookStatus(id, "REVIEW_REQUIRED", code);
}

async function markWebhookFailed(id) {
  await prisma.webhookEvent.updateMany({
    where: {
      id,
      status: "PROCESSING",
    },
    data: {
      status: "FAILED",
      lastError: "WORKER_PROCESSING_FAILED",
    },
  });
}

// ----------------------------------------------------
// 1. Load and validate the stored webhook
// ----------------------------------------------------

async function loadWebhookContext(webhookEventId) {
  const record = await prisma.webhookEvent.findUnique({
    where: { id: webhookEventId },
  });

  if (!record) {
    return { kind: "MISSING" };
  }

  if (TERMINAL_WEBHOOK_STATUSES.includes(record.status)) {
    return {
      kind: "DONE",
      status: record.status,
    };
  }

  // rejects the webhooks with wrong types
  if (!EXPECTED_EVENT_TYPE[record.eventType]) {
    await updateWebhookStatus(record.id, "IGNORED");
    return { kind: "IGNORED" };
  }

  await prisma.webhookEvent.update({
    where: { id: record.id },
    data: {
      status: "PROCESSING",
      attempts: { increment: 1 },
      lastError: null,
    },
  });

  const entity = getWebhookPaymentEntity(record.payload);

  if (!entity || !record.orderId) {
    await markWebhookReview(record.id, "INVALID_STORED_PAYMENT_ENTITY");
    return { kind: "REVIEW_REQUIRED" };
  }

  // second check in case the event type in payload doesn't match the event type feild in db
  const expectedEventStatus = EXPECTED_EVENT_TYPE[record.eventType];

  if (entity.status !== expectedEventStatus) {
    await markWebhookReview(
      record.id,
      "PAYMENT_EVENT_STATUS_MISMATCH"
    );

    return { kind: "REVIEW_REQUIRED" };
  }

  if (
    !isValidPaymentId(entity.id) ||
    entity.id !== record.gatewayPaymentId ||
    entity.order_id !== record.gatewayOrderId ||
    entity.notes?.storeOrderId !== record.orderId
  ) {
    await markWebhookReview(record.id, "STORED_WEBHOOK_ID_MISMATCH");
    return { kind: "REVIEW_REQUIRED" };
  }

  const order = await prisma.order.findUnique({
    where: { id: record.orderId },
    include: {
      payment: true,
      reservation: true,
    },
  });

  if (!order || !order.payment) {
    await markWebhookReview(record.id, "ORDER_OR_PAYMENT_NOT_FOUND");
    return { kind: "REVIEW_REQUIRED" };
  }

  if (
    order.payment.gatewayOrderId !== entity.order_id ||
    order.payment.method !== "UPI"
  ) {
    await markWebhookReview(record.id, "LOCAL_PAYMENT_MISMATCH");
    return { kind: "REVIEW_REQUIRED" };
  }

  const amountPaise = toPaise(order.payment.amount);

  if (amountPaise !== entity.amount) {
    await markWebhookReview(record.id, "PAYMENT_AMOUNT_MISMATCH");
    return { kind: "REVIEW_REQUIRED" };
  }

  return {
    kind: "READY",
    webhookEventId: record.id,
    eventType: record.eventType,

    orderId: order.id,
    paymentId: order.payment.id,

    gatewayOrderId: entity.order_id,
    gatewayPaymentId: entity.id,

    amountPaise,
  };
}

// ----------------------------------------------------
// 2. Razorpay API communication
// ----------------------------------------------------

function getRazorpayCredentials() {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;

  if (!keyId || !keySecret) {
    throw new NonRetriableError(
      "RAZORPAY_API_CREDENTIALS_NOT_CONFIGURED"
    );
  }

  return {
    authorization:
      "Basic " +
      Buffer.from(`${keyId}:${keySecret}`).toString("base64"),
  };
}

async function razorpayRequest(path, method = "GET", body = null) {
  const { authorization } = getRazorpayCredentials();

  const response = await fetch(
    `https://api.razorpay.com/v1${path}`,
    {
      method,
      headers: {
        Authorization: authorization,
        "Content-Type": "application/json",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    }
  );

  const result = await response.json().catch(() => null);

  if (!response.ok) {
    throw new RazorpayApiError(
      response.status,
      result?.error?.code ?? null
    );
  }

  return result;
}

async function fetchRazorpayPayment( paymentId) {
  return razorpayRequest(
    `/payments/${encodeURIComponent(paymentId)}`
  );
}

// ----------------------------------------------------
// 3. Database locking and payment attempt helpers
// ----------------------------------------------------

// All inventory expiry/reversal code must use the same
// Order -> InventoryReservation lock order.
async function lockOrderRows(tx, orderId) {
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
    WHERE "orderId" = ${orderId}
    FOR UPDATE
  `;
}

async function getLockedOrder(tx, orderId) {
  return tx.order.findUnique({
    where: { id: orderId },
    include: {
      payment: true,
      reservation: true,
    },
  });
}

async function getOrCreateAttempt(
  tx,
  payment,
  gatewayPaymentId
) {
  let attempt = await tx.paymentAttempt.findUnique({
    where: { gatewayPaymentId },
  });

  if (attempt) {
    // payment.id is id of row in payment model
    if (attempt.paymentId !== payment.id) {
      throw new Error("PAYMENT_ATTEMPT_PARENT_MISMATCH");
    }

    return attempt;
  }

  return tx.paymentAttempt.create({
    data: {
      paymentId: payment.id,
      gatewayPaymentId,
      amount: payment.amount,
      currency: "INR",
      status: "CREATED",
    },
  });
}

async function setReviewInTransaction(
  tx,
  webhookEventId,
  payment,
  attempt,
  code
) {
  if (
    attempt &&
    !["CAPTURED", "REFUNDED"].includes(attempt.status)
  ) {
    await tx.paymentAttempt.update({
      where: { id: attempt.id },
      data: { status: "REVIEW_REQUIRED" },
    });
  }

  if (payment && payment.status !== "Paid") {
    await tx.payment.update({
      where: { id: payment.id },
      data: { status: "Processing" },
    });
  }

  await tx.webhookEvent.update({
    where: { id: webhookEventId },
    data: {
      status: "REVIEW_REQUIRED",
      lastError: code,
    },
  });

  return { action: "REVIEW_REQUIRED", code };
}

// ----------------------------------------------------
// 4. Claim inventory before capture
// ----------------------------------------------------

async function claimReservation(context) {

  return prisma.$transaction(async (tx) => {
    await lockOrderRows(tx, context.orderId);

    const order = await getLockedOrder(tx, context.orderId);

    if (!order?.payment) {
      await tx.webhookEvent.update({
        where: { id: context.webhookEventId },
        data: {
          status: "REVIEW_REQUIRED",
          lastError: "ORDER_OR_PAYMENT_NOT_FOUND_WHILE_CLAIMING",
        },
      });

      return { action: "REVIEW_REQUIRED" };
    }

    const attempt = await getOrCreateAttempt(
      tx,
      order.payment,
      context.gatewayPaymentId
    );

    const reservation = order.reservation;

    if (!reservation) {
      return setReviewInTransaction(
        tx,
        context.webhookEventId,
        order.payment,
        attempt,
        "INVENTORY_RESERVATION_NOT_FOUND"
      );
    }

    if ( 
      ["Cancelled", "CancelRequested"].includes(order.status) ||
      ["Refunded"].includes(order.payment.status) 
    ) {
      return setReviewInTransaction(
        tx,
        context.webhookEventId,
        order.payment,
        attempt,
        "ORDER_NOT_ELIGIBLE_FOR_CAPTURE"
      );
    }

    // A payment may already have been completed by another attempt.
    if (order.payment.status === "Paid") {
      const winningAttempt = await tx.paymentAttempt.findFirst({
        where: {
          paymentId: order.payment.id,
          status: "CAPTURED",
        },
      });

      if (
        winningAttempt?.gatewayPaymentId ===
        context.gatewayPaymentId
      ) {
        await tx.webhookEvent.update({
          where: { id: context.webhookEventId },
          data: {
            status: "PROCESSED",
            processedAt: new Date(),
            lastError: null,
          },
        });

        return { action: "ALREADY_PAID" };
      }

      return setReviewInTransaction(
        tx,
        context.webhookEventId,
        order.payment,
        attempt,
        "ORDER_ALREADY_PAID_BY_ANOTHER_ATTEMPT"
      );
    }

    // need reverification here 
    // payment is not paid but the attempt has already captured 
    if (attempt.status === "CAPTURED") {
      await setReviewInTransaction(
        tx, context.webhookEventId, order.payment, attempt,
        "CAPTURED_ATTEMPT_WITHOUT_FINALIZED_PAYMENT"
      );

      return { action: "REVIEW_REQUIRED" };
    }


    // reservation checks //

    const now = new Date();

    if (reservation.status === "HELD") {
      // A new claim must be made before expireAt.
      if (now > order.expireAt) {
        await tx.paymentAttempt.update({
          where: { id: attempt.id },
          data: {
            status: "EXPIRED_UNCAPTURED",
            authorizedAt: attempt.authorizedAt ?? now,
          },
        });

        await tx.payment.update({
          where: { id: order.payment.id },
          data: {
            status: "Expired",
          },
        });

        await tx.webhookEvent.update({
          where: { id: context.webhookEventId },
          data: {
            status: "PROCESSED",
            processedAt: now,
            lastError: null,
          },
        });

        return { action: "EXPIRED" };
      }

      await tx.inventoryReservation.update({
        where: { id: reservation.id },
        data: {
          status: "CLAIMED",
          claimedAt: now,
        },
      });
    } else if (reservation.status === "CLAIMED") {
      // Only the attempt that previously claimed the reservation
      // may continue its capture operation.
      
      // checks if the THIS attempt had pending/failed capturing earlier
      const ownsExistingClaim =
        Boolean(attempt.captureRequestedAt) &&
        ["CAPTURE_PENDING", "FAILED"].includes(attempt.status);

      if (!ownsExistingClaim) {
        return setReviewInTransaction(
          tx,
          context.webhookEventId,
          order.payment,
          attempt,
          "RESERVATION_CLAIMED_BY_ANOTHER_ATTEMPT"
        );
      }
    } else if (reservation.status === "RELEASED") {
      await tx.paymentAttempt.update({
        where: { id: attempt.id },
        data: { status: "EXPIRED_UNCAPTURED" },
      });

      await tx.webhookEvent.update({
        where: { id: context.webhookEventId },
        data: {
          status: "PROCESSED",
          processedAt: now,
          lastError: null,
        },
      });

      return { action: "EXPIRED" };
    } else {
      return setReviewInTransaction(
        tx,
        context.webhookEventId,
        order.payment,
        attempt,
        "RESERVATION_ALREADY_CONSUMED"
      );
    }

    await tx.paymentAttempt.update({
      where: { id: attempt.id },
      data: {
        status: "CAPTURE_PENDING",
        authorizedAt: attempt.authorizedAt ?? now,
        captureRequestedAt: attempt.captureRequestedAt ?? now,
      },
    });

    await tx.payment.update({
      where: { id: order.payment.id },
      data: { status: "Processing" },
    });

    return { action: "CAPTURE" };
  });
}

// ----------------------------------------------------
// 5. Capture safely, with a fetch-before-retry strategy
// ----------------------------------------------------

async function captureRazorpayPayment(context) {
  // fetch the latest state of the payment
  // This protects against a previous capture request succeeding
  // while its HTTP response was lost.
  let latest = await fetchRazorpayPayment(
    context.gatewayPaymentId
  );

  let mismatch = validateGatewayPayment(latest, context);

  if (mismatch) {
    return { kind: "REVIEW_REQUIRED", code: mismatch };
  }

  if (isCaptured(latest)) {
    return { kind: "CAPTURED", payment: latest };
  }

  if (latest.status === "failed") {
    return { kind: "FAILED", payment: latest };
  }

  if (latest.status !== "authorized") {
    return {
      kind: "REVIEW_REQUIRED",
      code: "PAYMENT_NOT_AUTHORIZED",
    };
  }

  let captureResponse;

  try {
    const instance = new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID , key_secret: process.env.RAZORPAY_KEY_SECRET });

    captureResponse = await instance.payments.capture(
      context.gatewayPaymentId,
      context.amountPaise,
      "INR"
    );

  } catch (error) {
    console.error("Error capturing payment:", error);
    
    // A possible timeout or error response does not prove that capture failed.
    latest = await fetchRazorpayPayment(
      context.gatewayPaymentId
    );

    mismatch = validateGatewayPayment(latest, context);

    if (mismatch) {
      return { kind: "REVIEW_REQUIRED", code: mismatch };
    }

    if (isCaptured(latest)) {
      return { kind: "CAPTURED", payment: latest };
    }

    if (latest.status === "failed") {
      return { kind: "FAILED", payment: latest };
    }

    // A non-rate-limit 4xx response while the payment is still
    // authorized is not something a blind retry can safely fix.
    if (
      error instanceof RazorpayApiError &&
      error.status >= 400 &&
      error.status < 500 &&
      error.status !== 429
    ) {
      return {
        kind: "REVIEW_REQUIRED",
        code: "RAZORPAY_CAPTURE_REJECTED",
      };
    }

    // Network errors, rate limits, and server errors are retriable.
    throw error;
  }

  mismatch = validateGatewayPayment(captureResponse, context);

  if (mismatch) {
    return { kind: "REVIEW_REQUIRED", code: mismatch };
  }

  if (isCaptured(captureResponse)) {
    return { kind: "CAPTURED", payment: captureResponse };
  }

  return {
    kind: "REVIEW_REQUIRED",
    code: "CAPTURE_NOT_CONFIRMED",
  };
}

// ----------------------------------------------------
// 6. Finalize a captured payment
// ----------------------------------------------------

async function recordCapturedPayment(context) {
  return prisma.$transaction(async (tx) => {
    await lockOrderRows(tx, context.orderId);

    const order = await getLockedOrder(tx, context.orderId);

    if (!order?.payment || !order.reservation) {
      await tx.webhookEvent.update({
        where: { id: context.webhookEventId },
        data: {
          status: "REVIEW_REQUIRED",
          lastError: "ORDER_OR_RESERVATION_NOT_FOUND",
        },
      });

      return { action: "REVIEW_REQUIRED" };
    }

    const attempt = await getOrCreateAttempt(
      tx,
      order.payment,
      context.gatewayPaymentId
    );

    // Idempotent completion of the same payment.
    if (order.payment.status === "Paid") {
      const winningAttempt = await tx.paymentAttempt.findFirst({
        where: {
          paymentId: order.payment.id,
          status: "CAPTURED",
        },
      });

      if (
        winningAttempt?.gatewayPaymentId ===
        context.gatewayPaymentId
      ) {
        await tx.webhookEvent.update({
          where: { id: context.webhookEventId },
          data: {
            status: "PROCESSED",
            processedAt: new Date(),
            lastError: null,
          },
        });

        return { action: "ALREADY_PAID" };
      }

      return setReviewInTransaction(
        tx,
        context.webhookEventId,
        order.payment,
        attempt,
        "ADDITIONAL_CAPTURE_FOR_ALREADY_PAID_ORDER"
      );
    }

    if (
      ["Cancelled", "CancelRequested"].includes(order.status) ||
      order.payment.status === "Refunded"
    ) {
      return setReviewInTransaction(
        tx,
        context.webhookEventId,
        order.payment,
        attempt,
        "CAPTURED_PAYMENT_FOR_CANCELLED_ORDER"
      );
    }

    if (order.reservation.status === "RELEASED") {
      // Money has been captured, but stock has already been restored.
      // It needs a refund/review workflow.
      return setReviewInTransaction(
        tx,
        context.webhookEventId,
        order.payment,
        attempt,
        "PAYMENT_CAPTURED_AFTER_STOCK_RELEASE"
      );
    }

    // Never allowing another payment attempt to win the same order.
    const competingAttempt = await tx.paymentAttempt.findFirst({
      where: {
        paymentId: order.payment.id,
        gatewayPaymentId: { not: context.gatewayPaymentId },
        status: {
          in: ["CAPTURE_PENDING", "CAPTURED"],
        },
      },
    });

    if (competingAttempt) {
      return setReviewInTransaction(
        tx,
        context.webhookEventId,
        order.payment,
        attempt,
        "ANOTHER_PAYMENT_ATTEMPT_IS_ACTIVE"
      );
    }

    if (order.reservation.status === "CONSUMED") {
      return setReviewInTransaction(
        tx,
        context.webhookEventId,
        order.payment,
        attempt,
        "RESERVATION_ALREADY_CONSUMED"
      );
    }

    // HELD can occur when payment.captured arrives before
    // payment.authorized. CLAIMED is the expected manual-capture path.
    if (
      !["HELD", "CLAIMED"].includes(order.reservation.status)
    ) {
      return setReviewInTransaction(
        tx,
        context.webhookEventId,
        order.payment,
        attempt,
        "INVALID_RESERVATION_STATE"
      );
    }

    const now = new Date();

    await tx.inventoryReservation.update({
      where: { id: order.reservation.id },
      data: {
        status: "CONSUMED",
        consumedAt: now,
      },
    });

    await tx.paymentAttempt.update({
      where: { id: attempt.id },
      data: {
        status: "CAPTURED",
        capturedAt: now,
        authorizedAt: attempt.authorizedAt ?? now,
      },
    });

    await tx.payment.update({
      where: { id: order.payment.id },
      data: { status: "Paid" },
    });

    // Do not overwrite later order statuses.
    if (order.status === "Pending") {
      await tx.order.update({
        where: { id: order.id },
        data: { status: "Confirmed" },
      });
    }

    await tx.webhookEvent.update({
      where: { id: context.webhookEventId },
      data: {
        status: "PROCESSED",
        processedAt: now,
        lastError: null,
      },
    });

    return { action: "PAID" };
  });
}

// ----------------------------------------------------
// 7. Record failed attempts without releasing inventory
// ----------------------------------------------------

async function recordFailedPayment(context, remotePayment) {
  return prisma.$transaction(async (tx) => {
    await lockOrderRows(tx, context.orderId);

    const order = await getLockedOrder(tx, context.orderId);

    if (!order?.payment) {
      await tx.webhookEvent.update({
        where: { id: context.webhookEventId },
        data: {
          status: "REVIEW_REQUIRED",
          lastError: "ORDER_OR_PAYMENT_NOT_FOUND",
        },
      });

      return { action: "REVIEW_REQUIRED" };
    }

    const attempt = await getOrCreateAttempt(
      tx,
      order.payment,
      context.gatewayPaymentId
    );

    // A stale failed event must never downgrade an already captured payment.
    if (
      attempt.status !== "CAPTURED" &&
      attempt.status !== "REFUNDED"
    ) {
      await tx.paymentAttempt.update({
        where: { id: attempt.id },
        data: {
          status: "FAILED",
          failureCode: remotePayment.error_code ?? "PAYMENT_FAILED",
          failureDescription:
            remotePayment.error_description?.slice(0, 500) ?? null,
        },
      });
    }

    // Intentionally do not release a CLAIMED reservation here.
    // Razorpay can send payment.failed followed by payment.captured.
    // The expiry/reconciliation process must resolve uncertain claims.

    await tx.webhookEvent.update({
      where: { id: context.webhookEventId },
      data: {
        status: "PROCESSED",
        processedAt: new Date(),
        lastError: null,
      },
    });

    return { action: "FAILED_ATTEMPT_RECORDED" };
  });
}

// ----------------------------------------------------
// 8. Mark an authorized capture as requiring review
// ----------------------------------------------------

async function markCaptureReview(context, code) {
  return prisma.$transaction(async (tx) => {
    await lockOrderRows(tx, context.orderId);

    const order = await getLockedOrder(tx, context.orderId);

    if (!order?.payment) {
      await tx.webhookEvent.update({
        where: { id: context.webhookEventId },
        data: {
          status: "REVIEW_REQUIRED",
          lastError: code,
        },
      });

      return { action: "REVIEW_REQUIRED" };
    }

    const attempt = await getOrCreateAttempt(
      tx,
      order.payment,
      context.gatewayPaymentId
    );

    return setReviewInTransaction(
      tx,
      context.webhookEventId,
      order.payment,
      attempt,
      code
    );
  });
}

// ----------------------------------------------------
// 9. Main Inngest function
// ----------------------------------------------------

export const processRazorpayWebhook = inngest.createFunction(
  {
    id: "process-razorpay-webhook",
    retries: 5,

    triggers: {
      event: "razorpay/webhook.received",
    },
  },

  async ({ event, step, logger }) => {
    const webhookEventId = event.data?.webhookEventId;

    if (!webhookEventId) {
      throw new NonRetriableError(
        "WEBHOOK_EVENT_ID_MISSING"
      );
    }

    try {
      const context = await step.run(
        "load-and-validate-webhook",
        () => loadWebhookContext(webhookEventId)
      );

      if (context.kind !== "READY") {
        return context;
      }

      // Always check Razorpay's current payment state.
      const remotePayment = await step.run(
        "fetch-current-payment",
        () => fetchRazorpayPayment(context.gatewayPaymentId)
      );

      const mismatch = validateGatewayPayment(
        remotePayment,
        context
      );

      if (mismatch) {
        await step.run(
          "mark-payment-validation-review",
          () => markWebhookReview(webhookEventId, mismatch)
        );

        return { status: "REVIEW_REQUIRED", code: mismatch };
      }

      // Captured state takes priority regardless of the webhook event type.
      if (isCaptured(remotePayment)) {
        return await step.run(
          "finalize-captured-payment",
          () => recordCapturedPayment(context)
        );
      }

      // A captured webhook must agree with the current provider state.
      if (context.eventType === "payment.captured") {
        await step.run(
          "mark-captured-event-mismatch",
          () =>
            markWebhookReview(
              webhookEventId,
              "CAPTURED_WEBHOOK_NOT_CONFIRMED_BY_RAZORPAY"
            )
        );

        return { status: "REVIEW_REQUIRED" };
      }

      if (remotePayment.status === "failed") {
        return await step.run(
          "record-failed-attempt",
          () => recordFailedPayment(context, remotePayment)
        );
      }

      if (remotePayment.status === "authorized") {
        const claim = await step.run(
          "claim-inventory-reservation",
          () => claimReservation(context)
        );

        if (claim.action !== "CAPTURE") {
          return claim;
        }

        const captureResult = await step.run(
          "capture-razorpay-payment",
          () => captureRazorpayPayment(context)
        );

        if (captureResult.kind === "CAPTURED") {
          return await step.run(
            "finalize-captured-payment",
            () => recordCapturedPayment(context)
          );
        }

        if (captureResult.kind === "FAILED") {
          return await step.run(
            "record-failed-attempt",
            () =>
              recordFailedPayment(context, captureResult.payment)
          );
        }

        await step.run(
          "mark-capture-review",
          () =>
            markCaptureReview(
              context,
              captureResult.code ?? "CAPTURE_REQUIRES_REVIEW"
            )
        );

        return {
          status: "REVIEW_REQUIRED",
          code: captureResult.code,
        };
      }

      await step.run(
        "mark-unexpected-payment-state",
        () =>
          markWebhookReview(
            webhookEventId,
            "UNEXPECTED_RAZORPAY_PAYMENT_STATE"
          )
      );

      return { status: "REVIEW_REQUIRED" };
    } catch (error) {
      // The failing step has already used its Inngest retries.
      // Persist the failure so a reconciler/admin can re-dispatch it.
      await step.run(
        "mark-webhook-processing-failed",
        () => markWebhookFailed(webhookEventId)
      );

      logger?.error("Razorpay webhook processing failed", {
        name: error?.name,
        code: error?.code,
      });

      throw new NonRetriableError(
        "RAZORPAY_WEBHOOK_PROCESSING_FAILED",
        { cause: error }
      );
    }
  }
);

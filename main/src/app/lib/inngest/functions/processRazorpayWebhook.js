import "server-only";
import { inngest } from "../client";
import { prisma } from "@/app/lib/prisma";
import Razorpay from "razorpay";


const CAPTURE_RETRY_DELAY_MS = 10_000;
const razorpayInstance = new Razorpay({key_id: process.env.RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET});

class customError extends Error{
  constructor({isReviewRequired, message}){
    super(message)
    this.name = 'CustomErrorForWebhookProcessing';
    this.isReviewRequired = isReviewRequired
  }
}

// Convert Prisma Decimal rupees to integer paise without floats.
function toPaise(value) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(
    value.toString()
  );

  if (!match) {
    throw new Error("INVALID_PAYMENT_AMOUNT");
  }

  const result =
    BigInt(match[1]) * 100n +
    BigInt((match[2] || "").padEnd(2, "0") || "0");

  if (result > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("PAYMENT_AMOUNT_TOO_LARGE");
  }

  return Number(result);
}

function getEntity(payload) {
  return payload?.payload?.payment?.entity ?? null;
}

function getAuthorizedAt(entity) {
  if (!Number.isSafeInteger(entity.created_at)) {
    throw new Error("INVALID_PAYMENT_CREATED_AT");
  }

  return new Date(entity.created_at * 1000);
}

function validateEntity(entity, eventType, order, webhook) {
  const expectedStatus = {
    "payment.authorized": "authorized",
    "payment.captured": "captured",
    "payment.failed": "failed",
  }[eventType];
  if (!expectedStatus || entity.status !== expectedStatus) {
    throw new Error("WEBHOOK_PAYMENT_STATUS_MISMATCH");
  }

  if (
    !entity?.id ||
    !entity?.order_id ||
    entity.order_id !== order.payment?.gatewayOrderId ||
    webhook.gatewayPaymentId !== entity.id ||
    webhook.gatewayOrderId !== entity.order_id
  ) {
    console.log("webhook.gatewayPaymentId !== entity.id", webhook.gatewayPaymentId , entity.id);
    throw new Error("WEBHOOK_PAYMENT_IDENTITY_MISMATCH");
  }
  if(entity.currency !== "INR" ){
    throw new Error("CURRENCY_MISMATCH");
  }


  if(Number(entity.amount) !== toPaise(order.payment.amount)){
    throw new Error("WEBHOOK_AMOUNT_MISMATCH");
  }

  if (
    !entity.notes?.storeOrderId ||
    entity.notes.storeOrderId !== order.id
  ) {
    throw new Error("WEBHOOK_NOTES_ORDER_ID_MISMATCH");
  }

  if (
    eventType === "payment.captured" &&
    entity.captured !== true
  ) {
    throw new Error("PAYMENT_NOT_CONFIRMED_CAPTURED");
  }

  return true;
}

async function markWebhook(
  webhookEventId,
  status,
  error = null
) {
  await prisma.webhookEvent.update({
    where: { id: webhookEventId },
    data: {
      status,
      lastError: error,
      processedAt:
        status === "PROCESSED" ? new Date() : null,
    },
  });
}

// All payment state transitions use the same lock order:
// Order -> InventoryReservation -> Payment -> PaymentAttempt.

async function lockPaymentContext(tx, orderId, gatewayPaymentId) {
  const initialOrder = await tx.order.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      payment: {
        select: {
          id: true,
          amount: true,
          gatewayOrderId: true,
        },
      },
    },
  });

  if (!initialOrder?.payment) {
    throw new Error("ORDER_OR_PAYMENT_NOT_FOUND");
  }

  const paymentId = initialOrder.payment.id;

  await tx.$queryRaw`
    SELECT "id" FROM "Order"
    WHERE "id" = ${orderId}
    FOR UPDATE
  `;

  await tx.$queryRaw`
    SELECT "id" FROM "InventoryReservation"
    WHERE "orderId" = ${orderId}
    FOR UPDATE
  `;

  await tx.$queryRaw`
    SELECT "id" FROM "Payment"
    WHERE "id" = ${paymentId}
    FOR UPDATE
  `;

  const order = await tx.order.findUnique({
    where: { id: orderId },
    include: {
      payment: true,
      reservation: true,
    },
  });

  let attempt = await tx.paymentAttempt.findUnique({
    where: { gatewayPaymentId },
  });

  if (!attempt) {
    attempt = await tx.paymentAttempt.create({
      data: {
        paymentId,
        gatewayPaymentId,
        amount: order.payment.amount,
        currency: "INR",
        status: "CREATED",
      },
    });
  }

  if (attempt.paymentId !== paymentId) {
    throw new Error("ATTEMPT_PAYMENT_RELATION_MISMATCH");
  }

  await tx.$queryRaw`
    SELECT "id" FROM "PaymentAttempt"
    WHERE "id" = ${attempt.id}
    FOR UPDATE
  `;

  // Refresh after acquiring the lock.
  attempt = await tx.paymentAttempt.findUnique({
    where: { id: attempt.id },
  });

  return { order, payment: order.payment, reservation: order.reservation, attempt };
}

// Find the payment attempt which already won this order.
async function findWinningAttempt(tx, paymentId) {
  return tx.paymentAttempt.findFirst({
    where: {
      paymentId,
      status: "CAPTURED",
    },
    select: {
      id: true,
      gatewayPaymentId: true,
    },
  });
}

/* -------------------------------------------------------
   FINALIZE CAPTURED PAYMENT

   Called by BOTH:
   - payment.captured webhook
   - successful capture API response
------------------------------------------------------- */

async function finalizeCapturedPayment({
  orderId,
  gatewayPayment,
  webhookEventId = null,
}) {
  return prisma.$transaction(async (tx) => {
    const {
      order,
      payment,
      reservation,
      attempt,
    } = await lockPaymentContext(
      tx,
      orderId,
      gatewayPayment.id
    );
    if (
      gatewayPayment.status !== "captured" ||
      gatewayPayment.captured !== true ||
      gatewayPayment.order_id !== payment.gatewayOrderId ||
      gatewayPayment.currency !== "INR" ||
      Number(gatewayPayment.amount) !== toPaise(attempt.amount) ||
      toPaise(attempt.amount) !== toPaise(payment.amount)
    ) {
      throw new Error("CAPTURED_PAYMENT_VALIDATION_FAILED");
    }

    if (attempt.status === "CAPTURED") {
      if (webhookEventId) {
        await tx.webhookEvent.update({
          where: { id: webhookEventId },
          data: {
            status: "PROCESSED",
            processedAt: new Date(),
            lastError: null,
          },
        });
      }

      return { action: "ALREADY_CAPTURED" };
    }

    const winner = await findWinningAttempt(tx, payment.id);

    // A different attempt already collected the money.
    if (
      payment.status === "Paid" &&
      winner?.gatewayPaymentId !== gatewayPayment.id
    ) {
      // will require a recheck as the payment is already marked as paid
      // but different attempt had paid and this attempt is already captured
      await tx.paymentAttempt.update({
        where: { id: attempt.id },
        data: {
          status: "CAPTURED",
          capturedAt: new Date(),
        },
      });

      if (webhookEventId) {
        await tx.webhookEvent.update({
          where: { id: webhookEventId },
          data: {
            status: "REVIEW_REQUIRED",
            lastError: "ORDER_ALREADY_PAID_BY_ANOTHER_ATTEMPT",
          },
        });
      }

      return { action: "DUPLICATE_CAPTURE_REVIEW" };
    }

    if(attempt.status !== "CAPTURED"){
      await tx.paymentAttempt.update({
        where: { id: attempt.id },
        data: {
          status: "CAPTURED",
          capturedAt: new Date(),
          failureCode: null,
          failureDescription: null
        }
      });
    }
    console.log("Payment updating...")
    // Captured is a financial fact. Record it even if the
    // reservation was released or the order was cancelled.
    if (payment.status !== "Refunded") {
      await tx.payment.update({
        where: { id: payment.id },
        data: { status: "Paid" },
      });
    }

    const orderEligible =
      !["Cancelled", "CancelRequested"].includes(order.status);

    const reservationEligible =
      reservation &&
      ["HELD", "CLAIMED", "CONSUMED"].includes(reservation.status);

    if (!orderEligible || !reservationEligible || payment.status === "Refunded") {
      if (webhookEventId) {
        await tx.webhookEvent.update({
          where: { id: webhookEventId },
          data: {
            status: "REVIEW_REQUIRED",
            lastError: "CAPTURED_PAYMENT_ORDER_NOT_ELIGIBLE",
          },
        });
      }

      return { action: "CAPTURED_REQUIRES_REVIEW" };
    }

    if (reservation.status !== "CONSUMED") {
      await tx.inventoryReservation.update({
        where: { id: reservation.id },
        data: {
          status: "CONSUMED",
          consumedAt: new Date(),
        },
      });
    }

    if (order.status === "Pending") {
      await tx.order.update({
        where: { id: order.id },
        data: { status: "Confirmed" },
      });
    }

    if (webhookEventId) {
      await tx.webhookEvent.update({
        where: { id: webhookEventId },
        data: {
          status: "PROCESSED",
          processedAt: new Date(),
          lastError: null,
        },
      });
    }

    return { action: "CAPTURE_FINALIZED" };
  });
}

/* -------------------------------------------------------
   HANDLE PAYMENT AUTHORIZED
------------------------------------------------------- */

async function handleAuthorized(orderId, entity, webhookEventId) {
  const result = await prisma.$transaction(async (tx) => {
    const {
      order,
      payment,
      reservation,
      attempt,
    } = await lockPaymentContext(
      tx,
      orderId,
      entity.id
    );

    const authorizedAt = getAuthorizedAt(entity);

    if (attempt.status === "CAPTURED") {
      return { action: "ALREADY_CAPTURED" };
    }
    if ( attempt.status === "CAPTURE_PENDING") {
      const requestedAt = attempt.captureRequestedAt?.getTime() ?? 0;

      if (Date.now() - requestedAt < CAPTURE_RETRY_DELAY_MS) {
        return { action: "CAPTURE_IN_PROGRESS" };
      }

      // Claim the retry while holding the row lock.
      await tx.paymentAttempt.update({
        where: { id: attempt.id },
        data: {
          captureRequestedAt: new Date(),
        },
      });

      return {
        action: "RECONCILE_CAPTURE",
        attemptId: attempt.id,
      };
    }

    

    const winner = await findWinningAttempt(tx, payment.id);

    if (payment.status === "Paid" && reservation.status !== "CONSUMED") {
      // finalizeCapturing
      return {
        action: "RECONCILE_CAPTURE",
        attemptId: winner.id
      };
    }

    if (payment.status === "Paid"  && reservation.status === "CONSUMED") {
      const isSameAttempt = winner?.gatewayPaymentId === entity.id;
      if(!isSameAttempt){
        await tx.paymentAttempt.update({
          where: {id : attempt.id}, data: {status : "EXPIRED_UNCAPTURED"}
        })
      } 
      return {
        action:
          isSameAttempt
            ? "ALREADY_PAID"
            : "ANOTHER_ATTEMPT_ALREADY_PAID",
      };
    }
    

    if (payment.status === "Refunded") {
      await tx.paymentAttempt.update({
        where: { id: attempt.id },
        data: {
          status: "REVIEW_REQUIRED",
          failureCode: "PAYMENT_ALREADY_REFUNDED",
        },
      });

      return { action: "ORDER_NOT_ELIGIBLE" };
    }

    if (["Cancelled", "CancelRequested"].includes(order.status)) {
      await tx.paymentAttempt.update({
        where: { id: attempt.id },
        data: {
          status: "EXPIRED_UNCAPTURED",
          authorizedAt,
          failureCode: "ORDER_CANCELLED",
        },
      });

      return { action: "ORDER_NOT_ELIGIBLE" };
    }

    // A previously started capture must be reconciled first.
    const anyCapturingAttempt = await tx.paymentAttempt.findFirst({
      where: {
        paymentId: payment.id,
        status: "CAPTURE_PENDING",
      },
    });
    if(anyCapturingAttempt){
      await tx.paymentAttempt.update({
        where: { id: attempt.id },
        data: {
          status: "EXPIRED_UNCAPTURED",
          captureRequestedAt: new Date(),
        },
      });
      return {
        action: "RECONCILE_CAPTURE",
        attemptId: anyCapturingAttempt.id,
      };
    };


    // Only a HELD reservation can be claimed for a new capture.
    // Use Razorpay's payment creation time.
    if (
      reservation.status !== "HELD" ||
      authorizedAt > order.expireAt
    ) {
      await tx.paymentAttempt.update({
        where: { id: attempt.id },
        data: {
          status: "EXPIRED_UNCAPTURED",
          authorizedAt,
        },
      });

      return { action: "RESERVATION_NOT_ELIGIBLE" };
    }

    if(reservation.status !== "HELD") {
      throw new Error("AUTHORIZE_RESERVATION_STATUS_MISMATCH");
    }

    const now = new Date();

    await tx.inventoryReservation.update({
      where: { id: reservation.id },
      data: {
        status: "CLAIMED",
        claimedAt: now,
      },
    });

    await tx.paymentAttempt.update({
      where: { id: attempt.id },
      data: {
        status: "CAPTURE_PENDING",
        authorizedAt,
        captureRequestedAt: now,
        failureCode: null,
        failureDescription: null,
      },
    });

    await tx.payment.update({
      where: { id: payment.id },
      data: {status: "Processing"}
    });

    return {
      action: "CAPTURE",
      attemptId: attempt.id,
      amountPaise: toPaise(attempt.amount),
    };
  });
  console.log("result", result.action)
  if (
    !["CAPTURE", "RECONCILE_CAPTURE"].includes(result.action)
  ) {
    return result;
  }

  const attempt = await prisma.paymentAttempt.findUnique({
    where: { id: result.attemptId },
  });

  if (!attempt?.gatewayPaymentId) {
    throw new Error("MISSING_GATEWAY_PAYMENT_ID");
  }

  // A previous invocation may have completed capture but failed
  // before updating the database. Check before retrying capture.
  if (result.action === "RECONCILE_CAPTURE") {
    const remote = await razorpayInstance.payments.fetch(
      attempt.gatewayPaymentId
    );
    
    if (remote.status === "captured" && remote.captured === true) {
      return finalizeCapturedPayment({
        orderId,
        gatewayPayment: remote,
        webhookEventId,
      });
    }

    if (remote.status === "failed") {
      return markAttemptFailed(
        attempt.id,
        remote,
        webhookEventId
      );
    }

    if (remote.status !== "authorized") {
      await prisma.paymentAttempt.update({
        where: { id: attempt.id },
        data: {
          status: "REVIEW_REQUIRED",
          failureCode: "CAPTURE_OUTCOME_UNRESOLVED",
        },
      });
      throw new customError({isReviewRequired: true, message: "CAPTURE_OUTCOME_UNRESOLVED"});
    }
  }

  let captured;

  try {
    captured = await razorpayInstance.payments.capture(
      attempt.gatewayPaymentId,
      result.amountPaise || toPaise(attempt.amount),
      "INR"
    );
  } catch (error) {
    // Capture might have succeeded even if the response was lost.
    try {
      const remote = await razorpayInstance.payments.fetch(
        attempt.gatewayPaymentId
      );

      if (remote.status === "captured" && remote.captured === true) {
        return finalizeCapturedPayment({
          orderId,
          gatewayPayment: remote,
          webhookEventId,
        });
      }

      if (remote.status === "failed") {
        return markAttemptFailed(
          attempt.id,
          remote,
          webhookEventId
        );
      }
    } catch {
      // Preserve CAPTURE_PENDING and CLAIMED.
      // Inngest retry/reconciliation will resolve it.
    }

    throw new customError({isReviewRequired: true, message: "RAZORPAY_CAPTURE_REJECTED"});
  }

  if (
    captured.status === "captured" &&
    captured.captured === true
  ) {
    return finalizeCapturedPayment({
      orderId,
      gatewayPayment: captured,
      webhookEventId,
    });
  }

  // An unexpected response is not proof of failure.
  const remote = await razorpayInstance.payments.fetch(
    attempt.gatewayPaymentId
  );

  if (remote.status === "captured" && remote.captured === true) {
    return finalizeCapturedPayment({
      orderId,
      gatewayPayment: remote,
      webhookEventId,
    });
  }

  if (remote.status === "failed") {
    return markAttemptFailed(
      attempt.id,
      remote,
      webhookEventId
    );
  }
  
  await prisma.paymentAttempt.update({
    where: { id: attempt.id },
    data: {
      status: "REVIEW_REQUIRED",
      failureCode: "CAPTURE_OUTCOME_UNRESOLVED",
    },
  });
  throw new customError({isReviewRequired: true, message: "CAPTURE_OUTCOME_UNRESOLVED"});
}

/* -------------------------------------------------------
   HANDLE PAYMENT FAILED
------------------------------------------------------- */

async function markAttemptFailed(
  attemptId,
  remotePayment,
  webhookEventId
) {
  return prisma.$transaction(async (tx) => {
    const pointer = await tx.paymentAttempt.findUnique({
      where: { id: attemptId },
      include: { payment: true },
    });

    if (!pointer) {
      throw new Error("ATTEMPT_NOT_FOUND");
    }

    const { payment } = pointer;
    const orderId = payment.orderId;

    await tx.$queryRaw`
      SELECT "id" FROM "Order"
      WHERE "id" = ${orderId}
      FOR UPDATE
    `;

    await tx.$queryRaw`
      SELECT "id" FROM "InventoryReservation"
      WHERE "orderId" = ${orderId}
      FOR UPDATE
    `;

    await tx.$queryRaw`
      SELECT "id" FROM "Payment"
      WHERE "id" = ${payment.id}
      FOR UPDATE
    `;

    await tx.$queryRaw`
      SELECT "id" FROM "PaymentAttempt"
      WHERE "id" = ${attemptId}
      FOR UPDATE
    `;

    const attempt = await tx.paymentAttempt.findUnique({
      where: { id: attemptId },
    });

    if (attempt.status === "CAPTURED") {
      return { action: "ALREADY_CAPTURED" };
    }

    await tx.paymentAttempt.update({
      where: { id: attemptId },
      data: {
        status: "FAILED",
        failureCode: remotePayment.error_code || "PAYMENT_FAILED",
        failureDescription:
          remotePayment.error_description ||
          "Razorpay reported payment failure.",
      },
    });

    const activeAttempts = await tx.paymentAttempt.count({
      where: {
        paymentId: payment.id,
        id: { not: attemptId },
        status: {
          in: ["CAPTURE_PENDING", "AUTHORIZED"],
        },
      },
    });

    if (activeAttempts === 0) {
      const reservation = await tx.inventoryReservation.findUnique({
        where: { orderId },
      });

      // Return the stock to HELD, not RELEASED.
      // Your existing expiry worker owns the actual release.
      if (reservation?.status === "CLAIMED") {
        await tx.inventoryReservation.update({
          where: { id: reservation.id },
          data: { status: "HELD", claimedAt: null },
        });
      }

      const freshPayment = await tx.payment.findUnique({
        where: { id: payment.id },
      });

      if (freshPayment.status === "Processing") {
        await tx.payment.update({
          where: { id: payment.id },
          data: { status: "Pending" },
        });
      }
    }

    if (webhookEventId) {
      await tx.webhookEvent.update({
        where: { id: webhookEventId },
        data: {
          status: "PROCESSED",
          processedAt: new Date(),
          lastError: null,
        },
      });
    }

    return { action: "ATTEMPT_FAILED" };
  });
}

/* -------------------------------------------------------
   MAIN WEBHOOK PROCESSOR
------------------------------------------------------- */

export const processRazorpayWebhook = inngest.createFunction(
  {
    id: "process-razorpay-webhook",
    retries: 3,
    concurrency: [
      { limit: 1, key: "event.data.gatewayOrderId" }, 
      { limit: 10 },
    ],
    triggers: {
      event: "razorpay/webhook.received",
    }
  },
  async ({ event, logger }) => {
    const measure = (label, start) => {
      console.log(`[PAYMENT] ${label}: ${Date.now() - start}ms`);
    };
    if(!event.data.webhookEventId){
      throw new Error("WEBHOOK_EVENT_ID_MISSING");
    }

    let start = Date.now();
    const webhookEventId = event.data.webhookEventId;

    const webhook = await prisma.webhookEvent.findUnique({
      where: { id: webhookEventId },
    });
    
    measure("IN_MAIN_FN-FETCH_WEBHOOK", start);

    if (!webhook) {
      throw new Error("WEBHOOK_EVENT_NOT_FOUND");
    }

    if ( ["PROCESSED", "IGNORED", "REVIEW_REQUIRED"].includes(webhook.status)) {
      return { action: webhook.status };
    }

    const supportedEvents = [
      "payment.authorized",
      "payment.captured",
      "payment.failed",
    ];

    if (!supportedEvents.includes(webhook.eventType)) {
      await markWebhook(webhook.id, "IGNORED");
      return { action: "IGNORED" };
    }

    start = Date.now();
    try { 
      await prisma.webhookEvent.update({
        where: { id: webhook.id },
        data: {
          status: "PROCESSING",
          attempts: { increment: 1 },
        },
      });

      const entity = getEntity(webhook.payload);

      if (!entity || !webhook.orderId) {
        throw new Error("INVALID_STORED_WEBHOOK");
      }

      const order = await prisma.order.findUnique({
        where: { id: webhook.orderId },
        include: { payment: true },
      });
      if(!order) {
        throw new Error("ORDER_NOT_FOUND");
      }
      if (!order?.payment) {
        throw new Error("ORDER_OR_PAYMENT_NOT_FOUND");
      }

      const reservation = await prisma.inventoryReservation.findUnique({
        where: { orderId: order.id },
      });
      measure("IN_MAIN_FN-FETCH_RESERVATION", start);
      if(!reservation) {
        throw new Error("RESERVATION_NOT_FOUND");
      }
      validateEntity(entity, webhook.eventType, order,webhook);
      
      let result;

      switch (webhook.eventType) {
        case "payment.authorized":
          start = Date.now();
          result = await handleAuthorized(
            order.id,
            entity,
            webhook.id
          );
          measure("AFTER_AUTHORIZED", start);
          break;

        case "payment.captured":
          start = Date.now();
          result = await finalizeCapturedPayment({
            orderId: order.id,
            gatewayPayment: entity,
            webhookEventId: webhook.id,
          });
          measure("AFTER_CAPTURED", start);
          break;

        case "payment.failed":
          start = Date.now();
          result = await prisma.$transaction(async (tx) => {
            const {
              attempt,
            } = await lockPaymentContext(
              tx,
              order.id,
              entity.id
            );

            return { attemptId: attempt.id };
          });

          result = await markAttemptFailed(
            result.attemptId,
            entity,
            webhook.id
          );
          measure("AFTER_FAILED", start);
          break;
      }

      if (
        !["PROCESSED", "REVIEW_REQUIRED"].includes(
          (await prisma.webhookEvent.findUnique({
            where: { id: webhook.id },
            select: { status: true },
          }))?.status
        )
      ) {
        await markWebhook(webhook.id, "PROCESSED", result?.action);
      }

      logger.info("Razorpay webhook processed", {
        webhookEventId,
        eventType: webhook.eventType,
        action: result?.action,
      });

      return result;



    } catch (error) {
      await markWebhook(
        webhook.id,
        error?.isReviewRequired ? "REVIEW_REQUIRED" : "FAILED",
        error?.message || "UNKNOWN_WEBHOOK_ERROR"
      );

      logger.error("Razorpay webhook processing failed", {
        webhookEventId,
        error: error?.message || "UNKNOWN_ERROR",
      });
      console.log("ERROR:",error?.message);
      // throw error;
    }
  }
);

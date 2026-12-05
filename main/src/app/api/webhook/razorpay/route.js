
import {
  createHash,
  createHmac,
  timingSafeEqual,
} from "node:crypto";

import { NextResponse } from "next/server";
import { z } from "zod";

import { prisma } from "@/app/lib/prisma";
import { PaymentEntitySchema, WebhookEnvelopeSchema } from "@/app/lib/validation/razorpayWebhook.schema";
import { inngest } from "@/app/lib/inngest/client";

export const runtime = "nodejs";

// Only events that this application currently processes.
const SUPPORTED_PAYMENT_EVENTS = {
  "payment.authorized": "authorized",
  "payment.failed": "failed",
  "payment.captured": "captured",
};

// ---------------------------------------------
// Helpers
// ---------------------------------------------

function verifyWebhookSignature(rawBody, signature, secret) {
  if (!signature || !secret) return false;

  // SHA-256 hexadecimal digest must contain 64 characters.
  if (!/^[a-f0-9]{64}$/i.test(signature)) {
    return false;
  }

  const expectedSignature = createHmac("sha256", secret)
    .update(rawBody)
    .digest();

  const receivedSignature = Buffer.from(signature, "hex");

  if (receivedSignature.length !== expectedSignature.length) {
    return false;
  }

  return timingSafeEqual(
    expectedSignature,
    receivedSignature
  );
}

function getString(value) {
  return typeof value === "string" && value.trim()
    ? value.trim()
    : null;
}

function getEventId(request) {
  const headerValue = request.headers.get(
    "x-razorpay-event-id"
  );

  const parsed = z
    .string()
    .trim()
    .min(1)
    .max(255)
    .safeParse(headerValue ?? "");

  return parsed.success ? parsed.data : null;
}

function getDedupeKey(eventId, rawBody) {
  if (eventId) {
    return `razorpay:event:${eventId}`;
  }

  // Fallback for a correctly signed event with no event ID.
  const bodyHash = createHash("sha256")
    .update(rawBody)
    .digest("hex");

  return `razorpay:body:${bodyHash}`;
}

// Convert the stored rupee Decimal into integer paise
function rupeesToPaise(decimalAmount) {
  return BigInt(decimalAmount.mul(100).toFixed(0));
}

// ---------------------------------------------
// Route
// ---------------------------------------------

export async function POST(request) {
  try {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!secret) {
      console.error("Razorpay webhook secret is not configured");

      return NextResponse.json(
        { error: "Webhook is not configured" },
        { status: 500 }
      );
    }

    //Signature header is mandatory.
    const signature = request.headers.get(
      "x-razorpay-signature"
    );

    if (!signature) {
      return NextResponse.json(
        { error: "Missing webhook signature" },
        { status: 400 }
      );
    }

    // using buffer() preserves the exact binary to compare
    // using text() will create utf-8 string which will be reconverted to binary and has cases invalid byte replacement.
    const rawBody = Buffer.from(
      await request.arrayBuffer()
    );

    if (rawBody.length === 0 || rawBody.length > 1024 * 1024) {
      return NextResponse.json(
        { error: "Invalid webhook body size" },
        { status: 400 }
      );
    }

    const signatureValid = verifyWebhookSignature(
      rawBody,
      signature,
      secret
    );

    if (!signatureValid) {
      return NextResponse.json(
        { error: "Invalid webhook signature" },
        { status: 400 }
      );
    }

    //Parse the now-authenticated JSON payload.
    let rawEvent;

    try {
      rawEvent = JSON.parse(rawBody.toString("utf8"));
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON payload" },
        { status: 400 }
      );
    }
    console.log("rawEvent", rawEvent);
    const envelopeResult =
      WebhookEnvelopeSchema.safeParse(rawEvent);

    if (!envelopeResult.success) {
      return NextResponse.json(
        { error: "Invalid webhook envelope" },
        { status: 400 }
      );
    }

    const eventData = envelopeResult.data;
    const eventType = eventData.event;

    // Extract event ID and construct a dedupe key.
    const eventId = getEventId(request);
    const dedupeKey = getDedupeKey(eventId, rawBody);

    let recordStatus = "IGNORED";
    let lastError = null;

    let gatewayPaymentId = null;
    let gatewayOrderId = null;
    let matchedOrderId = null;

    // Validate supported payment events.
    if (Object.hasOwn(SUPPORTED_PAYMENT_EVENTS, eventType)) {
      // Start in review state. Only promote to PENDING
      // after every required validation succeeds.
      recordStatus = "REVIEW_REQUIRED";

      const paymentCandidate =
        eventData.payload?.payment?.entity;

      // Preserve IDs when they are available, even if
      // the rest of the entity fails validation.
      gatewayPaymentId = getString(paymentCandidate?.id);
      gatewayOrderId = getString(paymentCandidate?.order_id);

      const paymentResult =
        PaymentEntitySchema.safeParse(paymentCandidate);

      if (!paymentResult.success) {
        lastError = "INVALID_PAYMENT_ENTITY";
      } else {
        const entity = paymentResult.data;

        gatewayPaymentId = entity.id;
        gatewayOrderId = entity.order_id;

        // Check notes.storeOrderId.
        const storeOrderId = getString(
          entity.notes?.storeOrderId
        );

        if (!storeOrderId) {
          lastError = "MISSING_STORE_ORDER_ID";
        } else {
          // Resolve the internal order and its payment.
          const order = await prisma.order.findUnique({
            where: {
              id: storeOrderId,
            },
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

          if (!order) {
            lastError = "ORDER_NOT_FOUND";
          } else {
            matchedOrderId = order.id;

            if (!order.payment) {
              lastError = "PAYMENT_RECORD_NOT_FOUND";
            } else if (
              order.payment.gatewayOrderId !== entity.order_id
            ) {
              lastError = "RAZORPAY_ORDER_ID_MISMATCH";
            } else if (entity.currency !== "INR") {
              lastError = "CURRENCY_MISMATCH";
            } else {
              // Compare the gateway amount in paise
              // against our stored payment amount in rupees.
              const expectedPaise = rupeesToPaise(
                order.payment.amount
              );

              const receivedPaise = BigInt(entity.amount);

              if (expectedPaise !== receivedPaise) {
                lastError = "PAYMENT_AMOUNT_MISMATCH";
              } else {
                // Make sure the event and entity status agree.
                const expectedStatus =
                  SUPPORTED_PAYMENT_EVENTS[eventType];

                if (entity.status !== expectedStatus) {
                  lastError = "PAYMENT_EVENT_STATUS_MISMATCH";
                } else {
                  // All intake validations passed.
                  recordStatus = "PENDING";
                  lastError = null;
                }
              }
            }
          }
        }
      }
    }

    // Unsupported authenticated event types remain IGNORED.
    // They are still recorded for audit purposes.

    // Persist the event before acknowledging Razorpay.
    let webhookRecord;
    let duplicate = false;

    try {
      webhookRecord = await prisma.webhookEvent.create({
        data: {
          gatewayEventId: eventId,
          dedupeKey,

          eventType,

          gatewayPaymentId,
          gatewayOrderId,

          orderId: matchedOrderId,

          payload: eventData,

          status: recordStatus,
          lastError,
        },
      });
    } catch (error) {
      // Prisma unique constraint violation.
      // This can happen when Razorpay retries a delivery.
      if (error?.code !== "P2002") {
        throw error;
      }

      const existing = await prisma.webhookEvent.findFirst({
        where: eventId
          ? {
            OR: [
              { dedupeKey },
              { gatewayEventId: eventId },
            ],
          }
          : { dedupeKey },
      });

      if (!existing) {
        throw error;
      }

      webhookRecord = existing;
      duplicate = true;
    }

    // Dispatch only validated, matched payment events. 
    if (Object.hasOwn(SUPPORTED_PAYMENT_EVENTS, eventType) && webhookRecord && ["PENDING", "FAILED"].includes(webhookRecord.status)) {
      try {
        await inngest.send({
          name: "razorpay/webhook.received",
          data: {
            webhookEventId: webhookRecord.id,
            gatewayOrderId: webhookRecord.gatewayOrderId
          },
        });
      } catch (error) {
        console.error("Razorpay webhook dispatch failed:", {
          name: error?.name,
          code: error?.code,
        });

        return NextResponse.json(
          { error: "Unable to queue webhook processing" },
          { status: 503 }
        );
      }
    }

    return NextResponse.json(
      {
        received: true,
        duplicate,
      },
      { status: 200 }
    );
  } catch (error) {
    // Do not log the full webhook payload or secrets.
    console.error("Razorpay webhook intake failed:", {
      code: error?.code,
      name: error?.name,
      message : error?.message,
    });

    // DB or queue failure should be retryable.
    return NextResponse.json(
      { error: "Unable to accept webhook right now" },
      { status: 503 }
    );
  }
}

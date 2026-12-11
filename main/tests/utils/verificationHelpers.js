import { expect } from "vitest";
import { prisma } from "../../src/app/lib/prisma.js";


export async function verifyWebhookReviewRequired(webhookId, expectedError) {
  const webhook = await prisma.webhookEvent.findUnique({
    where: { id: webhookId },
  });
  console.log("webhook", expectedError, webhook);
  expect(webhook.status).toBe("REVIEW_REQUIRED");
  expect(webhook.lastError).toBe(expectedError);
}

export async function verifyWebhookProcessed(webhookId, expectedError = null) {
  const webhook = await prisma.webhookEvent.findUnique({
    where: { id: webhookId },
  });

  expect(webhook.status).toBe("PROCESSED");
  if(expectedError) expect(webhook.lastError).toBe(expectedError);
  if(!expectedError) expect(webhook.lastError).toBeNull();
  expect(webhook.processedAt).not.toBeNull();
}

export async function verifyWebhookFailed(webhookId, expectedError) {
  const webhook = await prisma.webhookEvent.findUnique({
    where: { id: webhookId },
  });
  console.log("webhook", expectedError, webhook);
  expect(webhook.status).toBe("FAILED");
  expect(webhook.lastError).toBe(expectedError);
}

export async function verifyWebhookIgnored(webhookId) {
  const webhook = await prisma.webhookEvent.findUnique({
    where: { id: webhookId },
  });

  expect(webhook.status).toBe("IGNORED");
}

export async function verifyPaymentAttemptStatus(
  paymentId,
  gatewayPaymentId,
  expectedStatus
) {
  const attempt = await prisma.paymentAttempt.findUnique({
    where: { gatewayPaymentId },
  });

  expect(attempt).not.toBeNull();
  expect(attempt.status).toBe(expectedStatus);
  expect(attempt.paymentId).toBe(paymentId);
}

export async function verifyReservationStatus(orderId, expectedStatus) {
  const reservation = await prisma.inventoryReservation.findUnique({
    where: { orderId },
  });

  expect(reservation).not.toBeNull();
  expect(reservation.status).toBe(expectedStatus);
}

export async function verifyPaymentStatus(orderId, expectedStatus) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { payment: true },
  });

  expect(order.payment).not.toBeNull();
  expect(order.payment.status).toBe(expectedStatus);
}

export async function verifyOrderStatus(orderId, expectedStatus) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
  });

  expect(order.status).toBe(expectedStatus);
}

export async function verifyPaymentAttemptHasFields(
  gatewayPaymentId,
  fields
) {
  const attempt = await prisma.paymentAttempt.findUnique({
    where: { gatewayPaymentId },
  });

  expect(attempt).not.toBeNull();

  Object.entries(fields).forEach(([key, value]) => {
    expect(attempt[key]).toBe(value);
  });
}

export async function verifyPaymentAmountsMatch(
  orderId,
  expectedAmount
) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { payment: true },
  });

  expect(Number(order.payment.amount)).toBe(expectedAmount);
}

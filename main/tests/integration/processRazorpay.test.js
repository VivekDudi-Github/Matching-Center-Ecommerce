
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { cleanupDatabase } from '../utils/cleanUpDB';
import { createInventoryReservation, createTestAddress, createTestOrder, createTestPayment, createTestUser, createTestWebhook, createPaymentAttemptWithStatus } from '../utils/createData';
import { plainPayment, paymentAttemptStatuses } from '../fixtures/mockPaymentData';
import { getWebhookPayload, plainWebhookEvent, getCapturedWebhookPayload, getFailedWebhookPayload, getWebhookPayloadWithAmountMismatch, getWebhookPayloadWithCurrencyMismatch, getWebhookPayloadWithoutStoreOrderId, getWebhookPayloadWithWrongPaymentId, getWebhookPayloadWithWrongOrderId } from '../fixtures/mockWebhookData';
import { razorpayPaymentResponses, razorpayCaptureResponses, configureSequentialMocks } from '../fixtures/razorpayApiResponses';
import { verifyWebhookReviewRequired, verifyWebhookProcessed, verifyWebhookFailed, verifyPaymentAttemptStatus, verifyReservationStatus, verifyPaymentStatus, verifyOrderStatus, verifyPaymentAttemptHasFields } from '../utils/verificationHelpers';
import { prisma } from "../../src/app/lib/prisma.js";



const razorpayMocks = vi.hoisted(() => ({
  paymentsFetch: vi.fn(),
  paymentsCapture: vi.fn(),
}));

vi.mock("razorpay", () => ({
  default: class Razorpay {
    constructor() {
      this.payments = {
        fetch: razorpayMocks.paymentsFetch,
        capture: razorpayMocks.paymentsCapture,
      };
    }
  },
}));

vi.mock("server-only", () => ({}));

import { processRazorpayWebhook } from "@/app/lib/inngest/functions/processRazorpayWebhook";
import { happyPathScenerioData } from '../utils/expectedData';
import { PaymentStatus } from '@/generated/prisma/enums';

let gatewayOrderId = "order_DaZlswtdcn9UXV";

describe('processRazorpayWebhook', () => {
  let customer = null;
  let address = null;
  let testCounter = 0;

  // Helper to generate unique IDs for each test
  const generateId = (prefix) => `${prefix}_${Date.now()}_${Math.random().toString(36).substring(7)}_${testCounter++}`;

  const mockLogger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  };

  beforeAll(async () => {
    await cleanupDatabase(true);
    customer = await createTestUser();
    address = await createTestAddress(customer.id);
  });

  beforeEach( async() => {
    await cleanupDatabase();
    vi.resetAllMocks();
  });

  
  // it("check the happy path scenerio", async() => {
  //   const gatewayPaymentId = generateId("pay");

  //   const order = await createTestOrder({
  //     userId: customer.id,
  //     addressId: address.id,
  //   });

  //   const payment = await createTestPayment({...plainPayment,
  //     orderId: order.id,
  //     customerId: customer.id
  //   });

  //   const reservation = await createInventoryReservation(order.id);

  //   const webhook = await createTestWebhook({...plainWebhookEvent,
  //     gatewayOrderId: payment.gatewayOrderId,
  //     gatewayPaymentId,
  //     orderId: order.id ,
  //     payload: getWebhookPayload(order.id, gatewayPaymentId, payment.gatewayOrderId, customer.id)
  //   });


  //   // razorpayMocks.paymentsFetch.mockResolvedValueOnce({
  //   //   id: gatewayPaymentId,
  //   //   status: "authorized",
  //   //   amount: 3300, 
  //   //   currency: "INR",
  //   //   captured : false
  //   // }).mockResolvedValue({
  //   //   id: gatewayPaymentId,
  //   //   status: "captured",
  //   //   amount: 33000, 
  //   //   currency: "INR",
  //   //   captured : true      
  //   // });

  //   razorpayMocks.paymentsCapture.mockResolvedValue({
  //     id: gatewayPaymentId,
  //     status: "captured",
  //     amount: 33000,
  //     currency: "INR",
  //     order_id: payment.gatewayOrderId,
  //     captured: true
  //   });


  //   await processRazorpayWebhook.fn({
  //     event: {
  //       name: "razorpay/webhook.received",
  //       data: {
  //         gatewayOrderId: payment.gatewayOrderId,
  //         webhookEventId: webhook.id,
  //       },
  //     },
  //     logger: mockLogger,
  //   });

  //   const {
  //     paymentAmount,
  //     orderAmount,
  //     atttemptAmount,
  //     reservationStatus,
  //     paymentStatus,
  //     orderStatus,
  //     attemptStatus,
  //     webhookStatus 
  //   } = await happyPathScenerioData(order.id);


  //   expect(reservationStatus).toBe('CONSUMED');
  //   expect(paymentStatus).toBe('Paid');
  //   expect(orderStatus).toBe('Confirmed');
  //   expect(attemptStatus).toBe('CAPTURED');
  //   expect(webhookStatus).toBe('PROCESSED');
  //   expect(Number(paymentAmount)).toBe(330);
  //   expect(Number(atttemptAmount)).toBe(330);
  //   expect(Number(orderAmount)).toBe(330);
  // });



  // it('handles duplicate webhook processing', async () => {
  //     console.log('Testing duplicate webhook processing...');
  // });

  // // ============================================================
  // // Category 1: Happy Path Variations
  // // ============================================================

  // it("handles captured payment event", async () => {
  //   const gatewayPaymentId = generateId("pay");

  //   const order = await createTestOrder({
  //     userId: customer.id,
  //     addressId: address.id,
  //   });

  //   const payment = await createTestPayment({
  //     ...plainPayment,
  //     orderId: order.id,
  //     customerId: customer.id
  //   });

  //   const reservation = await createInventoryReservation(order.id);

  //   const webhook = await createTestWebhook({
  //     ...plainWebhookEvent,
  //     eventType: "payment.captured",
  //     gatewayPaymentId,
  //     gatewayOrderId: payment.gatewayOrderId,
  //     orderId: order.id,
  //     payload: getCapturedWebhookPayload(order.id, gatewayPaymentId, payment.gatewayOrderId, customer.id)
  //   });

  //   razorpayMocks.paymentsFetch.mockResolvedValue(
  //     razorpayPaymentResponses.captured(gatewayPaymentId, gatewayOrderId)
  //   );

  //   await processRazorpayWebhook.fn({
  //     event: {
  //       name: "razorpay/webhook.received",
  //       data: {
  //         webhookEventId: webhook.id,
  //         gatewayOrderId: payment.gatewayOrderId,
  //       },
  //     },
  //     logger: mockLogger,
  //   });

  //   await verifyWebhookProcessed(webhook.id);
  //   await verifyPaymentStatus(order.id, "Paid");
  //   await verifyOrderStatus(order.id, "Confirmed");
  //   await verifyReservationStatus(order.id, "CONSUMED");
  //   await verifyPaymentAttemptStatus(payment.id, gatewayPaymentId, "CAPTURED");
  // });

  // it("handles failed payment event", async () => {
  //   const gatewayPaymentId = generateId("pay");

  //   const order = await createTestOrder({
  //     userId: customer.id,
  //     addressId: address.id,
  //   });

  //   const payment = await createTestPayment({
  //     ...plainPayment,
  //     orderId: order.id,
  //     customerId: customer.id
  //   });

  //   const reservation = await createInventoryReservation(order.id);

  //   const webhook = await createTestWebhook({
  //     ...plainWebhookEvent,
  //     eventType: "payment.failed",
  //     gatewayPaymentId,
  //     gatewayOrderId: payment.gatewayOrderId,
  //     orderId: order.id,
  //     payload: getFailedWebhookPayload(order.id, gatewayPaymentId, payment.gatewayOrderId, customer.id)
  //   });

  //   razorpayMocks.paymentsFetch.mockResolvedValue(
  //     razorpayPaymentResponses.failed(gatewayPaymentId, payment.gatewayOrderId)
  //   );

  //   await processRazorpayWebhook.fn({
  //     event: {
  //       name: "razorpay/webhook.received",
  //       data: {
  //         webhookEventId: webhook.id,
  //       },
  //     },
  //     logger: mockLogger,
  //   });

  //   await verifyWebhookProcessed(webhook.id);
  //   await verifyPaymentAttemptStatus(payment.id, gatewayPaymentId, "FAILED");
  //   // Reservation should remain CLAIMED, not released
  //   await verifyReservationStatus(order.id, "HELD");
  // });

  // // add test for the failure after the claimed reservation

  // // ============================================================
  // // Category 2: Validation Failures
  // // ============================================================

  // it("handles amount mismatch", async () => {
  //   const gatewayPaymentId = generateId("pay");

  //   const order = await createTestOrder({
  //     userId: customer.id,
  //     addressId: address.id,
  //   });

  //   const payment = await createTestPayment({
  //     ...plainPayment,
  //     orderId: order.id,
  //     customerId: customer.id
  //   });

  //   const reservation = await createInventoryReservation(order.id);

  //   const webhook = await createTestWebhook({
  //     ...plainWebhookEvent,
  //     gatewayPaymentId,
  //     gatewayOrderId: payment.gatewayOrderId,
  //     orderId: order.id,
  //     payload: getWebhookPayloadWithAmountMismatch(order.id, gatewayPaymentId, payment.gatewayOrderId, customer.id, 50000)
  //   });

  //   await processRazorpayWebhook.fn({
  //     event: {
  //       name: "razorpay/webhook.received",
  //       data: {
  //         webhookEventId: webhook.id,
  //         gatewayOrderId,
  //       },
  //     },
  //     logger: mockLogger,
  //   });

  //   await verifyWebhookFailed(webhook.id, "WEBHOOK_AMOUNT_MISMATCH");
  // });

  // it("handles currency mismatch", async () => {
  //   const gatewayPaymentId = generateId("pay");

  //   const order = await createTestOrder({
  //     userId: customer.id,
  //     addressId: address.id,
  //   });

  //   const payment = await createTestPayment({
  //     ...plainPayment,
  //     orderId: order.id,
  //     customerId: customer.id
  //   });

  //   const reservation = await createInventoryReservation(order.id);

  //   const webhook = await createTestWebhook({
  //     ...plainWebhookEvent,
  //     gatewayPaymentId,
  //     gatewayOrderId: payment.gatewayOrderId,
  //     orderId: order.id,
  //     payload: getWebhookPayloadWithCurrencyMismatch(order.id, gatewayPaymentId, payment.gatewayOrderId, customer.id)
  //   });

  //   await processRazorpayWebhook.fn({
  //     event: {
  //       name: "razorpay/webhook.received",
  //       data: {
  //         webhookEventId: webhook.id,
  //         gatewayOrderId
  //       },
  //     },
  //     logger: mockLogger,
  //   });

  //   await verifyWebhookFailed(webhook.id, "CURRENCY_MISMATCH");
  // });

  // it("handles gateway payment ID mismatch", async () => {
  //   const gatewayPaymentId = generateId("pay");
  //   const wrongPaymentId = generateId("pay");

  //   const order = await createTestOrder({
  //     userId: customer.id,
  //     addressId: address.id,
  //   });

  //   const payment = await createTestPayment({
  //     ...plainPayment,
  //     orderId: order.id,
  //     customerId: customer.id
  //   });

  //   const reservation = await createInventoryReservation(order.id);

  //   const webhook = await createTestWebhook({
  //     ...plainWebhookEvent,
  //     gatewayPaymentId: payment.gatewayPaymentId,
  //     gatewayOrderId: payment.gatewayOrderId,
  //     orderId: order.id,
  //     payload: getWebhookPayloadWithWrongPaymentId(order.id, wrongPaymentId, payment.gatewayOrderId, customer.id, wrongPaymentId)
  //   });

  //   razorpayMocks.paymentsCapture.mockResolvedValue(
  //     razorpayCaptureResponses.success(gatewayPaymentId, payment.gatewayOrderId)
  //   );

  //   await processRazorpayWebhook.fn({
  //     event: {
  //       name: "razorpay/webhook.received",
  //       data: {
  //         webhookEventId: webhook.id,
  //         gatewayOrderId: payment.gatewayOrderId
  //       },
  //     },
  //     logger: mockLogger,
  //   });

  //   await verifyWebhookFailed(webhook.id, "WEBHOOK_PAYMENT_IDENTITY_MISMATCH");
  // });

  // it("handles missing store order ID", async () => {
  //   const gatewayPaymentId = generateId("pay");

  //   const order = await createTestOrder({
  //     userId: customer.id,
  //     addressId: address.id,
  //   });

  //   const payment = await createTestPayment({
  //     ...plainPayment,
  //     orderId: order.id,
  //     customerId: customer.id
  //   });

  //   const reservation = await createInventoryReservation(order.id);

  //   const webhook = await createTestWebhook({
  //     ...plainWebhookEvent,
  //     gatewayOrderId: payment.gatewayOrderId,
  //     orderId: order.id,
  //     gatewayPaymentId,
  //     payload: getWebhookPayloadWithoutStoreOrderId(order.id, gatewayPaymentId, payment.gatewayOrderId, customer.id)
  //   });

  //   await processRazorpayWebhook.fn({
  //     event: {
  //       name: "razorpay/webhook.received",
  //       data: {
  //         webhookEventId: webhook.id,
  //         gatewayOrderId
  //       },
  //     },
  //     logger: mockLogger,
  //   });

  //   await verifyWebhookFailed(webhook.id, "WEBHOOK_NOTES_ORDER_ID_MISMATCH");
  // });

  // it("handles order not found", async () => {
  //   const gatewayPaymentId = generateId("pay");
  //   const nonExistentOrderId = "00000000-0000-0000-0000-000000000000";

  //   const webhook = await createTestWebhook({
  //     ...plainWebhookEvent,
  //     gatewayPaymentId,
  //     payload: getWebhookPayload(nonExistentOrderId, gatewayPaymentId, generateId("order"), customer.id)
  //   });

  //   await processRazorpayWebhook.fn({
  //     event: {
  //       name: "razorpay/webhook.received",
  //       data: {
  //         webhookEventId: webhook.id,
  //         gatewayOrderId
  //       },
  //     },
  //     logger: mockLogger,
  //   });

  //   await verifyWebhookFailed(webhook.id, "INVALID_STORED_WEBHOOK");
  // });

  // // ============================================================
  // // Category 3: Inventory Reservation Scenarios
  // // ============================================================

  // it("handles reservation already claimed by same attempt", async () => {
  //   const gatewayPaymentId = generateId("pay");

  //   const order = await createTestOrder({
  //     userId: customer.id,
  //     addressId: address.id,
  //   });

  //   const payment = await createTestPayment({
  //     ...plainPayment,
  //     orderId: order.id,
  //     customerId: customer.id
  //   });

  //   const reservation = await createInventoryReservation(order.id, "CLAIMED");

  //   // Create payment attempt that already claimed the reservation
  //   // any attempt with created less than 10 sec, is considered already in progress
  //   const existingAttempt = await createPaymentAttemptWithStatus(
  //     payment.id,
  //     gatewayPaymentId,
  //     paymentAttemptStatuses.CAPTURE_PENDING,
  //     {
  //       captureRequestedAt: new Date(Date.now() - 10 * 1000),
  //     }
  //   );

  //   const webhook = await createTestWebhook({
  //     ...plainWebhookEvent,
  //     gatewayOrderId: payment.gatewayOrderId,
  //     orderId: order.id,
  //     gatewayPaymentId,
  //     payload: getWebhookPayload(order.id, gatewayPaymentId, payment.gatewayOrderId, customer.id)
  //   });

  //   razorpayMocks.paymentsFetch.mockResolvedValue(
  //     razorpayPaymentResponses.authorized(gatewayPaymentId, payment.gatewayOrderId)
  //   );
  //   razorpayMocks.paymentsCapture.mockResolvedValue(
  //     razorpayCaptureResponses.success(gatewayPaymentId, payment.gatewayOrderId)
  //   );

  //   await processRazorpayWebhook.fn({
  //     event: {
  //       name: "razorpay/webhook.received",
  //       data: {
  //         webhookEventId: webhook.id,
  //         gatewayOrderId,
  //       },
  //     },
  //     logger: mockLogger,
  //   });

  //   // Should continue capture operation (idempotent)
  //   const totalAttempts = await prisma.paymentAttempt.findMany({
  //     where: {paymentId: payment.id}
  //   })

  //   expect(totalAttempts.length).toBe(1);

  //   await verifyWebhookProcessed(webhook.id);
  //   await verifyOrderStatus(order.id, "Confirmed");
  //   await verifyPaymentAttemptStatus(payment.id, gatewayPaymentId, paymentAttemptStatuses.CAPTURED);
  //   await verifyPaymentStatus(order.id, "Paid");
  // });

  // it("handles reservation claimed by different attempt", async () => {
  //   const gatewayPaymentId = generateId("pay");
  //   const existingPaymentId = generateId("pay");


  //   const order = await createTestOrder({
  //     userId: customer.id,
  //     addressId: address.id,
  //   });

  //   const payment = await createTestPayment({
  //     ...plainPayment,
  //     orderId: order.id,
  //     customerId: customer.id
  //   });

  //   const reservation = await createInventoryReservation(order.id, "CLAIMED");

  //   // Create first attempt that claimed the reservation
  //   const existingAttempt = await createPaymentAttemptWithStatus(
  //     payment.id,
  //     existingPaymentId,
  //     paymentAttemptStatuses.CAPTURE_PENDING,
  //     {
  //       captureRequestedAt: new Date(),
  //     }
  //   );


  //   const newPaymentId = generateId("pay");
  //   const webhook = await createTestWebhook({
  //     ...plainWebhookEvent,
  //     gatewayPaymentId: newPaymentId,
  //     gatewayOrderId: payment.gatewayOrderId,
  //     orderId: order.id,
  //     payload: getWebhookPayload(order.id, newPaymentId, payment.gatewayOrderId, customer.id)
  //   });

  //   razorpayMocks.paymentsFetch.mockResolvedValue(
  //     razorpayPaymentResponses.authorized(existingPaymentId, payment.gatewayOrderId)
  //   );

  //   razorpayMocks.paymentsCapture.mockResolvedValue(
  //     razorpayCaptureResponses.success(existingPaymentId, payment.gatewayOrderId)
  //   );


  //   await processRazorpayWebhook.fn({
  //     event: {
  //       name: "razorpay/webhook.received",
  //       data: {
  //         webhookEventId: webhook.id,
  //       },
  //     },
  //     logger: mockLogger,
  //   });

  //   await verifyWebhookProcessed(webhook.id);
  // });

  // // Verify webhook was processed (not reviewed) in previous test


  // it("handles reservation released", async () => {
  //   const gatewayPaymentId = generateId("pay");

  //   const order = await createTestOrder({
  //     userId: customer.id,
  //     addressId: address.id,
  //   });

  //   const payment = await createTestPayment({
  //     ...plainPayment,
  //     orderId: order.id,
  //     customerId: customer.id
  //   });

  //   const reservation = await createInventoryReservation(order.id, "RELEASED");

  //   const webhook = await createTestWebhook({
  //     ...plainWebhookEvent,
  //     gatewayOrderId: payment.gatewayOrderId,
  //     gatewayPaymentId: gatewayPaymentId,
  //     orderId: order.id,
  //     payload: getWebhookPayload(order.id, gatewayPaymentId, payment.gatewayOrderId, customer.id)
  //   });

  //   await processRazorpayWebhook.fn({
  //     event: {
  //       name: "razorpay/webhook.received",
  //       data: {
  //         webhookEventId: webhook.id,
  //       },
  //     },
  //     logger: mockLogger,
  //   });

  //   await verifyWebhookProcessed(webhook.id, "RESERVATION_NOT_ELIGIBLE");
  //   await verifyPaymentAttemptStatus(payment.id, gatewayPaymentId, "EXPIRED_UNCAPTURED");
  // });

  // it("handles reservation consumed with already paid attempt", async () => {
  //   const gatewayPaymentId = generateId("pay");

  //   const order = await createTestOrder({
  //     userId: customer.id,
  //     addressId: address.id,
  //   });

  //   const payment = await createTestPayment({
  //     ...plainPayment,
  //     status: "Paid",
  //     orderId: order.id,
  //     customerId: customer.id
  //   });

  //   const initialAttempt = await createPaymentAttemptWithStatus(payment.id, generateId("pay"), paymentAttemptStatuses.CAPTURED);
   

  //   const reservation = await createInventoryReservation(order.id, "CONSUMED");

  //   const webhook = await createTestWebhook({
  //     ...plainWebhookEvent,
  //     gatewayOrderId: payment.gatewayOrderId,
  //     gatewayPaymentId: gatewayPaymentId,
  //     orderId: order.id,
  //     payload: getWebhookPayload(order.id, gatewayPaymentId, payment.gatewayOrderId, customer.id)
  //   });

  //   await processRazorpayWebhook.fn({
  //     event: {
  //       name: "razorpay/webhook.received",
  //       data: {
  //         webhookEventId: webhook.id,
  //       },
  //     },
  //     logger: mockLogger,
  //   });
  //   const totalAttempts = await prisma.paymentAttempt.count({
  //     where: {
  //       paymentId: payment.id,
  //     },
  //   });
    
  //   expect(totalAttempts).toBe(2);
  //   await verifyPaymentAttemptStatus(payment.id, initialAttempt.gatewayPaymentId, paymentAttemptStatuses.CAPTURED);
  //   await verifyPaymentAttemptStatus(payment.id, gatewayPaymentId, paymentAttemptStatuses.EXPIRED_UNCAPTURED);
  //   await verifyWebhookProcessed(webhook.id, "ANOTHER_ATTEMPT_ALREADY_PAID");
  // });

  // it("handles expired order", async () => {
  //   const gatewayPaymentId = generateId("pay");

  //   const order = await createTestOrder({
  //     userId: customer.id,
  //     addressId: address.id,
  //   });

  //   // Manually update expireAt to be in the past
  //   await prisma.order.update({
  //     where: { id: order.id },
  //     data: { expireAt: new Date(Date.now() - 10000) },
  //   });

  //   const payment = await createTestPayment({
  //     ...plainPayment,
  //     orderId: order.id,
  //     customerId: customer.id
  //   });

  //   const reservation = await createInventoryReservation(order.id, "HELD");

  //   const webhook = await createTestWebhook({
  //     ...plainWebhookEvent,
  //     gatewayOrderId: payment.gatewayOrderId,
  //     gatewayPaymentId,
  //     orderId: order.id,
  //     payload: getWebhookPayload(order.id, gatewayPaymentId, payment.gatewayOrderId, customer.id)
  //   });

  //   await processRazorpayWebhook.fn({
  //     event: {
  //       name: "razorpay/webhook.received",
  //       data: {
  //         webhookEventId: webhook.id,
  //       },
  //     },
  //     logger: mockLogger,
  //   });
    
  //   await verifyPaymentStatus(order.id, PaymentStatus.Pending);
  //   await verifyWebhookProcessed(webhook.id,"RESERVATION_NOT_ELIGIBLE");
  //   await verifyPaymentAttemptStatus(payment.id, gatewayPaymentId, "EXPIRED_UNCAPTURED");
  // });

  // // ============================================================
  // // Category 4: Payment State Scenarios
  // // ============================================================

  // it("handles payment already paid by same attempt", async () => {
  //   const gatewayPaymentId = generateId("pay");

  //   const order = await createTestOrder({
  //     userId: customer.id,
  //     addressId: address.id,
  //   });

  //   const payment = await createTestPayment({
  //     ...plainPayment,
  //     orderId: order.id,
  //     customerId: customer.id,
  //     status: "Paid"
  //   });

  //   const reservation = await createInventoryReservation(order.id, "CONSUMED");

  //   // Create a captured attempt
  //   const initialAttempt = await createPaymentAttemptWithStatus(
  //     payment.id,
  //     gatewayPaymentId,
  //     paymentAttemptStatuses.CAPTURED,
  //     {
  //       capturedAt: new Date(),
  //     }
  //   );

  //   const webhook = await createTestWebhook({
  //     ...plainWebhookEvent,
  //     gatewayOrderId: payment.gatewayOrderId,
  //     gatewayPaymentId,
  //     orderId: order.id,
  //     payload: getWebhookPayload(order.id, gatewayPaymentId, payment.gatewayOrderId, customer.id)
  //   });

  //   await processRazorpayWebhook.fn({
  //     event: {
  //       name: "razorpay/webhook.received",
  //       data: {
  //         webhookEventId: webhook.id,
  //       },
  //     },
  //     logger: mockLogger,
  //   });

  //   const totalAttempts = await prisma.paymentAttempt.count({
  //     where: {
  //       paymentId: payment.id,
  //     },
  //   });
  //   expect(totalAttempts).toBe(1);

  //   await verifyWebhookProcessed(webhook.id, "ALREADY_CAPTURED");
  //   await verifyPaymentAttemptStatus(payment.id, initialAttempt.gatewayPaymentId, "CAPTURED");
  // });

  // it("handles payment already paid by different attempt", async () => {
  //   const gatewayPaymentId = generateId("pay");
  //   const existingPaymentId = generateId("pay");

  //   const order = await createTestOrder({
  //     userId: customer.id,
  //     addressId: address.id,
  //   });

  //   const payment = await createTestPayment({
  //     ...plainPayment,
  //     orderId: order.id,
  //     customerId: customer.id,
  //     status: "Paid"
  //   });

  //   const reservation = await createInventoryReservation(order.id, "CONSUMED");

  //   // Different attempt already captured
  //   await createPaymentAttemptWithStatus(
  //     payment.id,
  //     existingPaymentId,
  //     paymentAttemptStatuses.CAPTURED,
  //     {
  //       capturedAt: new Date(),
  //     }
  //   );

  //   const newPaymentId = generateId("pay");
  //   const webhook = await createTestWebhook({
  //     ...plainWebhookEvent,
  //     gatewayPaymentId: newPaymentId,
  //     gatewayOrderId: payment.gatewayOrderId,
  //     orderId: order.id,
  //     payload: getWebhookPayload(order.id, newPaymentId, payment.gatewayOrderId, customer.id)
  //   });

  //   await processRazorpayWebhook.fn({
  //     event: {
  //       name: "razorpay/webhook.received",
  //       data: {
  //         webhookEventId: webhook.id,
  //       },
  //     },
  //     logger: mockLogger,
  //   });

  //   await verifyWebhookProcessed(webhook.id, "ANOTHER_ATTEMPT_ALREADY_PAID");
  // });

  // it("handles payment refunded", async () => {
  //   const gatewayPaymentId = generateId("pay");

  //   const order = await createTestOrder({
  //     userId: customer.id,
  //     addressId: address.id,
  //   });

  //   const payment = await createTestPayment({
  //     ...plainPayment,
  //     orderId: order.id,
  //     customerId: customer.id,
  //     status: "Refunded"
  //   });

  //   const reservation = await createInventoryReservation(order.id, "RELEASED");

  //   const webhook = await createTestWebhook({
  //     ...plainWebhookEvent,
  //     gatewayOrderId: payment.gatewayOrderId,
  //     orderId: order.id,
  //     gatewayPaymentId: gatewayPaymentId,
  //     payload: getWebhookPayload(order.id, gatewayPaymentId, payment.gatewayOrderId, customer.id)
  //   });

  //   await processRazorpayWebhook.fn({
  //     event: {
  //       name: "razorpay/webhook.received",
  //       data: {
  //         webhookEventId: webhook.id,
  //       },
  //     },
  //     logger: mockLogger,
  //   });

  //   await verifyPaymentAttemptStatus(payment.id, webhook.gatewayPaymentId, paymentAttemptStatuses.REVIEW_REQUIRED );
  //   await verifyWebhookProcessed(webhook.id, "ORDER_NOT_ELIGIBLE");
  // });

  // it("handles competing capture attempt", async () => {
  //   const gatewayPaymentId = generateId("pay");
  //   const competingPaymentId = generateId("pay");

  //   const order = await createTestOrder({
  //     userId: customer.id,
  //     addressId: address.id,
  //   });

  //   const payment = await createTestPayment({
  //     ...plainPayment,
  //     orderId: order.id,
  //     customerId: customer.id
  //   });

  //   const reservation = await createInventoryReservation(order.id, "CLAIMED");

  //   // Create a competing CAPTURE_PENDING attempt
  //   await createPaymentAttemptWithStatus(
  //     payment.id,
  //     competingPaymentId,
  //     paymentAttemptStatuses.CAPTURE_PENDING,
  //     {
  //       captureRequestedAt: new Date(),
  //     }
  //   );

  //   razorpayMocks.paymentsFetch.mockResolvedValue(
  //     razorpayCaptureResponses.success(competingPaymentId, payment.gatewayOrderId, 33000)
  //   )

  //   razorpayMocks.paymentsCapture.mockResolvedValue(
  //     razorpayCaptureResponses.success(competingPaymentId, payment.gatewayOrderId, 33000)
  //   )

  //   const newPaymentId = generateId("pay");
  //   const webhook = await createTestWebhook({
  //     ...plainWebhookEvent,
  //     gatewayPaymentId: newPaymentId,
  //     gatewayOrderId: payment.gatewayOrderId,
  //     orderId: order.id,
  //     payload: getWebhookPayload(order.id, newPaymentId, payment.gatewayOrderId, customer.id)
  //   });

    
  //   await processRazorpayWebhook.fn({
  //     event: {
  //       name: "razorpay/webhook.received",
  //       data: {
  //         webhookEventId: webhook.id,
  //       },
  //     },
  //     logger: mockLogger,
  //   });

  //   await verifyPaymentAttemptStatus(payment.id, newPaymentId, paymentAttemptStatuses.EXPIRED_UNCAPTURED);
  //   await verifyPaymentAttemptStatus(payment.id, competingPaymentId, paymentAttemptStatuses.CAPTURED);
  //   await verifyWebhookProcessed(webhook.id);
  // });

  // // ============================================================
  // // Category 5: Razorpay API Scenarios
  // // ============================================================

  // it("handles razorpay API returns non-authorized state", async () => {
  //   const gatewayPaymentId = generateId("pay");

  //   const order = await createTestOrder({
  //     userId: customer.id,
  //     addressId: address.id,
  //   });

  //   const payment = await createTestPayment({
  //     ...plainPayment,
  //     orderId: order.id,
  //     customerId: customer.id
  //   });

  //   const reservation = await createInventoryReservation(order.id);

  //   const webhook = await createTestWebhook({
  //     ...plainWebhookEvent,
  //     gatewayOrderId: payment.gatewayOrderId,
  //     gatewayPaymentId: gatewayPaymentId,
  //     orderId: order.id,
  //     payload: getWebhookPayload(order.id, gatewayPaymentId, payment.gatewayOrderId, customer.id)
  //   });

  //   razorpayMocks.paymentsFetch.mockResolvedValue(
  //     razorpayPaymentResponses.created(gatewayPaymentId, payment.gatewayOrderId)
  //   );

  //   razorpayMocks.paymentsCapture.mockResolvedValue(
  //     razorpayPaymentResponses.created(gatewayPaymentId, payment.gatewayOrderId)
  //   );

  //   await processRazorpayWebhook.fn({
  //     event: {
  //       name: "razorpay/webhook.received",
  //       data: {
  //         webhookEventId: webhook.id,
  //       },
  //     },
  //     logger: mockLogger,
  //   });
    
  //   await verifyPaymentAttemptHasFields( gatewayPaymentId, {
  //     failureCode: "CAPTURE_OUTCOME_UNRESOLVED",
  //     status: paymentAttemptStatuses.REVIEW_REQUIRED
  //   });
  //   await verifyWebhookReviewRequired(webhook.id, "CAPTURE_OUTCOME_UNRESOLVED");
  // });

  // it("handles capture API 4xx error (non-429)", async () => {
  //   const gatewayPaymentId = generateId("pay");

  //   const order = await createTestOrder({
  //     userId: customer.id,
  //     addressId: address.id,
  //   });

  //   const payment = await createTestPayment({
  //     ...plainPayment,
  //     orderId: order.id,
  //     customerId: customer.id
  //   });

  //   const reservation = await createInventoryReservation(order.id);

  //   const webhook = await createTestWebhook({
  //     ...plainWebhookEvent,
  //     gatewayOrderId: payment.gatewayOrderId,
  //     orderId: order.id,
  //     gatewayPaymentId: gatewayPaymentId,
  //     payload: getWebhookPayload(order.id, gatewayPaymentId, payment.gatewayOrderId, customer.id)
  //   });

  //   razorpayMocks.paymentsFetch.mockResolvedValue(
  //     razorpayPaymentResponses.authorized(gatewayPaymentId, payment.gatewayOrderId)
  //   );
  //   razorpayMocks.paymentsCapture.mockRejectedValue({
  //     statusCode: 400,
  //     message: "Bad Request",
  //   });

  //   await processRazorpayWebhook.fn({
  //     event: {
  //       name: "razorpay/webhook.received",
  //       data: {
  //         webhookEventId: webhook.id,
  //       },
  //     },
  //     logger: mockLogger,
  //   });

  //   await verifyWebhookReviewRequired(webhook.id, "RAZORPAY_CAPTURE_REJECTED");
  // });

  // it("handles capture API 429 rate limit", async () => {
  //   const gatewayPaymentId = generateId("pay");

  //   const order = await createTestOrder({
  //     userId: customer.id,
  //     addressId: address.id,
  //   });

  //   const payment = await createTestPayment({
  //     ...plainPayment,
  //     orderId: order.id,
  //     customerId: customer.id
  //   });

  //   const reservation = await createInventoryReservation(order.id);

  //   const webhook = await createTestWebhook({
  //     ...plainWebhookEvent,
  //     gatewayOrderId: payment.gatewayOrderId,
  //     orderId: order.id,
  //     payload: getWebhookPayload(order.id, gatewayPaymentId, payment.gatewayOrderId, customer.id)
  //   });

  //   razorpayMocks.paymentsFetch.mockResolvedValue(
  //     razorpayPaymentResponses.authorized(gatewayPaymentId, payment.gatewayOrderId)
  //   );
  //   razorpayMocks.paymentsCapture.mockRejectedValue({
  //     statusCode: 429,
  //     message: "Too Many Requests",
  //   });

  //   // Inngest retries automatically for 429
  //   await processRazorpayWebhook.fn({
  //     event: {
  //       name: "razorpay/webhook.received",
  //       data: {
  //         webhookEventId: webhook.id,
  //       },
  //     },
  //     logger: mockLogger,
  //   });

  //   // Function should retry (we can't easily test retries in a single test)
  //   // So we just verify it throws an error (since we don't mock retries)
  //   expect(mockLogger.error).toHaveBeenCalled();
  // });



  // reverify this capture
  // 👇 👇 👇


  // it("handles capture succeeds but verification fails", async () => {
  //   const gatewayPaymentId = generateId("pay");

  //   const order = await createTestOrder({
  //     userId: customer.id,
  //     addressId: address.id,
  //   });

  //   const payment = await createTestPayment({
  //     ...plainPayment,
  //     orderId: order.id,
  //     customerId: customer.id
  //   });

  //   const reservation = await createInventoryReservation(order.id);

  //   const webhook = await createTestWebhook({
  //     ...plainWebhookEvent,
  //     gatewayOrderId: payment.gatewayOrderId,
  //     orderId: order.id,
  //     gatewayPaymentId: gatewayPaymentId,
  //     payload: getWebhookPayload(order.id, gatewayPaymentId, payment.gatewayOrderId, customer.id)
  //   });

  //   // Capture succeeds but GET shows not captured
  //   configureSequentialMocks(razorpayMocks.paymentsFetch, [
  //     razorpayPaymentResponses.authorized(gatewayPaymentId, payment.gatewayOrderId),
  //     razorpayPaymentResponses.authorized(gatewayPaymentId, payment.gatewayOrderId), // Still authorized after capture
  //     razorpayPaymentResponses.authorized(gatewayPaymentId, payment.gatewayOrderId), // Still authorized
  //   ]);
  //   razorpayMocks.paymentsCapture.mockResolvedValue(
  //     razorpayCaptureResponses.success(gatewayPaymentId, payment.gatewayOrderId)
  //   );

  //   await processRazorpayWebhook.fn({
  //     event: {
  //       name: "razorpay/webhook.received",
  //       data: {
  //         webhookEventId: webhook.id,
  //       },
  //     },
  //     logger: mockLogger,
  //   });

  //   await verifyWebhookReviewRequired(webhook.id, "CAPTURE_NOT_CONFIRMED");
  // });

  // // ============================================================
  // // Category 6: Order Status Scenarios
  // // ============================================================

  // it("handles cancelled order", async () => {
  //   const gatewayPaymentId = generateId("pay");

  //   const order = await createTestOrder({
  //     userId: customer.id,
  //     addressId: address.id,
  //     status: "Cancelled"
  //   });

  //   const payment = await createTestPayment({
  //     ...plainPayment,
  //     orderId: order.id,
  //     customerId: customer.id
  //   });

  //   const reservation = await createInventoryReservation(order.id);

  //   const webhook = await createTestWebhook({
  //     ...plainWebhookEvent,
  //     gatewayOrderId: payment.gatewayOrderId,
  //     orderId: order.id,
  //     gatewayPaymentId,
  //     payload: getWebhookPayload(order.id, gatewayPaymentId, payment.gatewayOrderId, customer.id)
  //   });

  //   await processRazorpayWebhook.fn({
  //     event: {
  //       name: "razorpay/webhook.received",
  //       data: {
  //         webhookEventId: webhook.id,
  //       },
  //     },
  //     logger: mockLogger,
  //   });

  //   await verifyPaymentStatus(order.id, "Pending")
  //   await verifyOrderStatus(order.id, "Cancelled");
  //   await verifyWebhookProcessed(webhook.id, "ORDER_NOT_ELIGIBLE");
  // });

  // it("handles already confirmed order", async () => {
  //   const gatewayPaymentId = generateId("pay");

  //   const order = await createTestOrder({
  //     userId: customer.id,
  //     addressId: address.id,
  //     status: "Confirmed"
  //   });

  //   const payment = await createTestPayment({
  //     ...plainPayment,
  //     orderId: order.id,
  //     customerId: customer.id
  //   });

  //   const reservation = await createInventoryReservation(order.id, "CONSUMED");

  //   const webhook = await createTestWebhook({
  //     ...plainWebhookEvent,
  //     gatewayOrderId: payment.gatewayOrderId,
  //     orderId: order.id,
  //     gatewayPaymentId: gatewayPaymentId,
  //     payload: getWebhookPayload(order.id, gatewayPaymentId, payment.gatewayOrderId, customer.id)
  //   });

  //   razorpayMocks.paymentsFetch.mockResolvedValue(
  //     razorpayPaymentResponses.captured(gatewayPaymentId, payment.gatewayOrderId)
  //   );

  //   await processRazorpayWebhook.fn({
  //     event: {
  //       name: "razorpay/webhook.received",
  //       data: {
  //         webhookEventId: webhook.id,
  //       },
  //     },
  //     logger: mockLogger,
  //   });

  //   // Order status should remain Confirmed (not regress)
  //   await verifyOrderStatus(order.id, "Confirmed");
  //   await verifyWebhookProcessed(webhook.id, "RESERVATION_NOT_ELIGIBLE");
  // });

  // it("handles packed order", async () => {
  //   const gatewayPaymentId = generateId("pay");

  //   const order = await createTestOrder({
  //     userId: customer.id,
  //     addressId: address.id,
  //     status: "Packed"
  //   });

  //   const payment = await createTestPayment({
  //     ...plainPayment,
  //     orderId: order.id,
  //     customerId: customer.id
  //   });

  //   const reservation = await createInventoryReservation(order.id, "CONSUMED");

  //   const webhook = await createTestWebhook({
  //     ...plainWebhookEvent,
  //     gatewayOrderId: payment.gatewayOrderId,
  //     orderId: order.id,
  //     gatewayPaymentId,
  //     payload: getWebhookPayload(order.id, gatewayPaymentId, payment.gatewayOrderId, customer.id)
  //   });

  //   razorpayMocks.paymentsFetch.mockResolvedValue(
  //     razorpayPaymentResponses.captured(gatewayPaymentId, payment.gatewayOrderId)
  //   );

  //   await processRazorpayWebhook.fn({
  //     event: {
  //       name: "razorpay/webhook.received",
  //       data: {
  //         webhookEventId: webhook.id,
  //       },
  //     },
  //     logger: mockLogger,
  //   });

  //   // Order status should remain Packed
  //   await verifyOrderStatus(order.id, "Packed");
  //   await verifyWebhookProcessed(webhook.id, "RESERVATION_NOT_ELIGIBLE");
  // });

  // // ============================================================
  // // Category 7: Duplicate & Retry Scenarios
  // // ============================================================

  // it("handles duplicate webhook event (same eventId)", async () => {
  //   const gatewayPaymentId = generateId("pay");
  //   const gatewayEventId = generateId("evt");

  //   const order = await createTestOrder({
  //     userId: customer.id,
  //     addressId: address.id,
  //   });

  //   const payment = await createTestPayment({
  //     ...plainPayment,
  //     orderId: order.id,
  //     customerId: customer.id
  //   });

  //   const reservation = await createInventoryReservation(order.id);

  //   const webhook = await createTestWebhook({
  //     ...plainWebhookEvent,
  //     gatewayEventId: gatewayEventId,
  //     gatewayOrderId: payment.gatewayOrderId,
  //     gatewayPaymentId,
  //     orderId: order.id,
  //     payload: getWebhookPayload(order.id, gatewayPaymentId, payment.gatewayOrderId, customer.id)
  //   });

  //   // Try to create duplicate webhook with same gatewayEventId
  //   try {
  //     await createTestWebhook({
  //       ...plainWebhookEvent,
  //       gatewayEventId: gatewayEventId,
  //       gatewayOrderId: payment.gatewayOrderId,
  //       orderId: order.id,
  //       gatewayPaymentId,
  //       payload: getWebhookPayload(order.id, gatewayPaymentId, payment.gatewayOrderId, customer.id)
  //     });
  //   } catch (error) {
  //     // Expected to fail due to unique constraint
  //     expect(error.code).toBe("P2002");
  //   }
  // });

  // it("handles webhook event already processed", async () => {
  //   const gatewayPaymentId = generateId("pay");

  //   const order = await createTestOrder({
  //     userId: customer.id,
  //     addressId: address.id,
  //   });

  //   const payment = await createTestPayment({
  //     ...plainPayment,
  //     orderId: order.id,
  //     customerId: customer.id
  //   });

  //   const reservation = await createInventoryReservation(order.id);

  //   const webhook = await createTestWebhook({
  //     ...plainWebhookEvent,
  //     gatewayOrderId: payment.gatewayOrderId,
  //     orderId: order.id,
  //     status: "PROCESSED",
  //     processedAt: new Date(),
  //     gatewayPaymentId,
  //     payload: getWebhookPayload(order.id, gatewayPaymentId, payment.gatewayOrderId, customer.id)
  //   });

  //   await processRazorpayWebhook.fn({
  //     event: {
  //       name: "razorpay/webhook.received",
  //       data: {
  //         webhookEventId: webhook.id,
  //       },
  //     },
  //     logger: mockLogger,
  //   });

  //   // Should return early without reprocessing
  //   await verifyWebhookProcessed(webhook.id);
  // });

  // it("handles webhook event already in review required", async () => {
  //   const gatewayPaymentId = generateId("pay");

  //   const order = await createTestOrder({
  //     userId: customer.id,
  //     addressId: address.id,
  //   });

  //   const payment = await createTestPayment({
  //     ...plainPayment,
  //     orderId: order.id,
  //     customerId: customer.id
  //   });

  //   const reservation = await createInventoryReservation(order.id);

  //   const webhook = await createTestWebhook({
  //     ...plainWebhookEvent,
  //     gatewayOrderId: payment.gatewayOrderId,
  //     orderId: order.id,
  //     gatewayPaymentId,
  //     status: "REVIEW_REQUIRED",
  //     lastError: "PREVIOUS_ERROR",
  //     payload: getWebhookPayload(order.id, gatewayPaymentId, payment.gatewayOrderId, customer.id)
  //   });

  //   await processRazorpayWebhook.fn({
  //     event: {
  //       name: "razorpay/webhook.received",
  //       data: {
  //         webhookEventId: webhook.id,
  //       },
  //     },
  //     logger: mockLogger,
  //   });

  //   // Should return early without reprocessing
  //   const updatedWebhook = await prisma.webhookEvent.findUnique({
  //     where: { id: webhook.id },
  //   });
  //   expect(updatedWebhook.status).toBe("REVIEW_REQUIRED");
  //   expect(updatedWebhook.lastError).toBe("PREVIOUS_ERROR");
  // });

  // // ============================================================
  // // Category 8: Edge Cases
  // // ============================================================

  // it("throws error when webhookEventId is missing", async () => {
  //   await expect(
  //     processRazorpayWebhook.fn({
  //       event: {
  //         name: "razorpay/webhook.received",
  //         data: {}, // Missing webhookEventId
  //       },
  //       logger: mockLogger,
  //     })
  //   ).rejects.toThrow("WEBHOOK_EVENT_ID_MISSING");
  // });

  // it("handles webhook event already ignored", async () => {
  //   const gatewayPaymentId = generateId("pay");

  //   const order = await createTestOrder({
  //     userId: customer.id,
  //     addressId: address.id,
  //   });

  //   const payment = await createTestPayment({
  //     ...plainPayment,
  //     orderId: order.id,
  //     customerId: customer.id
  //   });

  //   const reservation = await createInventoryReservation(order.id);

  //   const webhook = await createTestWebhook({
  //     ...plainWebhookEvent,
  //     gatewayOrderId: payment.gatewayOrderId,
  //     orderId: order.id,
  //     status: "IGNORED",
  //     payload: getWebhookPayload(order.id, gatewayPaymentId, payment.gatewayOrderId, customer.id)
  //   });

  //   await processRazorpayWebhook.fn({
  //     event: {
  //       name: "razorpay/webhook.received",
  //       data: {
  //         webhookEventId: webhook.id,
  //       },
  //     },
  //     logger: mockLogger,
  //   });

  //   // Should return early without reprocessing
  //   const updatedWebhook = await prisma.webhookEvent.findUnique({
  //     where: { id: webhook.id },
  //   });
  //   expect(updatedWebhook.status).toBe("IGNORED");
  // });

  it("handles payment attempt missing gateway payment ID", async () => {
    const gatewayPaymentId = generateId("pay");

    const order = await createTestOrder({
      userId: customer.id,
      addressId: address.id,
    });

    const payment = await createTestPayment({
      ...plainPayment,
      orderId: order.id,
      customerId: customer.id
    });

    const reservation = await createInventoryReservation(order.id);

    const webhook = await createTestWebhook({
      ...plainWebhookEvent,
      gatewayPaymentId: null,
      gatewayOrderId: payment.gatewayOrderId,
      orderId: order.id,
      payload: getWebhookPayload(order.id, gatewayPaymentId, payment.gatewayOrderId, customer.id)
    });

    await processRazorpayWebhook.fn({
      event: {
        name: "razorpay/webhook.received",
        data: {
          webhookEventId: webhook.id,
        },
      },
      logger: mockLogger,
    });

    await verifyWebhookFailed(webhook.id, "WEBHOOK_PAYMENT_IDENTITY_MISMATCH");
  });

  it("handles zero amount payment", async () => {
    const gatewayPaymentId = generateId("pay");

    const order = await createTestOrder({
      userId: customer.id,
      addressId: address.id,
    });

    const payment = await createTestPayment({
      ...plainPayment,
      orderId: order.id,
      customerId: customer.id,
      amount: 0
    });

    const reservation = await createInventoryReservation(order.id);

    const webhook = await createTestWebhook({
      ...plainWebhookEvent,
      gatewayOrderId: payment.gatewayOrderId,
      orderId: order.id,
      payload: getWebhookPayload(order.id, gatewayPaymentId, payment.gatewayOrderId, customer.id)
    });

    await processRazorpayWebhook.fn({
      event: {
        name: "razorpay/webhook.received",
        data: {
          webhookEventId: webhook.id,
        },
      },
      logger: mockLogger,
    });

    // Should handle gracefully - amount mismatch
    await verifyWebhookFailed(webhook.id, "WEBHOOK_PAYMENT_IDENTITY_MISMATCH");
  });

});
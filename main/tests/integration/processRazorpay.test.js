// test/processRazorpayWebhook.test.ts
import { describe, it, expect, beforeAll } from 'vitest';
// import { processRazorpayWebhook } from '@/app/lib/inngest/functions/processRazorpayWebhook';
import { cleanupDatabase } from '../utils/cleanUpDB';
import { createTestAddress, createTestOrder, createTestPayment, createTestUser, createTestWebhook } from '../utils/createData';
import { plainPayment } from '../fixtures/mockPaymentData';
import { plainWebhookEvent } from '../fixtures/mockWebhookData';



describe('processRazorpayWebhook', () => {
  let customer = null;
  let address = null;

  const gatewayOrderId = "order_DaZlswtdcn9UXV"; 

  beforeAll(async () => {
    // await cleanupDatabase();evt_Kq3Lm8Zp2RtV1x
    customer = await createTestUser();
    address = await createTestAddress(customer.id);
  });

  // it('successfully processes authorized payment', async () => {
  //   // 1. Setup DB state
  //   const order = await createTestOrder(prisma, {
  //     status: 'Pending',
  //     paymentStatus: 'Pending',
  //     reservationStatus: 'HELD',
  //   });

  //   const webhookEvent = await prisma.webhookEvent.create({
  //     data: {
  //       eventType: 'payment.authorized',
  //       gatewayPaymentId: 'pay_test123',
  //       gatewayOrderId: 'order_test123',
  //       orderId: order.id,
  //       payload: { /* test payload */ },
  //       status: 'PENDING',
  //       dedupeKey: 'test-unique-1',
  //     },
  //   });

  //   // 2. Mock Razorpay API
  //   mockRazorpayPayment('pay_test123', 'authorized');
  //   mockRazorpayCapture('pay_test123');

  //   // 3. Run handler
  //   const mockStep = createMockStep();
  //   const mockLogger = createMockLogger();

  //   const result = await processRazorpayWebhook.handler({
  //     event: { data: { webhookEventId: webhookEvent.id } },
  //     step: mockStep,
  //     logger: mockLogger,
  //   });

  //   // 4. Verify DB changes
  //   const updatedOrder = await prisma.order.findUnique({
  //     where: { id: order.id },
  //     include: { payment: true, reservation: true },
  //   });

  //   expect(updatedOrder.status).toBe('Confirmed');
  //   expect(updatedOrder.payment.status).toBe('Paid');
  //   expect(updatedOrder.reservation.status).toBe('CONSUMED');

  //   const updatedWebhook = await prisma.webhookEvent.findUnique({
  //     where: { id: webhookEvent.id },
  //   });

  //   expect(updatedWebhook.status).toBe('PROCESSED');
  //   expect(updatedWebhook.lastError).toBeNull();
  // });

  
  it("check the happy path scenerio", async() => {
    const order = await createTestOrder({
      userId: customer.id,
      addressId: address.id,
    });

    const webhook = await createTestPayment(plainPayment);
    const payment = await createTestWebhook(plainWebhookEvent);

  });


  it('handles duplicate webhook processing', async () => {
      console.log('Testing duplicate webhook processing...');
  });

});
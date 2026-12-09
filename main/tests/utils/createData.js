import { prisma } from "../../src/app/lib/prisma.js"

let testCounter = 0;

export async function createTestUser() {
    return await prisma.customer.create({
        data: {
          name: "test user",
          email : "test@test.com",
        },
    });
}

export async function createTestAddress(userId) {
    return await prisma.address.create({
        data: {
            customerId: userId,
            address: "test address",
            city: "test city",
            state: "test state",
            pincode: "123456",
            area: "test area",            
        },
    });
}

export async function createTestOrder({userId, status , addressId}) {
    const statusObj = status ? {status} : {};
    return await prisma.order.create({
        data: {
            customerId: userId,
            ...statusObj,
            total : 250,
            subtotal : 300,
            addressId: addressId,
            shipping: 80
        },
    });
}

export async function createTestPayment(payload) {
    // Auto-generate unique gatewayOrderId if not provided
    const generateId = (prefix) => `${prefix}_${Date.now()}_${Math.random().toString(36).substring(7)}_${testCounter++}`;

    const data = {
        ...payload,
        gatewayOrderId: payload.gatewayOrderId || generateId("order"),
    };

    return await prisma.payment.create({
        data,
    });
}

export async function createTestWebhook(payload) {
    // Auto-generate unique IDs if not provided
    const generateId = (prefix) => `${prefix}_${Date.now()}_${Math.random().toString(36).substring(7)}_${testCounter++}`;

    const data = {
        ...payload,
        gatewayEventId: payload.gatewayEventId || generateId("evt"),
        dedupeKey: payload.dedupeKey || generateId("dedupe"),
    };

    return await prisma.webhookEvent.create({
        data,
    });
};

export async function createInventoryReservation(orderId, status = "HELD") {
    return await prisma.inventoryReservation.create({
        data: {
            orderId : orderId,
            status
        }
    })
}

export async function createPaymentAttempt(payload) {
    return await prisma.paymentAttempt.create({
        data: payload,
    });
}

export async function createPaymentAttemptWithStatus(
    paymentId,
    gatewayPaymentId,
    status,
    additionalFields = {}
) {
    return await prisma.paymentAttempt.create({
        data: {
            paymentId,
            gatewayPaymentId,
            amount: 330,
            currency: "INR",
            status,
            ...additionalFields,
        },
    });
}

import { prisma } from "../../src/app/lib/prisma.js";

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
            country: "test country",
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
            subTotal: 300,
            addressId: addressId,
            shipping: 80
        },
    });
}

export async function createTestPayment(payload) {
    return await prisma.payment.create({
        data: payload,
    });
}

export async function createTestWebhook(payload) {
    return await prisma.webhookEvent.create({
        data: payload,
    });
}



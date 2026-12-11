import { prisma } from "../../src/app/lib/prisma.js";


export async function cleanupDatabase(cleanAll = false) {
  // Delete in correct order to respect foreign keys
  await prisma.webhookEvent.deleteMany();
  await prisma.paymentAttempt.deleteMany();
  await prisma.inventoryReservation.deleteMany();
  await prisma.payment.deleteMany();
  await prisma.orderItem.deleteMany();
  await prisma.order.deleteMany();

  if(cleanAll){
    await prisma.address.deleteMany();
    await prisma.customer.deleteMany();
  }

}
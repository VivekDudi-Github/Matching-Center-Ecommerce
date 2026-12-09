import { prisma } from "../../src/app/lib/prisma.js";

export const happyPathScenerioData = async(orderId) => {
  const order = await prisma.order.findUnique({
      where: {id : orderId},
      select: {
        status: true,
        total: true,
        shipping: true,
        payment: {
          select: {
            amount: true,
            status: true,
            attempts: {
              select:{
                amount: true,
                status: true
              }
            }
          }
        },
        reservation: {
          select: {
            status :true
          }
        }, 
        webhookEvents: {
          select: {
            status: true,
          }
        }
      }
    });
    
    if(order.webhookEvents.length !== 1) {
      throw new Error('Webhook length wrong');
    }
    if(order.payment.attempts.length !== 1) {
      throw new Error('Payment attempts length wrong');
    }

    return {
      paymentAmount: order.payment.amount,
      orderAmount: Number(order.total)+Number(order.shipping),
      atttemptAmount: order.payment.attempts[0].amount,


      reservationStatus: order.reservation.status,
      paymentStatus: order.payment.status,
      orderStatus: order.status,
      attemptStatus: order.payment.attempts[0].status,
      webhookStatus: order.webhookEvents[0].status
    }

}
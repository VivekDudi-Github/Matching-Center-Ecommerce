import { after, NextResponse } from "next/server";
import crypto from "crypto";
import Razorpay from "razorpay"
import { publishCustomerNotification } from "@/app/lib/services/Ably/publishNotif";
import { sendPaySuccessMail } from "@/app/helpers/mail/SendMail";

export async function POST(request) {
  try {
    // we check the signature
    // we put data in after callback
    // we send 200 response back 
    
    // after callback runs

    const rawBody = await request.text();
    let signature = request.headers.get("x-razorpay-signature");

    if (!signature) {
      return NextResponse.json({ error: "Missing signature" }, { status: 400 });
    }

    const expectedSignature = crypto
      .createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET)
      .update(rawBody, "utf8")
      .digest(); 

    signature = Buffer.from(signature, "hex");   

    if(expectedSignature?.length !== signature?.length){
      return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
    }
    // time-safe check
    const signCheck = crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSignature));

    
    if (!signCheck) {
      return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
    }

    const eventData = JSON.parse(rawBody);
    const webhookEventId = request.headers.get('x-razorpay-event-id')
    

    after(async () => {
      await bgOps(eventData, webhookEventId);
    });
    return NextResponse.json({ received: true }, { status: 200 });

  } catch (error) {
    console.error("Webhook processing error:", error);
    return NextResponse.json({ error: "Webhook Handler Failed" }, { status: 500 });
  }
}


async function bgOps(eventData, eventId) {
  try {
    const event = eventData?.event;
    const entity = eventData?.payload?.payment?.entity;

    if(!event || !entity || !entity?.id) return;

    console.log("::event:", event)
    console.log("::event data", eventData, eventData?.payload?.payment?.entity);

    const instance = new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID , key_secret: process.env.RAZORPAY_KEY_SECRET });


    const order = await prisma.order.findUnique({
      where : {
        id: entity?.notes?.storeOrderId,
        payment: {
          gatewayOrderId: entity?.order_id,
        }
      },
      include: {
        payment: true,
        orderItems: true,
        customer: true
      }
    });
    if(!order){
      return;
    }

    const payment = order?.payment;
    // ignore if paid 
    if(payment?.status === "Paid") return;
    
    // 4. Handle events based on type
    switch (event) {
      case "payment.authorized":
        if(payment?.gatewayOrderId !== entity?.order_id) break;
        const ablyNotifCode = [];

        await prisma.$transaction( async(tx) => {
          if(Date.parse(order?.expireAt) < new Date()) {

            // updates the db for failure of payment on delay
            await tx.order.update({
              where: {
                id : entity?.notes?.storeOrderId,
                payment: {
                  gatewayOrderId: entity?.order_id,
                }
              },
              data: {
                payment: {
                  update: {
                    status: "Failed",
                  }
                }
              }
            })

            // pushes the message for the client
            ablyNotifCode.push("ORDER_EXPIRED");            
            return;
          };  

          if(!payment || !payment.amount || payment?.status === "Processing" ){
            // prevents the double payment by customer 
            // this happens when accidently user paid twice in succession or due to delay

            if(payment?.gatewayEventId !== eventId){
              
              ablyNotifCode.push("PAYMENT_REVIEW_REQUIRED");              
            } 
            return;
          }
        
          console.log("capturing the payment");
    
          // payment in db is never stored in paisa ( it's always in decimals )

          await tx.order.update({
            where: {
              id : entity?.notes?.storeOrderId,
              payment: {
                gatewayOrderId: entity?.order_id,
              }
            },
            data: {
              isLocked: true,
              reverseAt: null,
              payment: {
                update: {
                  gatewayEventId: eventId,
                  gatewayPaymentId: entity.id,
                  status: "Processing",
                }
              }
            }
          })

          await instance.payments.capture(entity.id, Number(payment.amount * 100) , "INR") ;  


          // after initating the payment capture  
          // locking the payment and update the db 
          // prevents the accidently re-adding the stocks to db if capturing gets delayed
          console.log("updating order");
          
        })
        
        if(ablyNotifCode.length){
          try {
            const ablyNotifPromises = ablyNotifCode.map( (code) => 
              publishCustomerNotification({
                customerId: order.customerId,
                code: code,
                storeOrderId: order.id
              })
            )
            await Promise.all(ablyNotifPromises);
          } catch (error) {
            console.log("error in ably notification push on authorized payment event:", error);
          }
        }

        break;

      case "payment.failed":
        if(payment.status === "Processing") break;
        
        await prisma.order.update({
          where: {
            id: order.id ,
          },
          data: {
            isLocked: false,
            payment: {
              update: {
                status: "Failed",
              }
            }
          }
        });

        break;

      case "payment.captured":
        // removed the reversal time, and change the status

        await prisma.order.update({
          where: {
            id: order.id ,
          },
          data: {
            reverseAt: null,
            isLocked: true,
            payment: {
              update: {
                status: "Paid",
              }
            }
          }
        });
        // await sendPaySuccessMail(order, order.customerId , entity.id);
            
        await publishCustomerNotification({
          customerId: order.customerId,
          code: "PAYMENT_SUCCESSFUL",
          storeOrderId: order.id
        })
        
        break;

      default:
        console.log(`Unhandled webhook event: ${event}`);
    }
  } catch (error) {
    const customerId = eventData?.payload?.payment?.entity?.notes?.customerId ;
    const storeId = eventData?.payload?.payment?.entity?.notes?.storeOrderId;

    if(customerId && storeId){
      await publishCustomerNotification({
          customerId: customerId,
          code: "INTERNAL_SERVER_ERROR",
          storeOrderId: storeId
      })  
    }
    let errorEntity = eventData?.payload?.payment?.entity ;
    if(eventData?.event === "payment.authorized" && errorEntity?.notes?.storeOrderId){
      await prisma.$transaction(async(tx) => {
        await tx.order.update({
          where: {
            id: errorEntity?.notes?.storeOrderId,
          },
          data: {
            isLocked: false,
            payment: {
              update: {
                status: "Failed",
              }
            }
          }
        });
      })
    }

    console.error("Webhook callback error:", error);
  }
}
"use client";
import { getTimeClient } from '@/app/helpers/getTimeClient';
import { useMutation } from '@tanstack/react-query';
import { api } from '@/app/lib/axios';
import { useSession } from 'next-auth/react';
import Script from 'next/script';
import Razorpay from 'razorpay';
import React, { useRef } from 'react'
import { toast } from 'react-toastify';
import { LoaderCircleIcon } from 'lucide-react';

function RazorPayCheckout({order}) {
  const {data : session, status} = useSession();
  const rzp1Ref =  useRef(null);

  const { mutate: getRazorpayOrder, isLoading } = useMutation({
    mutationFn: async (orderId) => {
      const res = await api.get(`/razorpay/order?orderId=${orderId}`);
      console.log("check custom Notification");
      return res.data;
    },
    onSuccess: async (razorpayOrderId) => {
      console.log("razorpay-orderId" , razorpayOrderId);

      const time  = await getTimeClient();
      const localTime = Date.now();
      const timeDifference = Math.abs(time - localTime);

      console.log("amount to be authorized :", (order.total*100) + (order.shipping * 100))

      if (timeDifference > 5000) {
        toast.error("Your device time is not in sync with our server. Please correct your device time and try again.", {
          autoClose: false,
        });
        return;
      }
      if(!razorpayOrderId) {
        toast.error("Something went wrong while getting orderId for you, please try again");
        return;
      }

       const options = {
        "key": process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID,
        "amount": ((order.total*100) + (order.shipping * 100)),
        "currency": "INR",
        "name": "Matching Center",
        "description": "Gold Plan - Monthly Subscription",
        "image": "https://res.cloudinary.com/dorqb792j/image/upload/h_256,w_256/mc-logo.png",
        "order_id": razorpayOrderId,

        "prefill": {
          "name": session.user.name,
          "email": session.user.email,
          "contact": session.user.number
        },
        "timeout": -Math.floor((Date.parse(order.expireAt) - time)/ 1000),

        "notes": {
          "storeOrderId" : `${order.id}`,
          "razorpayOrderId" : `${razorpayOrderId}`,
          "customerId": `${order.customerId}`
        },

        "theme": { "color": "#3399cc" },
        "modal": {
          "confirm_close": true,
          "escape": false,
          "backdropclose": false,
          "animation": true,
          "ondismiss": function() {
            document.body.style.overflow=''
          }
        },
        "retry": { "enabled": true, "max_count": 4 }
      };


      const rzp1 = new (window).Razorpay(options);
      rzp1Ref.current = rzp1;

      rzp1.on("payment.failed", function(response) {
        console.log("400 error")
        console.error("Payment failed:", {
          code: response.error.code,
          description: response.error.description,
          source: response.error.source,
          step: response.error.step,
          reason: response.error.reason,
          order_id: response.error.metadata.order_id,
          payment_id: response.error.metadata.payment_id,
          });

      });

      rzp1.open();
    },
    onError: (error) => {
      toast.error("Something went wrong, please try again.");
      console.log("razorPay error", error);
    }
  });

  async function triggerRZP1(){
    try {
      if(!session || status !== "authenticated") {
        toast.error("you are not logged in, please login");
        return;
      }
      getRazorpayOrder(order.id);
    } catch (error) {
      toast.error("Something went wrong, please try again.");
      console.log("razorPay error", error);
    }
  }

  
  return (
    <>
    <Script src="https://checkout.razorpay.com/v1/checkout.js" />
    <button type='button' onClick={() => triggerRZP1() } className="w-full h-full" >
      {isLoading ? <LoaderCircleIcon className='animate-spin' /> : "Pay"}
    </button>
    </>
  )
}

export default RazorPayCheckout
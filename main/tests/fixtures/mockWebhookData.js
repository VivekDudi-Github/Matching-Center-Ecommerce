
export const plainWebhookEvent = {
  eventType: "payment.authorized",
  gatewayEventId : "evt_Kq3Lm8Zp2RtV1x",
  dedupeKey: "evt_Kq3Lm8Zp2RtV1x"
}

export const getWebhookPayload = (orderId, gatewayPaymentId, gatewayOrderId, customerId) => {
  return {
    "event": "payment.authorized",
    "entity": "event",
    "payload": {
      "payment": {
        "entity": {
          "id": gatewayPaymentId,
          "fee": null,
          "tax": null,
          "vpa": null,
          "bank": null,
          "card": {
            "id": "card_U9bGgtwdfcHryg",
            "emi": false,
            "name": "",
            "type": "debit",
            "last4": "1007",
            "entity": "card",
            "issuer": "DCBL",
            "network": "Visa",
            "sub_type": "consumer",
            "token_iin": "410028000",
            "international": false
          },
          "email": "test@test.com",
          "notes": {
            "customerId": customerId,
            "storeOrderId": orderId,
            "razorpayOrderId": gatewayOrderId,
          },
          "amount": 33000,
          "entity": "payment",
          "method": "card",
          "reward": null,
          "status": "authorized",
          "wallet": null,
          "card_id": "card_U9bGgtwdfcHryg",
          "contact": "+919034567890",
          "captured": false,
          "currency": "INR",
          "order_id": gatewayOrderId,
          "created_at": Math.floor(Date.now() / 1000) - 60,
          "error_code": null,
          "error_step": null,
          "invoice_id": null,
          "description": "Gold Plan - Monthly Subscription",
          "error_reason": null,
          "error_source": null,
          "acquirer_data": {
            "auth_code": "204320"
          },
          "international": false,
          "refund_status": null,
          "amount_refunded": 0,
          "error_description": null
        }
      }
    },
    "contains": [
      "payment"
    ],
    "account_id": "acc_QPD431IbZTVOOP",
    "created_at": Math.floor(Date.now() / 1000)
  }
}

export const getCapturedWebhookPayload = (orderId, gatewayPaymentId, gatewayOrderId, customerId) => {
  const payload = getWebhookPayload(orderId, gatewayPaymentId, gatewayOrderId, customerId);
  payload.event = "payment.captured";
  payload.payload.payment.entity.status = "captured";
  payload.payload.payment.entity.captured = true;
  return payload;
}

export const getFailedWebhookPayload = (orderId, gatewayPaymentId, gatewayOrderId, customerId) => {
  const payload = getWebhookPayload(orderId, gatewayPaymentId, gatewayOrderId, customerId);
  payload.event = "payment.failed";
  payload.payload.payment.entity.status = "failed";
  payload.payload.payment.entity.error_code = "BAD_REQUEST_ERROR";
  payload.payload.payment.entity.error_description = "Payment failed";
  return payload;
}

export const getWebhookPayloadWithAmountMismatch = (orderId, gatewayPaymentId, gatewayOrderId, customerId, amount = 50000) => {
  const payload = getWebhookPayload(orderId, gatewayPaymentId, gatewayOrderId, customerId);
  payload.payload.payment.entity.amount = amount;
  return payload;
}

export const getWebhookPayloadWithCurrencyMismatch = (orderId, gatewayPaymentId, gatewayOrderId, customerId) => {
  const payload = getWebhookPayload(orderId, gatewayPaymentId, gatewayOrderId, customerId);
  payload.payload.payment.entity.currency = "USD";
  return payload;
}

export const getWebhookPayloadWithoutStoreOrderId = (orderId, gatewayPaymentId, gatewayOrderId, customerId) => {
  const payload = getWebhookPayload(orderId, gatewayPaymentId, gatewayOrderId, customerId);
  delete payload.payload.payment.entity.notes.storeOrderId;
  return payload;
}

export const getWebhookPayloadWithWrongPaymentId = (orderId, gatewayPaymentId, gatewayOrderId, customerId, wrongPaymentId) => {
  const payload = getWebhookPayload(orderId, gatewayPaymentId, gatewayOrderId, customerId);
  payload.payload.payment.entity.id = wrongPaymentId;
  return payload;
}

export const getWebhookPayloadWithWrongOrderId = (orderId, gatewayPaymentId, gatewayOrderId, customerId, wrongOrderId) => {
  const payload = getWebhookPayload(orderId, gatewayPaymentId, gatewayOrderId, customerId);
  payload.payload.payment.entity.order_id = wrongOrderId;
  return payload;
}
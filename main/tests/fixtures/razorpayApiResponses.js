// Mock Razorpay API responses for different payment states

export const razorpayPaymentResponses = {
  authorized: (paymentId, gatewayOrderId, amount = 33000) => ({
    id: paymentId,
    status: "authorized",
    amount: amount,
    currency: "INR",
    order_id: gatewayOrderId,
    captured: false,
    notes: {
      storeOrderId: "order-id-123",
    },
  }),

  captured: (paymentId, gatewayOrderId, amount = 33000) => ({
    id: paymentId,
    status: "captured",
    amount: amount,
    currency: "INR",
    order_id: gatewayOrderId,
    captured: true,
    notes: {
      storeOrderId: "order-id-123",
    },
  }),

  failed: (paymentId, gatewayOrderId, amount = 33000, errorCode = "BAD_REQUEST_ERROR") => ({
    id: paymentId,
    status: "failed",
    amount: amount,
    currency: "INR",
    order_id: gatewayOrderId,
    captured: false,
    error_code: errorCode,
    error_description: "Payment failed",
    error_reason: "payment_failed",
    notes: {
      storeOrderId: "order-id-123",
    },
  }),

  created: (paymentId, gatewayOrderId, amount = 33000) => ({
    id: paymentId,
    status: "created",
    amount: amount,
    currency: "INR",
    order_id: gatewayOrderId,
    captured: false,
    notes: {
      storeOrderId: "order-id-123",
    },
  }),

  refund: (paymentId, gatewayOrderId, amount = 33000) => ({
    id: paymentId,
    status: "refund",
    amount: amount,
    currency: "INR",
    order_id: gatewayOrderId,
    captured: false,
    notes: {
      storeOrderId: "order-id-123",
    },
  }),
};

export const razorpayCaptureResponses = {
  success: (paymentId, gatewayOrderId, amount = 33000) => ({
    id: paymentId,
    status: "captured",
    amount: amount,
    currency: "INR",
    order_id: gatewayOrderId,
    captured: true,
  }),

  clientError: (statusCode = 400, errorCode = "BAD_REQUEST_ERROR") => ({
    error: {
      code: errorCode,
      description: "Bad Request",
      reason: "Bad Request",
    },
  }),

  rateLimit: () => ({
    error: {
      code: "RATE_LIMIT_EXCEEDED",
      description: "Too Many Requests",
      reason: "rate_limit_exceeded",
    },
  }),
};

// Helper to configure sequential mock responses
export const configureSequentialMocks = (mockFn, responses) => {
  responses.forEach((response) => {
    mockFn.mockResolvedValueOnce(response);
  });
};

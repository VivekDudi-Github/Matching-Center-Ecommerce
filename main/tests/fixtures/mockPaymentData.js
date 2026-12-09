  // orderId     String        @unique

  // amount      Decimal       @db.Decimal(10, 2)
  // status      PaymentStatus @default(Pending)
  // method      Method

  // gatewayOrderId String?    @unique

  // customerId  String

export const plainPayment = {
  amount : 330,
  method : "UPI",
  gatewayOrderId : "order_DaZlswtdcn9UXV",
};

export const plainPaymentAttempt = {
  amount: 330,
  currency: "INR",
  status: "CREATED",
};

export const paymentAttemptStatuses = {
  CREATED: "CREATED",
  CAPTURE_PENDING: "CAPTURE_PENDING",
  CAPTURED: "CAPTURED",
  FAILED: "FAILED",
  EXPIRED_UNCAPTURED: "EXPIRED_UNCAPTURED",
  REVIEW_REQUIRED: "REVIEW_REQUIRED",
};

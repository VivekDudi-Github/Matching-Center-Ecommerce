  // orderId     String        @unique

  // amount      Decimal       @db.Decimal(10, 2)
  // status      PaymentStatus @default(Pending)
  // method      Method

  // gatewayOrderId String?    @unique

  // customerId  String

export const plainPayment = {
  amount : 330,
  status : "authorized",
  method : "UPI",
  gatewayOrderId : "order_DaZlswtdcn9UXV",
};

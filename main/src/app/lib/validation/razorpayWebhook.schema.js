import { z } from "zod";

const WebhookEnvelopeSchema = z
  .object({
    entity: z.literal("event"),
    event: z.string().min(1),
    account_id: z.string().optional(),
    created_at: z.number().int().nonnegative().optional(),
    payload: z.record(z.string(), z.unknown()),
  })
  .loose();


const PaymentEntitySchema = z
  .object({
    id: z.string().min(1),
    entity: z.literal("payment"),
    amount: z.number().int().positive().safe(),
    currency: z.string().length(3),
    status: z.string().min(1),
    order_id: z.string().min(1),
    created_at: z.number().int().nonnegative().optional(),
    notes: z.object({
      storeOrderId: z.string().min(1),
      razorpayOrderId: z.string().min(1),
      customerId: z.string().min(1),
    })
  })
  .loose();


export { WebhookEnvelopeSchema, PaymentEntitySchema };

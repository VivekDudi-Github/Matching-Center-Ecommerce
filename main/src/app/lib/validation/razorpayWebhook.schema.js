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
    notes: z.record(z.string(), z.unknown()).nullish(),
  })
  .loose();


export { WebhookEnvelopeSchema, PaymentEntitySchema };
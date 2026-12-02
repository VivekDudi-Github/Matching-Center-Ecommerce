import "server-only";
import { processRazorpayWebhook } from "./functions/processRazorpayWebhook";

export const inngestFunctions = [
  processRazorpayWebhook,
];

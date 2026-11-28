// Stripe calls this when a checkout is paid; the order is then sent to FinerWorks.
import { json } from "./_lib/http.js";
import { verifyWebhook } from "./_lib/stripe.js";
import { placeOrderForSession } from "./_lib/orders.js";

export async function POST(request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  const raw = await request.text();
  if (!secret || !verifyWebhook(raw, request.headers.get("stripe-signature"), secret)) {
    return json({ error: "Invalid signature" }, 400);
  }
  const event = JSON.parse(raw);
  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
    const { record, unpaid } = await placeOrderForSession(event.data.object.id);
    // Ask Stripe to retry later if the print lab did not accept the order.
    if (!unpaid && record && record.error) return json({ received: true, error: record.error }, 500);
  }
  return json({ received: true });
}

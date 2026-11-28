// Turn a paid Stripe Checkout session into a Prodigi print order (safe to call more than once).
import crypto from "node:crypto";
import { put, list } from "@vercel/blob";
import { stripe } from "./stripe.js";
import { prodigi } from "./prodigi.js";
import { readCatalog, findPrintable, readText } from "./catalog.js";
import { PRODUCTS, SIZES, priceFor } from "./shop.js";

// Each order record lives at a name only the server can work out (it includes a keyed hash),
// so it can be read without listing and the buyer's address is not at a guessable URL.
function recordPath(sessionId) {
  const key = process.env.ADMIN_SESSION_SECRET || process.env.BLOB_READ_WRITE_TOKEN || "orders";
  const h = crypto.createHmac("sha256", key).update(sessionId).digest("hex").slice(0, 20);
  return `orders/${sessionId}-${h}.json`;
}

export async function readRecord(sessionId) {
  const text = await readText(recordPath(sessionId), true);
  return text ? JSON.parse(text) : null;
}

async function saveRecord(rec) {
  rec.updatedAt = new Date().toISOString();
  await put(recordPath(rec.sessionId), JSON.stringify(rec), {
    access: "public",
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: "application/json",
    cacheControlMaxAge: 60,
  });
  return rec;
}

// Used only by the studio's Orders tab (listing counts as a Blob advanced operation).
export async function listRecords(limit = 100) {
  const { blobs } = await list({ prefix: "orders/", limit: 1000 });
  blobs.sort((a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt));
  const out = [];
  for (const b of blobs.slice(0, limit)) {
    const text = await readText(b.pathname, true);
    if (text) out.push(JSON.parse(text));
  }
  out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  return out;
}

export async function placeOrderForSession(sessionId) {
  if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId || "")) throw Object.assign(new Error("Unknown order"), { status: 400 });
  const session = await stripe("GET", `/checkout/sessions/${sessionId}`);
  const md = session.metadata || {};
  const existing = await readRecord(sessionId);
  if (existing && existing.prodigiOrderId) return { record: existing, session };
  if (session.payment_status !== "paid") return { record: existing, session, unpaid: true };

  const ship = (session.collected_information && session.collected_information.shipping_details) || session.shipping_details || {};
  const cust = session.customer_details || {};
  const addr = ship.address || cust.address || {};
  const product = PRODUCTS[md.product];
  const size = SIZES.find((s) => s.code === md.size);

  const rec = existing || {
    sessionId,
    createdAt: new Date().toISOString(),
    photoId: md.photoId,
    title: md.title,
    product: md.product,
    productLabel: product ? product.label : md.product,
    size: md.size,
    sizeLabel: size ? size.label : md.size,
    color: md.color || null,
    sku: md.sku,
    amountTotal: session.amount_total,
    currency: session.currency,
    livemode: !!session.livemode,
    customer: {
      name: ship.name || cust.name || "",
      email: cust.email || "",
      phone: cust.phone || "",
      address: {
        line1: addr.line1 || "",
        line2: addr.line2 || "",
        city: addr.city || "",
        state: addr.state || "",
        postalCode: addr.postal_code || "",
        country: addr.country || "",
      },
    },
  };

  try {
    const cat = await readCatalog();
    const photo = findPrintable(cat, md.photoId);
    if (!photo || !photo.printUrl) throw new Error("No print file for this photo yet");
    if (!product || !size || priceFor(md.product, md.size) == null) throw new Error("Unknown product or size");
    const c = rec.customer;
    const item = {
      merchantReference: md.photoId,
      sku: md.sku,
      quantity: 1,
      sizing: "fillPrintArea",
      assets: [{ printArea: "default", url: photo.printUrl }],
    };
    if (md.color) item.attributes = { color: md.color };
    const body = {
      merchantReference: sessionId,
      shippingMethod: "standard",
      recipient: {
        name: c.name || "Customer",
        email: c.email || undefined,
        phoneNumber: c.phone ? c.phone.slice(0, 20) : undefined,
        address: {
          line1: c.address.line1,
          line2: c.address.line2 || undefined,
          townOrCity: c.address.city,
          stateOrCounty: c.address.state || undefined,
          postalOrZipCode: c.address.postalCode,
          countryCode: c.address.country,
        },
      },
      items: [item],
      metadata: { stripeSession: sessionId, photo: String(md.title || "").slice(0, 400) },
      submit: true,
    };
    const res = await prodigi("POST", "/orders", body, { "Idempotency-Key": sessionId });
    const o = (res && res.data) || res || {};
    rec.prodigiOrderId = o.id || o.orderId || null;
    rec.prodigiStatus = o.status || "accepted";
    rec.prodigiMode = (process.env.PRODIGI_API_KEY || "").startsWith("live_") ? "live" : "sandbox";
    rec.error = null;
  } catch (e) {
    rec.error = String(e.message || e).slice(0, 600);
    rec.prodigiStatus = "needs attention";
  }
  await saveRecord(rec);
  return { record: rec, session };
}

export function publicSummary(rec, session) {
  const c = (rec && rec.customer) || {};
  const email = c.email ? c.email.replace(/^(.).*(@.*)$/, "$1•••$2") : "";
  return {
    paid: session ? session.payment_status === "paid" : true,
    title: rec ? rec.title : session && session.metadata && session.metadata.title,
    photoId: rec ? rec.photoId : session && session.metadata && session.metadata.photoId,
    product: rec ? rec.productLabel : null,
    size: rec ? rec.sizeLabel : null,
    color: rec ? rec.color : null,
    shipTo: c.address ? [c.address.city, c.address.state].filter(Boolean).join(", ") : "",
    email,
    status: rec ? (rec.prodigiOrderId ? "sent" : rec.error ? "pending" : "processing") : "processing",
    reference: rec ? rec.sessionId.slice(-10).toUpperCase() : "",
    testMode: session ? !session.livemode : false,
  };
}

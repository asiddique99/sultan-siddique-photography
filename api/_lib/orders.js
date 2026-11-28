// Turn a paid Stripe Checkout session into a FinerWorks print order (safe to call more than once).
import crypto from "node:crypto";
import { put, list } from "@vercel/blob";
import { stripe } from "./stripe.js";
import { finerworks } from "./finerworks.js";
import { readCatalog, findPrintable, readText } from "./catalog.js";
import { PRODUCTS, SIZES, priceFor, finerworksCode, labLive, decodeLines } from "./shop.js";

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
  if (existing && existing.labOrderId) return { record: existing, session };
  // The webhook and the thank-you page can arrive at the same moment: let only one of them send the order.
  if (existing && existing.labStatus === "sending" && Date.now() - Date.parse(existing.updatedAt || 0) < 120000) return { record: existing, session };
  if (session.payment_status !== "paid") return { record: existing, session, unpaid: true };

  const ship = (session.collected_information && session.collected_information.shipping_details) || session.shipping_details || {};
  const cust = session.customer_details || {};
  const addr = ship.address || cust.address || {};
  const cat = await readCatalog();
  const lines = decodeLines(md).map((l) => {
    const product = PRODUCTS[l.product], size = SIZES.find((s) => s.code === l.size);
    const photo = findPrintable(cat, l.photoId);
    const color = product && product.colors ? product.colors.find((c) => c.id === l.color) : null;
    return {
      ...l,
      title: photo ? photo.title : md.title || l.photoId,
      productLabel: product ? product.label : l.product,
      sizeLabel: size ? size.label : l.size,
      colorLabel: color ? color.label : null,
    };
  });
  const first = lines[0] || {};

  const rec = existing || {
    sessionId,
    createdAt: new Date().toISOString(),
    items: lines,
    // summary of the first print, for older screens
    photoId: first.photoId,
    title: lines.length > 1 ? `${first.title} + ${lines.length - 1} more` : first.title,
    productLabel: first.productLabel,
    sizeLabel: first.sizeLabel,
    color: first.color || null,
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
    if (!lines.length) throw new Error("This checkout has no prints in it");
    const orderItems = [];
    for (const l of lines) {
      const photo = findPrintable(cat, l.photoId);
      if (!photo || !photo.printUrl) throw new Error(`No print file for “${l.title}” yet`);
      if (!PRODUCTS[l.product] || priceFor(l.product, l.size) == null) throw new Error("Unknown product or size");
      const code = finerworksCode(l.product, l.size, l.color, (photo.w || 0) >= (photo.h || 0));
      if (!code) throw new Error("Unknown product, size or frame colour");
      l.code = code;
      orderItems.push({ photo, line: l, code });
    }
    const c = rec.customer;
    const parts = (c.name || "Customer").trim().split(/\s+/);
    const last = parts.length > 1 ? parts.pop() : "";
    rec.labPo = "SSP-" + sessionId.slice(-24);
    rec.items = lines;
    rec.labStatus = "sending";
    await saveRecord(rec);
    const body = {
      orders: [
        {
          order_po: rec.labPo,
          recipient: {
            first_name: parts.join(" ").slice(0, 50),
            last_name: last.slice(0, 50),
            address_1: c.address.line1,
            address_2: c.address.line2 || null,
            city: c.address.city,
            state_code: c.address.state || null,
            zip_postal_code: c.address.postalCode,
            country_code: String(c.address.country || "US").toLowerCase(),
            phone: c.phone ? c.phone.slice(0, 20) : null,
            email: c.email || null,
          },
          order_items: orderItems.map(({ photo, line, code }) => ({
            product_order_po: rec.labPo,
            product_qty: line.qty,
            product_sku: code,
            product_title: String(line.title || "Photograph").slice(0, 50),
            product_image: {
              pixel_width: photo.w,
              pixel_height: photo.h,
              product_url_file: photo.printUrl,
              product_url_thumbnail: /^https?:/.test(photo.thumb || "") ? photo.thumb : photo.printUrl,
            },
            custom_data_1: line.photoId,
          })),
          shipping_code: "SD",
          test_mode: !labLive() || !session.livemode, // a Stripe test payment never becomes a real print order
          custom_data_1: sessionId,
          source: "sultan-siddique-photography",
        },
      ],
      validate_only: false,
    };
    const res = await finerworks("submit_orders_v2", body);
    const o = (res && res.orders && res.orders[0]) || {};
    rec.labOrderId = String(o.order_confirmation_id || o.order_id || o.order_guid || rec.labPo);
    rec.labStatus = "submitted";
    rec.labMode = labLive() && session.livemode ? "live" : "test";
    rec.error = null;
  } catch (e) {
    rec.error = String(e.message || e).slice(0, 600);
    rec.labStatus = "needs attention";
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
    items: rec && rec.items ? rec.items.map((l) => ({ photoId: l.photoId, title: l.title, product: l.productLabel, size: l.sizeLabel, color: l.colorLabel, qty: l.qty })) : [],
    shipTo: c.address ? [c.address.city, c.address.state].filter(Boolean).join(", ") : "",
    email,
    status: rec ? (rec.labOrderId ? "sent" : rec.error ? "pending" : "processing") : "processing",
    reference: rec ? rec.sessionId.slice(-10).toUpperCase() : "",
    testMode: session ? !session.livemode : false,
  };
}

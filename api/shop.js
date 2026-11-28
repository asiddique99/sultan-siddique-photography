// Public shop endpoint.
//   GET  /api/shop                      -> products, prices, which photos can be printed, uploaded photos
//   GET  /api/shop?confirm=<session_id> -> confirm a paid checkout and send it to the print lab
//   POST /api/shop  {items:[{photoId, product, size, color, qty}]} -> start a Stripe Checkout session for the cart
import { json, siteOrigin, readJson } from "./_lib/http.js";
import { readCatalog, findPrintable, publicUploads, seedPhotos, collections, blobReady } from "./_lib/catalog.js";
import { PRODUCTS, SIZES, CURRENCY, COUNTRIES, CART_MAX_LINES, CART_MAX_QTY, allowedSizes, priceFor, publicProducts, keysStatus, shippingFor, encodeLines } from "./_lib/shop.js";
import { stripe } from "./_lib/stripe.js";
import { placeOrderForSession, publicSummary } from "./_lib/orders.js";

// Never take real payments for orders the lab would treat as tests (nothing would be printed).
function shopEnabled(k) {
  return !!(k.stripe && k.lab && k.blob && !(k.stripeMode === "live" && k.labMode !== "live"));
}

export async function GET(request) {
  const url = new URL(request.url);
  const confirm = url.searchParams.get("confirm");
  if (confirm) {
    try {
      const { record, session, unpaid } = await placeOrderForSession(confirm);
      return json({ ok: !unpaid, ...publicSummary(record, session) });
    } catch (e) {
      return json({ ok: false, error: e.status === 400 ? "We could not find that order." : "We could not confirm the order right now. Your payment is safe; please refresh in a minute." }, e.status === 400 ? 400 : 500);
    }
  }
  const k = keysStatus();
  let cat = { photos: [], printFiles: {}, hiddenSeed: [] };
  try {
    cat = await readCatalog();
  } catch {}
  const hidden = cat.hiddenSeed || [];
  const printable = seedPhotos().filter((p) => cat.printFiles[p.id] && !hidden.includes(p.id)).map((p) => p.id);
  const uploads = publicUploads(cat);
  for (const u of uploads) printable.push(u.id);
  return json(
    {
      enabled: shopEnabled(k),
      testMode: k.stripeMode === "test" || k.labMode === "test",
      ...publicProducts(),
      printable,
      printSizes: Object.fromEntries(seedPhotos().filter((p) => cat.printFiles[p.id]).map((p) => [p.id, [cat.printFiles[p.id].w, cat.printFiles[p.id].h]])),
      uploads,
      hidden,
      collections: collections(),
    },
    200,
    { "cache-control": "public, max-age=0, s-maxage=60, stale-while-revalidate=300" }
  );
}

export async function POST(request) {
  const k = keysStatus();
  if (!shopEnabled(k)) return json({ error: "Online ordering is not open yet. Please email Sultan about this print." }, 503);
  const b = await readJson(request);
  if (!b) return json({ error: "Bad request" }, 400);
  const raw = Array.isArray(b.items) ? b.items : b.photoId ? [{ ...b, qty: 1 }] : [];
  if (!raw.length) return json({ error: "Your cart is empty." }, 400);
  if (raw.length > CART_MAX_LINES) return json({ error: `Please order at most ${CART_MAX_LINES} different prints at a time.` }, 400);

  const cat = await readCatalog();
  const origin = siteOrigin(request);
  const lines = [], lineItems = [], seen = new Set();
  for (const it of raw) {
    const product = String(it.product || ""), size = String(it.size || ""), color = it.color ? String(it.color) : null;
    const qty = Math.floor(Number(it.qty) || 1);
    const p = PRODUCTS[product];
    if (!p || !SIZES.some((s) => s.code === size)) return json({ error: "Please choose a print type and size." }, 400);
    if (p.colors && !p.colors.some((c) => c.id === color)) return json({ error: "Please choose a frame colour." }, 400);
    if (!p.colors && color) return json({ error: "Bad request" }, 400);
    if (qty < 1 || qty > CART_MAX_QTY) return json({ error: `Quantity must be between 1 and ${CART_MAX_QTY}.` }, 400);
    const photo = findPrintable(cat, String(it.photoId || ""));
    if (!photo) return json({ error: "A photo in your cart is no longer available. Please remove it and try again.", photoId: it.photoId }, 404);
    if (!photo.printUrl) return json({ error: `“${photo.title}” is not available to order online yet. Please remove it from your cart.`, photoId: photo.id }, 409);
    if (!allowedSizes(photo.w, photo.h).includes(size)) return json({ error: `“${photo.title}” can't be printed that large. Please pick a smaller size.`, photoId: photo.id }, 400);
    const key = [photo.id, product, size, color].join("|");
    if (seen.has(key)) return json({ error: "The same print is in your cart twice. Please change the quantity instead." }, 400);
    seen.add(key);
    lines.push({ photoId: photo.id, product, size, color, qty });
    const sizeLabel = SIZES.find((s) => s.code === size).label;
    const colorLabel = p.colors ? p.colors.find((c) => c.id === color).label : null;
    const thumb = photo.thumb.startsWith("http") ? photo.thumb : `${origin}/${photo.thumb.replace(/^\//, "")}`;
    lineItems.push({
      quantity: qty,
      price_data: {
        currency: CURRENCY,
        unit_amount: priceFor(product, size),
        product_data: {
          name: `${photo.title} — ${p.label}, ${sizeLabel}`,
          description: [photo.place, colorLabel ? `${colorLabel} frame` : null, "Printed to order and shipped to you"].filter(Boolean).join(" · "),
          images: [thumb],
        },
      },
    });
  }
  const framed = lines.some((l) => l.product === "framed");
  const delivery = framed ? PRODUCTS.framed.delivery : PRODUCTS.paper.delivery;
  const count = lines.reduce((n, l) => n + l.qty, 0);
  const metadata = { ...encodeLines(lines), prints: String(count) };
  try {
    const session = await stripe("POST", "/checkout/sessions", {
      mode: "payment",
      success_url: `${origin}/thanks?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/#shop`,
      line_items: lineItems,
      shipping_address_collection: { allowed_countries: COUNTRIES },
      shipping_options: [
        {
          shipping_rate_data: {
            type: "fixed_amount",
            display_name: count > 1 ? `Standard shipping (${count} prints)` : "Standard shipping",
            fixed_amount: { amount: shippingFor(lines), currency: CURRENCY },
            delivery_estimate: { minimum: { unit: "business_day", value: delivery[0] }, maximum: { unit: "business_day", value: delivery[1] } },
          },
        },
      ],
      phone_number_collection: { enabled: true },
      metadata,
      payment_intent_data: { metadata },
    });
    return json({ url: session.url });
  } catch (e) {
    return json({ error: "Checkout could not start. Please try again in a moment." }, 502);
  }
}

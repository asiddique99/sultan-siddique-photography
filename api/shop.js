// Public shop endpoint.
//   GET  /api/shop                      -> products, prices, which photos can be printed, uploaded photos
//   GET  /api/shop?confirm=<session_id> -> confirm a paid checkout and send it to the print lab
//   POST /api/shop  {photoId, product, size, color} -> start a Stripe Checkout session
import { json, siteOrigin, readJson } from "./_lib/http.js";
import { readCatalog, findPrintable, publicUploads, seedPhotos, collections, blobReady } from "./_lib/catalog.js";
import { PRODUCTS, SIZES, CURRENCY, COUNTRIES, allowedSizes, skuFor, priceFor, publicProducts, keysStatus } from "./_lib/shop.js";
import { stripe } from "./_lib/stripe.js";
import { placeOrderForSession, publicSummary } from "./_lib/orders.js";

function shopEnabled(k) {
  return k.stripe && k.lab && k.blob;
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
  const { photoId, product, size } = b;
  const color = b.color || null;
  const p = PRODUCTS[product];
  if (!p || !SIZES.some((s) => s.code === size)) return json({ error: "Please choose a print type and size." }, 400);
  if (p.colors && !p.colors.some((c) => c.id === color)) return json({ error: "Please choose a frame colour." }, 400);
  if (!p.colors && color) return json({ error: "Bad request" }, 400);

  const cat = await readCatalog();
  const photo = findPrintable(cat, String(photoId || ""));
  if (!photo) return json({ error: "That photo is not available." }, 404);
  if (!photo.printUrl) return json({ error: "This photo is not available to order online yet. Please email Sultan." }, 409);
  if (!allowedSizes(photo.w, photo.h).includes(size)) return json({ error: "This photo can't be printed that large. Please pick a smaller size." }, 400);

  const origin = siteOrigin(request);
  const sizeLabel = SIZES.find((s) => s.code === size).label;
  const colorLabel = p.colors ? p.colors.find((c) => c.id === color).label : null;
  const thumb = photo.thumb.startsWith("http") ? photo.thumb : `${origin}/${photo.thumb.replace(/^\//, "")}`;
  const metadata = {
    photoId: photo.id,
    title: photo.title.slice(0, 200),
    product,
    size,
    sku: skuFor(product, size, color),
    ...(color ? { color } : {}),
  };
  try {
    const session = await stripe("POST", "/checkout/sessions", {
      mode: "payment",
      success_url: `${origin}/thanks?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/#shop`,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: CURRENCY,
            unit_amount: priceFor(product, size),
            product_data: {
              name: `${photo.title} — ${p.label}, ${sizeLabel}`,
              description: [photo.place, colorLabel ? `${colorLabel} frame` : null, "Printed to order and shipped to you"].filter(Boolean).join(" · "),
              images: [thumb],
            },
          },
        },
      ],
      shipping_address_collection: { allowed_countries: COUNTRIES },
      shipping_options: [
        {
          shipping_rate_data: {
            type: "fixed_amount",
            display_name: "Standard shipping",
            fixed_amount: { amount: p.shipping, currency: CURRENCY },
            delivery_estimate: { minimum: { unit: "business_day", value: p.delivery[0] }, maximum: { unit: "business_day", value: p.delivery[1] } },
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

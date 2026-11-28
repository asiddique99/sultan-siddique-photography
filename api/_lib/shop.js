// Print products, sizes and prices. Prices are in US cents.
// Edit this file to change prices; the site and checkout both read from it.
// Prints are made by FinerWorks (finerworks.com) on Hahnemühle Photo Rag fine-art paper.

export const SIZES = [
  { code: "8X12", label: "8 × 12 in", short: 8, long: 12 },
  { code: "12X18", label: "12 × 18 in", short: 12, long: 18 },
  { code: "16X24", label: "16 × 24 in", short: 16, long: 24 },
  { code: "24X36", label: "24 × 36 in", short: 24, long: 36 },
];

export const PRODUCTS = {
  paper: {
    label: "Fine-art paper print",
    blurb: "Hahnemühle Photo Rag archival fine-art paper, borderless, unframed.",
    prices: { "8X12": 4500, "12X18": 8500, "16X24": 15000, "24X36": 27500 },
    shipping: 1200,
    delivery: [4, 10], // business days, shown at checkout
  },
  framed: {
    label: "Framed print",
    blurb: "Photo Rag print in a thin wood frame with a white mat and anti-glare acrylic, ready to hang.",
    prices: { "8X12": 17500, "12X18": 27500, "16X24": 45000, "24X36": 75000 },
    colors: [
      { id: "black", label: "Black", frameId: 96 }, // Alto Black - Thin
      { id: "white", label: "White", frameId: 124 }, // Alto White - Thin
      { id: "natural", label: "Natural wood", frameId: 282 }, // 1 1/4" Natural (Nature Wood)
    ],
    shipping: 2900,
    delivery: [10, 20],
  },
};

// FinerWorks product codes:
//   5 = giclée fine-art paper print, M62 = Hahnemühle Photo Rag, M8 = borderless, S<w>X<h> = print size (width x height)
//   framed adds F<frame>S<frame size> (4 in larger than the print), J1S<window> = Snow White mat, G2 = reflection-control acrylic
export function finerworksCode(product, sizeCode, color, landscape = true) {
  const s = SIZES.find((x) => x.code === sizeCode);
  if (!s) return null;
  const [w, h] = landscape ? [s.long, s.short] : [s.short, s.long];
  const print = `5M62M8S${w}X${h}`;
  if (product === "paper") return print;
  const c = (PRODUCTS.framed.colors || []).find((x) => x.id === color);
  if (product !== "framed" || !c) return null;
  return `${print}F${c.frameId}S${w + 4}X${h + 4}J1S${w}X${h}G2`;
}

// Cart limits and shipping: one shipping charge per order (the highest of the prints in it)
// plus a small amount for each extra print.
export const CART_MAX_LINES = 10;
export const CART_MAX_QTY = 5;
export const EXTRA_PRINT_SHIPPING = 500;

export function shippingFor(lines) {
  if (!lines.length) return 0;
  const count = lines.reduce((n, l) => n + l.qty, 0);
  const top = Math.max(...lines.map((l) => PRODUCTS[l.product].shipping));
  return top + (count - 1) * EXTRA_PRINT_SHIPPING;
}

// Stripe metadata values are limited to 500 characters, so each cart line gets its own key.
export function encodeLines(lines) {
  const md = { items: String(lines.length) };
  lines.forEach((l, i) => (md[`item${i + 1}`] = [l.photoId, l.product, l.size, l.color || "", l.qty].join("|")));
  return md;
}
export function decodeLines(md = {}) {
  const n = parseInt(md.items, 10);
  if (n > 0) {
    const out = [];
    for (let i = 1; i <= Math.min(n, CART_MAX_LINES); i++) {
      const v = md[`item${i}`];
      if (!v) continue;
      const [photoId, product, size, color, qty] = v.split("|");
      out.push({ photoId, product, size, color: color || null, qty: Math.max(1, parseInt(qty, 10) || 1) });
    }
    return out;
  }
  if (md.photoId) return [{ photoId: md.photoId, product: md.product, size: md.size, color: md.color || null, qty: 1 }]; // orders from before the cart
  return [];
}

// Minimum print resolution: the original's long edge must have this many pixels per inch.
export const MIN_PPI = 150;
export const COUNTRIES = ["US"];
export const CURRENCY = "usd";

export function allowedSizes(w, h) {
  const longPx = Math.max(w || 0, h || 0);
  return SIZES.filter((s) => longPx / s.long >= MIN_PPI).map((s) => s.code);
}

// Kept for the checkout record: describes what was bought (orientation is decided from the print file).
export function skuFor(product, size, color) {
  return [product, size, color].filter(Boolean).join("-");
}

export function priceFor(product, size) {
  const p = PRODUCTS[product];
  return p && p.prices[size];
}

export function publicProducts() {
  return {
    sizes: SIZES.map(({ code, label, long }) => ({ code, label, long })),
    minPpi: MIN_PPI,
    currency: CURRENCY,
    countries: COUNTRIES,
    extraPrintShipping: EXTRA_PRINT_SHIPPING,
    cartMaxLines: CART_MAX_LINES,
    cartMaxQty: CART_MAX_QTY,
    products: Object.fromEntries(
      Object.entries(PRODUCTS).map(([id, p]) => [
        id,
        { label: p.label, blurb: p.blurb, prices: p.prices, shipping: p.shipping, colors: p.colors ? p.colors.map(({ id, label }) => ({ id, label })) : null },
      ])
    ),
  };
}

export function labLive() {
  return process.env.FINERWORKS_LIVE === "true";
}

export function keysStatus() {
  const sk = process.env.STRIPE_SECRET_KEY || "";
  const fw = !!(process.env.FINERWORKS_WEB_API_KEY && process.env.FINERWORKS_APP_KEY);
  return {
    stripe: !!sk,
    stripeMode: sk.startsWith("sk_live_") || sk.startsWith("rk_live_") ? "live" : sk ? "test" : null,
    stripeWebhook: !!process.env.STRIPE_WEBHOOK_SECRET,
    lab: fw,
    labMode: fw ? (labLive() ? "live" : "test") : null,
    blob: !!process.env.BLOB_READ_WRITE_TOKEN,
    adminPassword: !!process.env.ADMIN_PASSWORD,
  };
}

// Print products, sizes and prices. Prices are in US cents.
// Edit this file to change prices; the site and checkout both read from it.

export const SIZES = [
  { code: "8X12", label: "8 × 12 in", long: 12 },
  { code: "12X18", label: "12 × 18 in", long: 18 },
  { code: "16X24", label: "16 × 24 in", long: 24 },
  { code: "24X36", label: "24 × 36 in", long: 36 },
];

export const PRODUCTS = {
  paper: {
    label: "Fine-art paper print",
    blurb: "Archival matte fine-art paper, unframed. Ships rolled or flat.",
    skuPrefix: "GLOBAL-FAP-",
    prices: { "8X12": 4500, "12X18": 8500, "16X24": 15000, "24X36": 27500 },
    shipping: 1200,
  },
  framed: {
    label: "Framed print",
    blurb: "Classic wood frame with a white mat, glazed and ready to hang.",
    skuPrefix: "GLOBAL-CFPM-",
    prices: { "8X12": 17500, "12X18": 27500, "16X24": 45000, "24X36": 75000 },
    colors: [
      { id: "black", label: "Black" },
      { id: "white", label: "White" },
      { id: "natural", label: "Natural wood" },
    ],
    shipping: 2900,
  },
};

// Minimum print resolution: the original's long edge must have this many pixels per inch.
export const MIN_PPI = 150;
export const COUNTRIES = ["US"];
export const CURRENCY = "usd";

export function allowedSizes(w, h) {
  const longPx = Math.max(w || 0, h || 0);
  return SIZES.filter((s) => longPx / s.long >= MIN_PPI).map((s) => s.code);
}

export function skuFor(product, size) {
  return PRODUCTS[product].skuPrefix + size;
}

export function priceFor(product, size) {
  const p = PRODUCTS[product];
  return p && p.prices[size];
}

export function publicProducts() {
  return {
    sizes: SIZES,
    minPpi: MIN_PPI,
    currency: CURRENCY,
    countries: COUNTRIES,
    products: Object.fromEntries(
      Object.entries(PRODUCTS).map(([id, p]) => [
        id,
        { label: p.label, blurb: p.blurb, prices: p.prices, shipping: p.shipping, colors: p.colors || null },
      ])
    ),
  };
}

export function keysStatus() {
  const sk = process.env.STRIPE_SECRET_KEY || "";
  const pk = process.env.PRODIGI_API_KEY || "";
  return {
    stripe: !!sk,
    stripeMode: sk.startsWith("sk_live_") || sk.startsWith("rk_live_") ? "live" : sk ? "test" : null,
    stripeWebhook: !!process.env.STRIPE_WEBHOOK_SECRET,
    prodigi: !!pk,
    prodigiMode: pk.startsWith("live_") ? "live" : pk ? "sandbox" : null,
    blob: !!process.env.BLOB_READ_WRITE_TOKEN,
    adminPassword: !!process.env.ADMIN_PASSWORD,
  };
}

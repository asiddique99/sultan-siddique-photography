// Private studio endpoint for Sultan. Every action except sign-in requires the studio cookie.
import { handleUpload } from "@vercel/blob/client";
import { del } from "@vercel/blob";
import { json, readJson } from "./_lib/http.js";
import { passwordMatches, sessionCookie, clearCookie, isAdmin } from "./_lib/auth.js";
import { readCatalog, writeCatalog, seedPhotos, collections, blobReady } from "./_lib/catalog.js";
import { keysStatus, PRODUCTS, SIZES, priceFor, finerworksCode } from "./_lib/shop.js";
import { finerworks } from "./_lib/finerworks.js";
import { stripe } from "./_lib/stripe.js";
import { listRecords, placeOrderForSession } from "./_lib/orders.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BLOB_HOST = /\.public\.blob\.vercel-storage\.com$/;

function blobUrl(u) {
  try {
    const x = new URL(u);
    return x.protocol === "https:" && BLOB_HOST.test(x.hostname);
  } catch {
    return false;
  }
}
function dims(o) {
  return o && blobUrl(o.url) && Number.isFinite(o.w) && Number.isFinite(o.h) && o.w > 0 && o.h > 0;
}
function slugify(s) {
  return String(s).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "photo";
}
function clean(s, n) {
  return String(s || "").replace(/\s+/g, " ").trim().slice(0, n);
}

function allCollections(cat) {
  const base = collections().map((c) => ({ ...c }));
  for (const p of cat.photos) {
    if (!base.some((c) => c.key === p.collection)) base.push({ key: p.collection, title: p.collectionTitle || p.collection });
  }
  return base;
}

// Check one uploaded photo's details and turn them into a catalog entry.
function buildPhoto(b, known) {
  if (!dims(b.l) || !dims(b.s) || !dims(b.original)) return { error: "The upload did not finish. Please try again." };
  const title = clean(b.title, 80), place = clean(b.place, 80);
  if (!title || !place) return { error: "Please add a title and a place." };
  let key = clean(b.collection, 40), colTitle = null;
  if (b.newCollection) {
    colTitle = clean(b.newCollection, 40);
    if (!colTitle) return { error: "Please name the new collection." };
    key = slugify(colTitle);
    const hit = known.find((c) => c.key === key);
    if (hit) colTitle = hit.title;
  } else {
    const hit = known.find((c) => c.key === key);
    if (!hit) return { error: "Please choose a collection." };
    colTitle = hit.title;
  }
  const wm = Array.isArray(b.wm) && b.wm.length === 4 && b.wm.every(Number.isFinite) ? b.wm.map((v) => Math.round(v * 1000) / 1000) : null;
  return {
    photo: {
      id: `${slugify(title)}-${Math.random().toString(36).slice(2, 6)}`,
      title, place,
      collection: key,
      collectionTitle: colTitle,
      year: /^\d{4}$/.test(String(b.year)) ? String(b.year) : String(new Date().getFullYear()),
      l: b.l, s: b.s, original: b.original, wm,
      createdAt: new Date().toISOString(),
      hidden: false,
    },
  };
}

export async function GET(request) {
  const action = new URL(request.url).searchParams.get("action");
  const admin = isAdmin(request);
  if (action === "me") {
    if (!admin) return json({ signedIn: false, passwordSet: !!process.env.ADMIN_PASSWORD });
    let cat = { photos: [], printFiles: {} };
    try { cat = await readCatalog({ fresh: true }); } catch {}
    return json({ signedIn: true, status: keysStatus(), collections: allCollections(cat) });
  }
  if (!admin) return json({ error: "Please sign in" }, 401);
  if (action === "photos") {
    const cat = await readCatalog({ fresh: true });
    const hid = cat.hiddenSeed || [];
    const seed = seedPhotos().map((p) => ({ id: p.id, stem: p.stem, title: p.title, place: p.place, year: p.year, thumb: p.s, collection: p.collection, origW: p.origW, origH: p.origH, printFile: cat.printFiles[p.id] || null, hidden: hid.includes(p.id) }));
    return json({ uploads: cat.photos, seed });
  }
  if (action === "orders") {
    if (!blobReady()) return json({ orders: [] });
    return json({ orders: await listRecords(100) });
  }
  return json({ error: "Unknown action" }, 400);
}

export async function POST(request) {
  const action = new URL(request.url).searchParams.get("action");

  if (action === "login") {
    if (!process.env.ADMIN_PASSWORD) return json({ error: "The studio password has not been set in Vercel yet." }, 503);
    const b = await readJson(request);
    if (b && passwordMatches(b.password)) return json({ ok: true }, 200, { "set-cookie": sessionCookie() });
    await sleep(900);
    return json({ error: "That password is not right." }, 401);
  }
  if (action === "logout") return json({ ok: true }, 200, { "set-cookie": clearCookie() });

  if (!isAdmin(request)) return json({ error: "Please sign in" }, 401);
  if (!blobReady() && action !== "check-products") return json({ error: "Photo storage is not connected yet." }, 503);

  if (action === "upload") {
    const body = await readJson(request);
    try {
      const result = await handleUpload({
        body,
        request,
        onBeforeGenerateToken: async (pathname) => {
          if (!isAdmin(request)) throw new Error("Please sign in");
          if (!/^(originals|photos)\/[A-Za-z0-9._-]+$/.test(pathname)) throw new Error("Bad file name");
          return {
            allowedContentTypes: ["image/jpeg", "image/png", "image/webp"],
            maximumSizeInBytes: 150 * 1024 * 1024,
            addRandomSuffix: true,
          };
        },
      });
      return json(result);
    } catch (e) {
      return json({ error: e.message || "Upload refused" }, 400);
    }
  }

  const b = (await readJson(request)) || {};

  if (action === "photo-add") {
    const cat = await readCatalog({ fresh: true });
    const r = buildPhoto(b, allCollections(cat));
    if (r.error) return json({ error: r.error }, 400);
    cat.photos.unshift(r.photo);
    await writeCatalog(cat);
    return json({ ok: true, photo: r.photo });
  }

  if (action === "photos-add") {
    // Batch: [{...same fields as photo-add}], saved to the catalog in one write.
    if (!Array.isArray(b.photos) || !b.photos.length || b.photos.length > 50) return json({ error: "Send between 1 and 50 photos." }, 400);
    const cat = await readCatalog({ fresh: true });
    const known = allCollections(cat);
    const results = [], added = [];
    for (const item of b.photos) {
      const r = buildPhoto(item || {}, known);
      if (r.error) { results.push({ ok: false, error: r.error }); continue; }
      if (!known.some((c) => c.key === r.photo.collection)) known.push({ key: r.photo.collection, title: r.photo.collectionTitle });
      added.push(r.photo);
      results.push({ ok: true, photo: r.photo });
    }
    if (added.length) {
      cat.photos.unshift(...added); // keep the order Sultan selected them in, at the top
      await writeCatalog(cat);
    }
    return json({ ok: true, saved: added.length, results });
  }

  if (action === "photo-update") {
    const cat = await readCatalog({ fresh: true });
    const p = cat.photos.find((x) => x.id === b.id);
    if (!p) return json({ error: "Photo not found" }, 404);
    if (typeof b.hidden === "boolean") p.hidden = b.hidden;
    if (b.title) p.title = clean(b.title, 80);
    if (b.place) p.place = clean(b.place, 80);
    await writeCatalog(cat);
    return json({ ok: true, photo: p });
  }

  if (action === "photos-remove") {
    // mode: "hide" (remove from site), "show" (put back), "delete" (uploaded photos only: files are deleted for good)
    const ids = Array.isArray(b.ids) ? [...new Set(b.ids.map(String))].slice(0, 500) : [];
    const mode = b.mode;
    if (!ids.length || !["hide", "show", "delete"].includes(mode)) return json({ error: "Choose photos and an action." }, 400);
    const cat = await readCatalog({ fresh: true });
    cat.hiddenSeed = cat.hiddenSeed || [];
    const seedIds = new Set(seedPhotos().map((p) => p.id));
    const out = { changed: 0, deleted: 0, skipped: 0, notFound: 0 };
    const toDelete = [];
    for (const id of ids) {
      const up = cat.photos.find((p) => p.id === id);
      if (up) {
        if (mode === "delete") {
          toDelete.push(up.original && up.original.url, up.l && up.l.url, up.s && up.s.url);
          cat.photos = cat.photos.filter((p) => p.id !== id);
          out.deleted++;
        } else {
          up.hidden = mode === "hide";
          out.changed++;
        }
      } else if (seedIds.has(id)) {
        if (mode === "delete") { out.skipped++; continue; } // original set lives in the site code: it can be hidden, not deleted
        const has = cat.hiddenSeed.includes(id);
        if (mode === "hide" && !has) cat.hiddenSeed.push(id);
        if (mode === "show" && has) cat.hiddenSeed = cat.hiddenSeed.filter((x) => x !== id);
        out.changed++;
      } else out.notFound++;
    }
    await writeCatalog(cat);
    const urls = toDelete.filter((u) => u && blobUrl(u));
    if (urls.length) { try { await del(urls); } catch { /* catalog already updated; leftover files only use storage */ } }
    return json({ ok: true, ...out });
  }

  if (action === "printfile") {
    const s = seedPhotos().find((p) => p.id === b.id);
    if (!s) return json({ error: "Photo not found" }, 404);
    if (!dims(b)) return json({ error: "The upload did not finish." }, 400);
    const cat = await readCatalog({ fresh: true });
    cat.printFiles[s.id] = { url: b.url, w: b.w, h: b.h, name: clean(b.name, 120), at: new Date().toISOString() };
    await writeCatalog(cat);
    return json({ ok: true });
  }

  if (action === "printfiles") {
    // Save several print files at once: [{id, url, w, h, name}]
    if (!Array.isArray(b.files) || !b.files.length) return json({ error: "No files" }, 400);
    const cat = await readCatalog({ fresh: true });
    let saved = 0;
    for (const f of b.files.slice(0, 300)) {
      const s = seedPhotos().find((p) => p.id === f.id);
      if (s && dims(f)) {
        cat.printFiles[s.id] = { url: f.url, w: f.w, h: f.h, name: clean(f.name, 120), at: new Date().toISOString() };
        saved++;
      }
    }
    await writeCatalog(cat);
    return json({ ok: true, saved });
  }

  if (action === "check-products") {
    if (!keysStatus().lab) return json({ error: "Add the FinerWorks keys in Vercel first." }, 503);
    const rows = [];
    for (const [pid, p] of Object.entries(PRODUCTS)) {
      for (const s of SIZES) {
        for (const color of p.colors || [null]) rows.push({ pid, p, s, color, code: finerworksCode(pid, s.code, color && color.id, true) });
      }
    }
    try {
      const r = await finerworks("get_prices", { products: rows.map((x) => ({ product_qty: 1, product_sku: x.code })) });
      const prices = (r && r.prices) || [];
      const results = rows.map((x, i) => {
        const q = prices.find((pr) => pr.product_code === x.code || pr.product_sku === x.code) || prices[i];
        const base = { product: x.p.label + (x.color ? ` (${x.color.label})` : ""), size: x.s.label, sku: x.code, price: priceFor(x.pid, x.s.code) / 100, shippingCharged: x.p.shipping / 100 };
        if (!q || q.total_price == null || Number(q.total_price) <= 0) return { ...base, ok: false, error: (q && q.info) || "FinerWorks did not return a price for this product" };
        return { ...base, ok: true, cost: Number(q.total_price) };
      });
      return json({ results, note: "Shipping is charged by FinerWorks per order (about $10–$40 by size); it is not included in the cost column." });
    } catch (e) {
      return json({ error: e.message }, 502);
    }
  }

  if (action === "sync-orders") {
    if (!process.env.STRIPE_SECRET_KEY || !keysStatus().lab) return json({ error: "Add the Stripe and FinerWorks keys first." }, 503);
    const list = await stripe("GET", "/checkout/sessions", { limit: 30, status: "complete" });
    let checked = 0, sent = 0, problems = 0;
    for (const s of list.data || []) {
      if (s.payment_status !== "paid" || !s.metadata || !(s.metadata.items || s.metadata.photoId)) continue;
      checked++;
      const { record } = await placeOrderForSession(s.id);
      if (record && record.labOrderId) sent++;
      else problems++;
    }
    return json({ ok: true, checked, sent, problems });
  }

  return json({ error: "Unknown action" }, 400);
}

// The catalog of photos added from the studio page, stored as one JSON file in Vercel Blob.
// Reads go by name (no listing), so visitors never use up Blob "advanced operations".
import { put, get } from "@vercel/blob";
import seed from "./seed.js";

const EMPTY = { photos: [], printFiles: {}, hiddenSeed: [], updatedAt: null };

export function blobReady() {
  return !!process.env.BLOB_READ_WRITE_TOKEN;
}

const CATALOG = "catalog/current.json";

async function readText(pathname, fresh) {
  const r = await get(pathname, { access: "public", useCache: !fresh });
  if (!r || !r.stream) return null;
  return new Response(r.stream).text();
}

// fresh=true reads straight from storage (use before changing the catalog);
// otherwise the CDN copy (up to a minute old) is fine.
export async function readCatalog({ fresh = false } = {}) {
  if (!blobReady()) return { ...EMPTY, hiddenSeed: [] };
  const text = await readText(CATALOG, fresh);
  if (!text) return { ...EMPTY, hiddenSeed: [] };
  const cat = JSON.parse(text);
  return { photos: cat.photos || [], printFiles: cat.printFiles || {}, hiddenSeed: cat.hiddenSeed || [], updatedAt: cat.updatedAt || null };
}

export async function writeCatalog(cat) {
  cat.updatedAt = new Date().toISOString();
  await put(CATALOG, JSON.stringify(cat), {
    access: "public",
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: "application/json",
    cacheControlMaxAge: 60,
  });
  return cat;
}

export { readText };

export function seedPhotos() {
  return seed.photos;
}

export function collections() {
  return seed.collections;
}

// Everything the server needs to sell one photo: its print file and pixel size.
export function findPrintable(cat, id) {
  const s = seed.photos.find((p) => p.id === id);
  if (s && (cat.hiddenSeed || []).includes(id)) return null; // removed from the site by Sultan
  if (s) {
    const pf = cat.printFiles[id];
    return {
      id,
      title: s.title,
      place: s.place,
      thumb: s.s,
      printUrl: pf ? pf.url : null,
      w: pf ? pf.w : s.origW,
      h: pf ? pf.h : s.origH,
    };
  }
  const u = cat.photos.find((p) => p.id === id && !p.hidden);
  if (u) {
    return { id, title: u.title, place: u.place, thumb: u.s.url, printUrl: u.original.url, w: u.original.w, h: u.original.h };
  }
  return null;
}

// Public view of uploaded photos (no links to the full-size originals).
export function publicUploads(cat) {
  return cat.photos
    .filter((p) => !p.hidden)
    .map((p) => ({
      id: p.id,
      title: p.title,
      place: p.place,
      collection: p.collection,
      collectionTitle: p.collectionTitle || p.collection,
      year: p.year,
      s: p.s,
      l: p.l,
      wm: p.wm,
      ml: Math.max(p.original.w, p.original.h),
      createdAt: p.createdAt,
    }));
}

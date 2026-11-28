// The catalog of photos added from the studio page, stored as JSON in Vercel Blob.
// Each save writes a new file (catalog/catalog-<time>-<random>.json); the newest one wins.
import { put, list, del } from "@vercel/blob";
import seed from "./seed.js";

const EMPTY = { photos: [], printFiles: {}, updatedAt: null };

export function blobReady() {
  return !!process.env.BLOB_READ_WRITE_TOKEN;
}

export async function readCatalog() {
  if (!blobReady()) return { ...EMPTY };
  const { blobs } = await list({ prefix: "catalog/", limit: 1000 });
  if (!blobs.length) return { ...EMPTY };
  blobs.sort((a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt));
  const res = await fetch(blobs[0].url, { cache: "no-store" });
  if (!res.ok) throw new Error("Could not read the photo catalog");
  const cat = await res.json();
  return { photos: cat.photos || [], printFiles: cat.printFiles || {}, updatedAt: cat.updatedAt || null };
}

export async function writeCatalog(cat) {
  cat.updatedAt = new Date().toISOString();
  await put(`catalog/catalog-${Date.now()}.json`, JSON.stringify(cat), {
    access: "public",
    addRandomSuffix: true,
    contentType: "application/json",
    cacheControlMaxAge: 31536000,
  });
  // Keep the newest 10 versions as history; remove older ones.
  const { blobs } = await list({ prefix: "catalog/", limit: 1000 });
  blobs.sort((a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt));
  const old = blobs.slice(10).map((b) => b.url);
  if (old.length) await del(old);
  return cat;
}

export function seedPhotos() {
  return seed.photos;
}

export function collections() {
  return seed.collections;
}

// Everything the server needs to sell one photo: its print file and pixel size.
export function findPrintable(cat, id) {
  const s = seed.photos.find((p) => p.id === id);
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

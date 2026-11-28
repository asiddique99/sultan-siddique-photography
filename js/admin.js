import { upload } from "https://esm.sh/@vercel/blob@2.8.2/client";

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const SIZES = [["8 × 12", 12], ["12 × 18", 18], ["16 × 24", 24], ["24 × 36", 36]];
const MIN_PPI = 150;
const UPLOAD_URL = "/api/studio?action=upload";

async function api(action, body) {
  const opts = body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
  const r = await fetch(`/api/studio?action=${action}`, { credentials: "same-origin", ...opts });
  let j = {};
  try { j = await r.json(); } catch {}
  if (!r.ok) throw new Error(j.error || `Something went wrong (${r.status})`);
  return j;
}
function slug(s) { return String(s).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "photo"; }
function largest(w, h) { const L = Math.max(w, h); const ok = SIZES.filter(([, l]) => L / l >= MIN_PPI); return ok.length ? ok[ok.length - 1][0] + " in" : "too small to print"; }
function setProg(el, pct, text) { el.hidden = false; el.querySelector("i").style.width = Math.max(2, Math.min(100, pct)) + "%"; el.querySelector("span").textContent = text; }

let me = null;

/* ---------- Sign in ---------- */
async function boot() {
  try { me = await api("me"); } catch (e) { me = { signedIn: false }; }
  $("#login").hidden = me.signedIn;
  $("#dash").hidden = !me.signedIn;
  if (!me.signedIn) {
    if (me.passwordSet === false) $("#login-err").textContent = "The studio password has not been set up yet. Add ADMIN_PASSWORD in Vercel (see Shop setup instructions).";
    $("#pw").focus();
    return;
  }
  fillCollections();
  renderSetup();
}
$("#login").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("#login-err").textContent = "";
  const b = e.submitter || $("#login button");
  b.disabled = true;
  try { await api("login", { password: $("#pw").value }); $("#pw").value = ""; await boot(); }
  catch (err) { $("#login-err").textContent = err.message; }
  finally { b.disabled = false; }
});
$("#signout").addEventListener("click", async () => { await api("logout", {}); location.reload(); });

/* ---------- Tabs ---------- */
document.querySelectorAll(".tabs [role=tab]").forEach((t) => t.addEventListener("click", () => {
  document.querySelectorAll(".tabs [role=tab]").forEach((x) => x.setAttribute("aria-selected", x === t ? "true" : "false"));
  document.querySelectorAll(".tab").forEach((p) => (p.hidden = p.dataset.panel !== t.dataset.tab));
  ({ photos: loadPhotos, printfiles: loadPrintFiles, orders: loadOrders, setup: renderSetup })[t.dataset.tab]?.();
}));

/* ---------- Upload a new photo ---------- */
let logoImg = null;
function loadLogo() {
  if (logoImg) return Promise.resolve(logoImg);
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res((logoImg = i)); i.onerror = () => rej(new Error("Could not load the logo")); i.src = "/img/logo-badge.png"; });
}
function fillCollections() {
  const sel = $("#up-col");
  sel.innerHTML = (me.collections || []).map((c) => `<option value="${esc(c.key)}">${esc(c.title)}</option>`).join("") + `<option value="__new">New collection…</option>`;
}
$("#up-col").addEventListener("change", () => { $("#up-newcol-wrap").hidden = $("#up-col").value !== "__new"; });

let picked = null; // {file, bitmap, w, h}
async function pick(file) {
  $("#up-err").textContent = ""; $("#up-ok").textContent = "";
  if (!file) return;
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) { $("#up-err").textContent = "Please choose a JPG, PNG or WebP file."; return; }
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    picked = { file, bitmap, w: bitmap.width, h: bitmap.height };
    const pv = $("#up-preview"); pv.src = URL.createObjectURL(file); pv.hidden = false;
    $("#up-drop-text").textContent = file.name;
    $("#up-size").textContent = `${bitmap.width} × ${bitmap.height} pixels · largest print ${largest(bitmap.width, bitmap.height)}`;
    if (!$("#up-year").value) $("#up-year").value = new Date(file.lastModified || Date.now()).getFullYear();
    if (!$("#up-title").value) $("#up-title").value = file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
  } catch {
    $("#up-err").textContent = "This file could not be opened. Try exporting it as a JPG.";
  }
}
$("#up-file").addEventListener("change", (e) => pick(e.target.files[0]));
const drop = $("#up-form .drop");
["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
drop.addEventListener("drop", (e) => { const f = e.dataTransfer.files[0]; if (f) pick(f); });

function toBlob(canvas, type, q) { return new Promise((res) => canvas.toBlob(res, type, q)); }
async function webCopy(bitmap, maxL) {
  const s = Math.min(1, maxL / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * s), h = Math.round(bitmap.height * s);
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const ctx = c.getContext("2d"); ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, w, h);
  // EP logo, bottom right, same size and margin as the rest of the site
  const logo = await loadLogo();
  const short = Math.min(w, h), tw = Math.min(w * 0.30, short * 0.42), th = tw * logo.naturalHeight / logo.naturalWidth, m = short * 0.025;
  ctx.drawImage(logo, w - tw - m, h - th - m, tw, th);
  let blob = await toBlob(c, "image/webp", 0.82), ext = "webp";
  if (!blob || blob.type !== "image/webp") { blob = await toBlob(c, "image/jpeg", 0.86); ext = "jpg"; }
  return { blob, ext, w, h, wm: [m / w * 100, m / h * 100, tw / w * 100, th / h * 100] };
}

$("#up-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("#up-err").textContent = ""; $("#up-ok").textContent = "";
  if (!picked) { $("#up-err").textContent = "Choose a photo first."; return; }
  const title = $("#up-title").value.trim(), place = $("#up-place").value.trim();
  const isNew = $("#up-col").value === "__new";
  const btn = $("#up-btn"); btn.disabled = true;
  const prog = $("#up-prog");
  try {
    setProg(prog, 5, "Making web copies with the EP logo…");
    const big = await webCopy(picked.bitmap, 2000), small = await webCopy(picked.bitmap, 800);
    const base = `${slug(title)}-${Date.now().toString(36)}`;
    const ext = (picked.file.name.match(/\.(jpe?g|png|webp)$/i) || [, "jpg"])[1].toLowerCase();
    setProg(prog, 12, "Uploading the full-size original…");
    const orig = await upload(`originals/${base}.${ext}`, picked.file, {
      access: "public", handleUploadUrl: UPLOAD_URL, multipart: picked.file.size > 100e6,
      onUploadProgress: ({ percentage }) => setProg(prog, 12 + percentage * 0.7, `Uploading the full-size original… ${Math.round(percentage)}%`),
    });
    setProg(prog, 85, "Uploading web copies…");
    const [l, s] = await Promise.all([
      upload(`photos/${base}-l.${big.ext}`, big.blob, { access: "public", handleUploadUrl: UPLOAD_URL }),
      upload(`photos/${base}-s.${small.ext}`, small.blob, { access: "public", handleUploadUrl: UPLOAD_URL }),
    ]);
    setProg(prog, 95, "Publishing…");
    const res = await api("photo-add", {
      title, place, year: $("#up-year").value.trim(),
      collection: isNew ? null : $("#up-col").value, newCollection: isNew ? $("#up-newcol").value.trim() : null,
      original: { url: orig.url, w: picked.w, h: picked.h },
      l: { url: l.url, w: big.w, h: big.h }, s: { url: s.url, w: small.w, h: small.h }, wm: big.wm,
    });
    setProg(prog, 100, "Done");
    $("#up-ok").innerHTML = `Published “${esc(res.photo.title)}”. It appears on the site within a minute. <a href="/#shop">View the shop</a>`;
    e.target.reset(); picked = null; $("#up-preview").hidden = true; $("#up-drop-text").textContent = "Choose a photo or drop it here"; $("#up-size").textContent = "";
    $("#up-newcol-wrap").hidden = true;
    me = await api("me"); fillCollections();
  } catch (err) {
    $("#up-err").textContent = err.message || "The upload failed. Please try again.";
  } finally { btn.disabled = false; setTimeout(() => (prog.hidden = true), 1500); }
});

/* ---------- My uploads ---------- */
async function loadPhotos() {
  const box = $("#photos-list"); box.textContent = "Loading…";
  try {
    const { uploads } = await api("photos");
    if (!uploads.length) { box.innerHTML = `<p class="hint">No uploads yet. Photos you add on the Upload tab appear here.</p>`; return; }
    box.innerHTML = uploads.map((p) => `<div class="row-item${p.hidden ? " is-hidden" : ""}"><img src="${esc(p.s.url)}" alt=""><div><b>${esc(p.title)}</b><small>${esc(p.place)} · ${esc(p.collectionTitle || p.collection)} · ${esc(p.year)}</small><small>Largest print ${largest(p.original.w, p.original.h)}</small></div><button class="cta small" data-id="${esc(p.id)}" data-hidden="${p.hidden ? 1 : 0}">${p.hidden ? "Show on site" : "Hide from site"}</button></div>`).join("");
  } catch (e) { box.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
}
$("#photos-list").addEventListener("click", async (e) => {
  const b = e.target.closest("button[data-id]"); if (!b) return;
  b.disabled = true;
  try { await api("photo-update", { id: b.dataset.id, hidden: b.dataset.hidden !== "1" }); await loadPhotos(); }
  catch (err) { alertErr(err); b.disabled = false; }
});
function alertErr(err) { const p = document.createElement("p"); p.className = "err"; p.textContent = err.message; $("#photos-list").prepend(p); }

/* ---------- Print files for existing photos ---------- */
let seed = [];
async function loadPrintFiles() {
  const box = $("#pf-list"); box.textContent = "Loading…";
  try {
    ({ seed } = await api("photos"));
    const have = seed.filter((p) => p.printFile).length;
    $("#pf-summary").textContent = `${have} of ${seed.length} photos have a print file. Photos without one show "Inquire about a print" instead of "Buy a print".`;
    box.innerHTML = seed.map((p) => `<div class="row-item"><img src="/${esc(p.thumb)}" alt=""><div><b>${esc(p.title)}</b><small>${esc(p.stem)}</small></div><span class="${p.printFile ? "ok" : "miss"}">${p.printFile ? "✓ print file" : "missing"}</span></div>`).join("");
  } catch (e) { box.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
}

// Read width/height from a JPEG header without decoding the whole image (honours EXIF rotation).
async function jpegSize(file) {
  const buf = new DataView(await file.slice(0, 512 * 1024).arrayBuffer());
  if (buf.getUint16(0) !== 0xffd8) return null;
  let off = 2, orient = 1, w = 0, h = 0;
  while (off + 4 < buf.byteLength) {
    const marker = buf.getUint16(off), len = buf.getUint16(off + 2);
    if (marker === 0xffe1 && buf.getUint32(off + 4) === 0x45786966) {
      const t = off + 10, le = buf.getUint16(t) === 0x4949;
      const ifd = t + buf.getUint32(t + 4, le), n = buf.getUint16(ifd, le);
      for (let i = 0; i < n; i++) { const e = ifd + 2 + i * 12; if (buf.getUint16(e, le) === 0x0112) orient = buf.getUint16(e + 8, le); }
    }
    if (marker >= 0xffc0 && marker <= 0xffcf && ![0xffc4, 0xffc8, 0xffcc].includes(marker)) { h = buf.getUint16(off + 5); w = buf.getUint16(off + 7); break; }
    off += 2 + len;
  }
  if (!w) return null;
  return orient >= 5 && orient <= 8 ? { w: h, h: w } : { w, h };
}
async function imageSize(file) {
  if (/jpe?g/i.test(file.type)) { const s = await jpegSize(file).catch(() => null); if (s) return s; }
  const b = await createImageBitmap(file, { imageOrientation: "from-image" }); const s = { w: b.width, h: b.height }; b.close(); return s;
}

$("#pf-files").addEventListener("change", async (e) => {
  const files = [...e.target.files]; e.target.value = "";
  if (!files.length) return;
  if (!seed.length) await loadPrintFiles();
  const byStem = new Map(seed.map((p) => [p.stem.toLowerCase(), p]));
  const matched = [], unmatched = [];
  for (const f of files) { const p = byStem.get(f.name.replace(/\.[^.]+$/, "").toLowerCase()); (p ? matched : unmatched).push([f, p]); }
  $("#pf-err").textContent = unmatched.length ? `Not matched to a photo (skipped): ${unmatched.map(([f]) => f.name).slice(0, 12).join(", ")}${unmatched.length > 12 ? "…" : ""}` : "";
  if (!matched.length) return;
  const prog = $("#pf-prog"); let done = 0, failed = 0; const pending = [];
  const flush = async () => { if (!pending.length) return; const batch = pending.splice(0); await api("printfiles", { files: batch }); };
  setProg(prog, 1, `Uploading 0 of ${matched.length}…`);
  const queue = matched.slice();
  async function worker() {
    while (queue.length) {
      const [f, p] = queue.shift();
      try {
        const size = await imageSize(f);
        const ext = (f.name.match(/\.(jpe?g|png)$/i) || [, "jpg"])[1].toLowerCase();
        const r = await upload(`originals/${p.stem.replace(/[^A-Za-z0-9._-]/g, "_")}.${ext}`, f, { access: "public", handleUploadUrl: UPLOAD_URL, multipart: f.size > 100e6 });
        pending.push({ id: p.id, url: r.url, w: size.w, h: size.h, name: f.name });
        if (pending.length >= 10) await flush();
      } catch (err) { failed++; $("#pf-err").textContent = `Some files failed (${failed}). Last error: ${err.message}`; }
      done++; setProg(prog, (done / matched.length) * 100, `Uploading ${done} of ${matched.length}…`);
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  await flush().catch((err) => ($("#pf-err").textContent = err.message));
  setProg(prog, 100, `Finished: ${done - failed} uploaded${failed ? `, ${failed} failed` : ""}.`);
  await loadPrintFiles();
});

/* ---------- Orders ---------- */
const fmt = (cents, cur = "usd") => (cents == null ? "" : (cents / 100).toLocaleString("en-US", { style: "currency", currency: cur.toUpperCase() }));
async function loadOrders() {
  const box = $("#orders-list"); box.textContent = "Loading…";
  try {
    const { orders } = await api("orders");
    if (!orders.length) { box.innerHTML = `<p class="hint">No orders yet.</p>`; return; }
    box.innerHTML = orders.map((o) => {
      const a = o.customer?.address || {};
      const status = o.prodigiOrderId ? `<span class="ok">Sent to Prodigi · ${esc(o.prodigiOrderId)}${o.prodigiMode === "sandbox" ? " (test)" : ""}</span>` : `<span class="miss">Needs attention: ${esc(o.error || "not sent yet")}</span>`;
      return `<div class="row-item order"><div><b>${esc(o.title)}</b><small>${esc(o.productLabel)} · ${esc(o.sizeLabel)}${o.color ? " · " + esc(o.color) + " frame" : ""} · ${fmt(o.amountTotal, o.currency)}${o.livemode ? "" : " · test payment"}</small><small>${esc(o.customer?.name)} · ${esc([a.city, a.state].filter(Boolean).join(", "))} · ${esc(o.customer?.email)}</small><small>${new Date(o.createdAt).toLocaleString()}</small></div>${status}</div>`;
    }).join("");
  } catch (e) { box.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
}
$("#orders-sync").addEventListener("click", async (e) => {
  e.target.disabled = true;
  try { const r = await api("sync-orders", {}); $("#orders-list").insertAdjacentHTML("beforebegin", ""); await loadOrders(); $("#orders-list").insertAdjacentHTML("afterbegin", `<p class="hint">Checked ${r.checked} paid checkouts: ${r.sent} with the print lab${r.problems ? `, ${r.problems} need attention` : ""}.</p>`); }
  catch (err) { $("#orders-list").insertAdjacentHTML("afterbegin", `<p class="err">${esc(err.message)}</p>`); }
  finally { e.target.disabled = false; }
});

/* ---------- Shop setup ---------- */
function renderSetup() {
  const s = me?.status || {};
  const row = (ok, label, how) => `<div class="check ${ok ? "ok" : "miss"}"><b>${ok ? "✓" : "✗"} ${label}</b>${ok ? "" : `<small>${how}</small>`}</div>`;
  $("#setup-status").innerHTML =
    row(s.adminPassword, "Studio password", "Set ADMIN_PASSWORD in Vercel.") +
    row(s.blob, "Photo storage (Vercel Blob)", "Connect a Blob store to the project in Vercel.") +
    row(s.stripe, `Stripe secret key${s.stripeMode ? ` (${s.stripeMode} mode)` : ""}`, "Add STRIPE_SECRET_KEY in Vercel (Stripe Dashboard → Developers → API keys).") +
    row(s.stripeWebhook, "Stripe webhook", "Optional but recommended: add a webhook in Stripe pointing to /api/stripe-webhook and put its signing secret in STRIPE_WEBHOOK_SECRET.") +
    row(s.prodigi, `Prodigi API key${s.prodigiMode ? ` (${s.prodigiMode})` : ""}`, "Add PRODIGI_API_KEY in Vercel (Prodigi dashboard → Settings → API).") +
    `<p class="hint">${s.stripe && s.prodigi && s.blob ? (s.stripeMode === "live" && s.prodigiMode === "live" ? "The shop is live: real payments, real prints." : "The shop is in test mode: use Stripe test cards; no real prints are made.") : "The shop opens once Stripe, Prodigi and photo storage are all connected."}</p>`;
}
$("#check-products").addEventListener("click", async (e) => {
  const box = $("#products-result"); e.target.disabled = true; box.textContent = "Asking Prodigi…";
  try {
    const { results } = await api("check-products", {});
    box.innerHTML = `<table class="tbl"><thead><tr><th>Product</th><th>Size</th><th>Prodigi cost</th><th>Shipping</th><th>Your price</th><th>Profit before tax</th></tr></thead><tbody>${results.map((r) => r.ok
      ? `<tr><td>${esc(r.product)}</td><td>${esc(r.size)}</td><td>$${r.cost?.toFixed(2)}</td><td>$${r.shipping?.toFixed(2)}</td><td>$${r.price.toFixed(2)} + $${r.shippingCharged.toFixed(2)}</td><td>$${(r.price + r.shippingCharged - (r.cost || 0) - (r.shipping || 0)).toFixed(2)}</td></tr>`
      : `<tr class="bad"><td>${esc(r.product)}</td><td>${esc(r.size)}</td><td colspan="4">${esc(r.sku)}: ${esc(r.error)}</td></tr>`).join("")}</tbody></table>`;
  } catch (err) { box.innerHTML = `<p class="err">${esc(err.message)}</p>`; }
  finally { e.target.disabled = false; }
});

boot();

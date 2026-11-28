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
function minLongPx() { return Math.min(...SIZES.map(([, l]) => l)) * MIN_PPI; }
function tooSmall(w, h) { return Math.max(w, h) < minLongPx(); }
function smallWarning(w, h) {
  return `<p class="up-warn">⚠ Too small to sell as a print. This file is ${Math.max(w, h)} px on its long side; the smallest print (8 × 12 in) needs at least ${minLongPx()} px. It will show in the gallery, but visitors won't be able to buy it. To sell it, upload the full-size original from the camera or phone (not a copy saved from a message, email or website).</p>`;
}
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

/* ---------- Upload photos (one or many) ---------- */
let logoImg = null;
function loadLogo() {
  if (logoImg) return Promise.resolve(logoImg);
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res((logoImg = i)); i.onerror = () => rej(new Error("Could not load the logo")); i.src = "/img/logo-badge.png"; });
}
function colOptions(selected) {
  return (me.collections || []).map((c) => `<option value="${esc(c.key)}"${c.key === selected ? " selected" : ""}>${esc(c.title)}</option>`).join("") +
    `<option value="__new"${selected === "__new" ? " selected" : ""}>New collection…</option>`;
}
function fillCollections() {
  const all = $("#up-all-col"); all.innerHTML = colOptions(all.value || (me.collections[0] || {}).key);
  items.forEach((it) => { const sel = it.el.querySelector(".f-col"); const v = sel.value; sel.innerHTML = colOptions(v); });
}
$("#up-all-col").addEventListener("change", () => { $("#up-all-newcol-wrap").hidden = $("#up-all-col").value !== "__new"; });

const items = []; // {k, file, w, h, url, el, state, photo}
let seq = 0, busy = false;
const titleFrom = (name) => name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();

function updateCount() {
  const ready = items.filter((i) => i.state !== "done").length, done = items.length - ready;
  $("#up-actions").hidden = !items.length;
  $("#up-all").hidden = !items.length;
  $("#up-btn").textContent = ready === 1 ? "Upload and publish 1 photo" : `Upload and publish ${ready} photos`;
  $("#up-btn").disabled = busy || !ready;
  $("#up-count").textContent = done ? `${done} published` : "";
  $("#up-drop-text").textContent = items.length ? "Add more photos" : "Choose photos or drop them here";
}
function setStatus(it, text, cls = "") { const p = it.el.querySelector(".up-status"); p.textContent = text; p.className = "up-status " + cls; }

async function addFiles(fileList) {
  $("#up-err").textContent = ""; $("#up-ok").textContent = "";
  const files = [...fileList];
  const bad = files.filter((f) => !/^image\/(jpeg|png|webp)$/.test(f.type));
  if (bad.length) $("#up-err").textContent = `Skipped ${bad.length} file${bad.length > 1 ? "s" : ""} that ${bad.length > 1 ? "aren't" : "isn't a"} JPG, PNG or WebP: ${bad.slice(0, 5).map((f) => f.name).join(", ")}${bad.length > 5 ? "…" : ""}`;
  for (const file of files.filter((f) => !bad.includes(f))) {
    if (items.some((i) => i.file.name === file.name && i.file.size === file.size)) continue;
    let size;
    try { size = await imageSize(file); } catch { $("#up-err").textContent = `${file.name} could not be opened. Try exporting it as a JPG.`; continue; }
    const k = ++seq, url = URL.createObjectURL(file);
    const el = document.createElement("div");
    el.className = "up-item"; el.dataset.k = k;
    const allCol = $("#up-all-col").value || (me.collections[0] || {}).key;
    el.innerHTML = `<img src="${url}" alt="">
      <div class="up-item-body">
        <div class="up-item-head"><b>${esc(file.name)}</b><small>${size.w} × ${size.h} px · largest print ${largest(size.w, size.h)}</small><button type="button" class="up-remove" aria-label="Remove ${esc(file.name)}">×</button></div>
        ${tooSmall(size.w, size.h) ? smallWarning(size.w, size.h) : ""}
        <div class="fields compact">
          <div><label for="t-${k}">Title</label><input id="t-${k}" class="f-title" maxlength="80" value="${esc(titleFrom(file.name))}"></div>
          <div><label for="p-${k}">Place</label><input id="p-${k}" class="f-place" maxlength="80" value="${esc($("#up-all-place").value.trim())}"></div>
          <div><label for="c-${k}">Collection</label><select id="c-${k}" class="f-col">${colOptions(allCol)}</select></div>
          <div class="f-newcol-wrap"${allCol === "__new" ? "" : " hidden"}><label for="n-${k}">New collection name</label><input id="n-${k}" class="f-newcol" maxlength="40" value="${esc($("#up-all-newcol").value.trim())}"></div>
          <div><label for="y-${k}">Year</label><input id="y-${k}" class="f-year" inputmode="numeric" maxlength="4" value="${esc($("#up-all-year").value.trim() || new Date(file.lastModified || Date.now()).getFullYear())}"></div>
        </div>
        <p class="up-status"></p>
      </div>`;
    $("#up-items").appendChild(el);
    items.push({ k, file, w: size.w, h: size.h, url, el, state: "ready" });
  }
  updateCount();
}
$("#up-files").addEventListener("change", (e) => { addFiles(e.target.files); e.target.value = ""; });
const drop = $("#up-form .drop");
["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
drop.addEventListener("drop", (e) => { if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files); });

$("#up-items").addEventListener("change", (e) => {
  if (e.target.classList.contains("f-col")) e.target.closest(".up-item").querySelector(".f-newcol-wrap").hidden = e.target.value !== "__new";
});
$("#up-items").addEventListener("input", (e) => e.target.classList.remove("invalid"));
$("#up-items").addEventListener("click", (e) => {
  const b = e.target.closest(".up-remove"); if (!b || busy) return;
  const el = b.closest(".up-item"), idx = items.findIndex((i) => i.el === el);
  if (idx >= 0) { URL.revokeObjectURL(items[idx].url); items.splice(idx, 1); }
  el.remove(); updateCount();
});
$("#up-apply").addEventListener("click", () => {
  const place = $("#up-all-place").value.trim(), col = $("#up-all-col").value, newcol = $("#up-all-newcol").value.trim(), year = $("#up-all-year").value.trim();
  for (const it of items) {
    if (it.state === "done") continue;
    const q = (c) => it.el.querySelector(c);
    if (place) q(".f-place").value = place;
    q(".f-col").value = col; q(".f-newcol-wrap").hidden = col !== "__new";
    if (col === "__new") q(".f-newcol").value = newcol;
    if (year) q(".f-year").value = year;
    it.el.querySelectorAll(".invalid").forEach((x) => x.classList.remove("invalid"));
  }
});
$("#up-clear").addEventListener("click", () => {
  for (const it of items.filter((i) => i.state === "done")) { URL.revokeObjectURL(it.url); it.el.remove(); items.splice(items.indexOf(it), 1); }
  $("#up-ok").textContent = ""; updateCount();
});
window.addEventListener("beforeunload", (e) => { if (busy) { e.preventDefault(); e.returnValue = ""; } });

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

function readFields(it) {
  const q = (c) => it.el.querySelector(c);
  const f = { title: q(".f-title").value.trim(), place: q(".f-place").value.trim(), col: q(".f-col").value, newcol: q(".f-newcol").value.trim(), year: q(".f-year").value.trim() };
  const bad = [];
  if (!f.title) bad.push(".f-title");
  if (!f.place) bad.push(".f-place");
  if (f.col === "__new" && !f.newcol) bad.push(".f-newcol");
  if (f.year && !/^\d{4}$/.test(f.year)) bad.push(".f-year");
  bad.forEach((c) => q(c).classList.add("invalid"));
  return bad.length ? null : f;
}

async function processOne(it, f, onPct) {
  const bitmap = await createImageBitmap(it.file, { imageOrientation: "from-image" });
  let big, small;
  try { big = await webCopy(bitmap, 2000); small = await webCopy(bitmap, 800); }
  finally { bitmap.close && bitmap.close(); }
  const base = `${slug(f.title)}-${Date.now().toString(36)}`;
  const ext = (it.file.name.match(/\.(jpe?g|png|webp)$/i) || [, "jpg"])[1].toLowerCase();
  const orig = await upload(`originals/${base}.${ext}`, it.file, {
    access: "public", handleUploadUrl: UPLOAD_URL, multipart: it.file.size > 100e6,
    onUploadProgress: ({ percentage }) => onPct(percentage),
  });
  const [l, s] = await Promise.all([
    upload(`photos/${base}-l.${big.ext}`, big.blob, { access: "public", handleUploadUrl: UPLOAD_URL }),
    upload(`photos/${base}-s.${small.ext}`, small.blob, { access: "public", handleUploadUrl: UPLOAD_URL }),
  ]);
  return {
    title: f.title, place: f.place, year: f.year,
    collection: f.col === "__new" ? null : f.col, newCollection: f.col === "__new" ? f.newcol : null,
    original: { url: orig.url, w: it.w, h: it.h },
    l: { url: l.url, w: big.w, h: big.h }, s: { url: s.url, w: small.w, h: small.h }, wm: big.wm,
  };
}

$("#up-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (busy) return;
  $("#up-err").textContent = ""; $("#up-ok").textContent = "";
  const todo = items.filter((i) => i.state !== "done");
  if (!todo.length) { $("#up-err").textContent = "Choose photos first."; return; }
  const fields = new Map();
  for (const it of todo) { const f = readFields(it); if (f) fields.set(it, f); }
  if (fields.size !== todo.length) { $("#up-err").textContent = "Some photos are missing a title, place or collection name (marked in red)."; const first = $(".up-item .invalid"); if (first) first.focus(); return; }

  busy = true; updateCount();
  const prog = $("#up-prog");
  let n = 0, published = 0, failed = 0;
  const pending = []; // [{it, payload}]
  async function save() {
    if (!pending.length) return;
    const batch = pending.splice(0);
    try {
      const r = await api("photos-add", { photos: batch.map((b) => b.payload) });
      r.results.forEach((res, i) => {
        const it = batch[i].it;
        if (res.ok) { it.state = "done"; it.photo = res.photo; published++; setStatus(it, "✓ Published", "ok"); it.el.classList.add("done"); it.el.querySelectorAll("input,select,.up-remove").forEach((x) => (x.disabled = true)); }
        else { it.state = "error"; failed++; setStatus(it, "✗ " + res.error, "err"); }
      });
    } catch (err) {
      batch.forEach(({ it }) => { it.state = "error"; failed++; setStatus(it, "✗ Not saved: " + err.message, "err"); });
    }
  }
  for (const it of todo) {
    n++;
    const f = fields.get(it);
    it.state = "uploading";
    it.el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    const base = ((n - 1) / todo.length) * 100;
    setProg(prog, base + 1, `Photo ${n} of ${todo.length}: making web copies…`);
    setStatus(it, "Making web copies with the EP logo…");
    try {
      const payload = await processOne(it, f, (pct) => {
        setStatus(it, `Uploading… ${Math.round(pct)}%`);
        setProg(prog, base + (pct / 100) * (90 / todo.length), `Photo ${n} of ${todo.length}: uploading ${Math.round(pct)}%`);
      });
      setStatus(it, "Uploaded, publishing…");
      pending.push({ it, payload });
      if (pending.length >= 5) await save();
    } catch (err) {
      it.state = "error"; failed++;
      setStatus(it, "✗ " + (err.message || "Upload failed"), "err");
    }
  }
  setProg(prog, 97, "Publishing…");
  await save();
  setProg(prog, 100, `Done: ${published} published${failed ? `, ${failed} need attention` : ""}.`);
  busy = false; updateCount();
  const small = items.filter((i) => i.state === "done" && tooSmall(i.w, i.h)).length;
  if (published) $("#up-ok").innerHTML = `Published ${published} photo${published > 1 ? "s" : ""}. ${published > 1 ? "They appear" : "It appears"} on the site within a minute.${small ? ` <b>${small} ${small > 1 ? "are" : "is"} too small to sell as a print</b> (marked above); upload the full-size original${small > 1 ? "s" : ""} to sell ${small > 1 ? "them" : "it"}.` : ""} <a href="/#shop">View the shop</a>`;
  if (failed) $("#up-err").textContent = `${failed} photo${failed > 1 ? "s" : ""} did not upload. Fix anything marked in red and press Upload again; published photos won't be sent twice.`;
  try { me = await api("me"); fillCollections(); } catch {}
  setTimeout(() => (prog.hidden = true), 2500);
});

/* ---------- All photos: remove, put back, delete ---------- */
let allPhotos = [];
const selected = new Set();
const colTitle = (key) => ((me.collections || []).find((c) => c.key === key) || {}).title || key;

async function loadPhotos() {
  const box = $("#photos-list");
  if (!allPhotos.length) box.innerHTML = `<p class="hint">Loading…</p>`;
  try {
    const { uploads, seed } = await api("photos");
    allPhotos = [
      ...uploads.map((u) => ({ id: u.id, title: u.title, place: u.place, year: u.year, colKey: u.collection, col: u.collectionTitle || colTitle(u.collection), thumb: u.s.url, uploaded: true, hidden: !!u.hidden, print: largest(u.original.w, u.original.h) })),
      ...seed.map((p) => ({ id: p.id, title: p.title, place: p.place, year: p.year, colKey: p.collection, col: colTitle(p.collection), thumb: "/" + p.thumb, uploaded: false, hidden: !!p.hidden, print: p.printFile ? largest(p.printFile.w, p.printFile.h) : null })),
    ];
    const known = new Set(allPhotos.map((p) => p.id));
    [...selected].forEach((id) => { if (!known.has(id)) selected.delete(id); });
    const cols = [...new Map(allPhotos.map((p) => [p.colKey, p.col])).entries()];
    const cs = $("#ph-col"), keep = cs.value;
    cs.innerHTML = `<option value="">All collections</option>` + cols.map(([k, t]) => `<option value="${esc(k)}">${esc(t)}</option>`).join("");
    cs.value = cols.some(([k]) => k === keep) ? keep : "";
    renderPhotos();
  } catch (e) { box.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
}
function shownPhotos() {
  const q = $("#ph-search").value.trim().toLowerCase(), col = $("#ph-col").value, show = $("#ph-show").value;
  return allPhotos.filter((p) =>
    (!q || (p.title + " " + p.place).toLowerCase().includes(q)) &&
    (!col || p.colKey === col) &&
    (show === "all" || (show === "on" && !p.hidden) || (show === "off" && p.hidden) || (show === "up" && p.uploaded)));
}
function renderPhotos() {
  const list = shownPhotos();
  const on = allPhotos.filter((p) => !p.hidden).length;
  $("#photos-list").innerHTML = list.length ? list.map((p) => `
    <div class="ph-card${p.hidden ? " is-hidden" : ""}${selected.has(p.id) ? " sel" : ""}" data-id="${esc(p.id)}">
      <label class="ph-pick"><input type="checkbox" ${selected.has(p.id) ? "checked" : ""} aria-label="Select ${esc(p.title)}"><img src="${esc(p.thumb)}" alt="" loading="lazy"></label>
      <div class="ph-info">
        <b>${esc(p.title)}</b>
        <small>${esc(p.col)} · ${esc(p.place)} · ${esc(p.year)}</small>
        <small><span class="badge ${p.hidden ? "off" : "on"}">${p.hidden ? "Removed" : "On site"}</span> ${p.uploaded ? "Uploaded here" : "Original set"}${p.print && p.print !== "too small to print" ? ` · prints up to ${esc(p.print)}` : ""}</small>
        ${p.print === "too small to print" ? `<small class="ph-warn"><span class="badge warn">Can't be sold as a print</span> File is too small. Upload the full-size original to sell it.</small>` : ""}
      </div>
      <div class="ph-acts">
        <button type="button" class="cta small" data-one="${p.hidden ? "show" : "hide"}">${p.hidden ? "Put back" : "Remove"}</button>
        ${p.uploaded ? `<button type="button" class="cta small danger" data-one="delete">Delete</button>` : ""}
      </div>
    </div>`).join("") : `<p class="hint">No photos match.</p>`;
  $("#ph-all").checked = list.length > 0 && list.every((p) => selected.has(p.id));
  updateBulk(on);
}
function updateBulk(onCount) {
  const sel = allPhotos.filter((p) => selected.has(p.id));
  $("#ph-selcount").textContent = `${sel.length} selected · ${onCount ?? allPhotos.filter((p) => !p.hidden).length} of ${allPhotos.length} on site`;
  document.querySelector('[data-bulk="hide"]').disabled = !sel.some((p) => !p.hidden);
  document.querySelector('[data-bulk="show"]').disabled = !sel.some((p) => p.hidden);
  document.querySelector('[data-bulk="delete"]').disabled = !sel.some((p) => p.uploaded);
}
["input", "change"].forEach((ev) => ["#ph-search", "#ph-col", "#ph-show"].forEach((id) => $(id).addEventListener(ev, renderPhotos)));
$("#ph-all").addEventListener("change", (e) => {
  shownPhotos().forEach((p) => (e.target.checked ? selected.add(p.id) : selected.delete(p.id)));
  renderPhotos();
});
$("#photos-list").addEventListener("change", (e) => {
  if (e.target.type !== "checkbox") return;
  const id = e.target.closest(".ph-card").dataset.id;
  e.target.checked ? selected.add(id) : selected.delete(id);
  e.target.closest(".ph-card").classList.toggle("sel", e.target.checked);
  $("#ph-all").checked = shownPhotos().every((p) => selected.has(p.id));
  updateBulk();
});
$("#photos-list").addEventListener("click", (e) => {
  const b = e.target.closest("[data-one]"); if (!b) return;
  askOrRun([b.closest(".ph-card").dataset.id], b.dataset.one);
});
document.querySelectorAll("[data-bulk]").forEach((b) => b.addEventListener("click", () => {
  const mode = b.dataset.bulk;
  const ids = allPhotos.filter((p) => selected.has(p.id) && (mode === "hide" ? !p.hidden : mode === "show" ? p.hidden : p.uploaded)).map((p) => p.id);
  askOrRun(ids, mode);
}));

let pendingDelete = null;
function askOrRun(ids, mode) {
  $("#ph-msg").textContent = ""; $("#ph-err").textContent = "";
  if (!ids.length) return;
  if (mode !== "delete") return runRemove(ids, mode);
  const skippedSeed = allPhotos.filter((p) => selected.has(p.id) && !p.uploaded).length;
  pendingDelete = ids;
  const what = ids.length === 1 ? `“${allPhotos.find((p) => p.id === ids[0]).title}”` : `${ids.length} photos`;
  $("#ph-confirm-text").textContent = `Delete ${what} forever? ${ids.length > 1 ? "Their" : "Its"} files, including the full-size original used for prints, will be deleted. This can't be undone.` +
    (skippedSeed ? ` ${skippedSeed} selected photo${skippedSeed > 1 ? "s are" : " is"} from the original set and will stay; those can only be removed from the site.` : "");
  $("#ph-confirm").hidden = false;
  $("#ph-no").focus();
}
$("#ph-no").addEventListener("click", () => { pendingDelete = null; $("#ph-confirm").hidden = true; });
$("#ph-yes").addEventListener("click", () => { const ids = pendingDelete; pendingDelete = null; $("#ph-confirm").hidden = true; if (ids) runRemove(ids, "delete"); });

async function runRemove(ids, mode) {
  const btns = document.querySelectorAll("[data-bulk], [data-one], #ph-yes");
  btns.forEach((b) => (b.disabled = true));
  try {
    const r = await api("photos-remove", { ids, mode });
    const n = mode === "delete" ? r.deleted : r.changed;
    const word = { hide: "removed from the site", show: "put back on the site", delete: "deleted forever" }[mode];
    $("#ph-msg").textContent = `${n} photo${n === 1 ? "" : "s"} ${word}.${mode !== "delete" ? " The site updates within a minute." : ""}${r.skipped ? ` ${r.skipped} from the original set were skipped (they can be removed, not deleted).` : ""}`;
    if (mode === "delete") ids.forEach((id) => selected.delete(id));
  } catch (err) { $("#ph-err").textContent = err.message; }
  $("#ph-yes").disabled = false;
  await loadPhotos();
}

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
      const status = o.labOrderId ? `<span class="ok">Sent to FinerWorks · ${esc(o.labOrderId)}${o.labMode === "test" ? " (test order, not printed)" : ""}</span>` : `<span class="miss">Needs attention: ${esc(o.error || "not sent yet")}</span>`;
      return `<div class="row-item order"><div>${(o.items && o.items.length ? o.items : [{ title: o.title, productLabel: o.productLabel, sizeLabel: o.sizeLabel, colorLabel: o.color, qty: 1 }]).map((i) => `<b>${i.qty > 1 ? i.qty + " × " : ""}${esc(i.title)}</b><small>${esc(i.productLabel)} · ${esc(i.sizeLabel)}${i.colorLabel ? " · " + esc(i.colorLabel) + " frame" : ""}</small>`).join("")}<small>Paid ${fmt(o.amountTotal, o.currency)}${o.livemode ? "" : " · test payment"}</small><small>${esc(o.customer?.name)} · ${esc([a.city, a.state].filter(Boolean).join(", "))} · ${esc(o.customer?.email)}</small><small>${new Date(o.createdAt).toLocaleString()}</small></div>${status}</div>`;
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
    row(s.lab, `FinerWorks API keys${s.labMode ? ` (${s.labMode} orders)` : ""}`, "Add FINERWORKS_WEB_API_KEY and FINERWORKS_APP_KEY in Vercel (FinerWorks → My Account → API / Connections). Orders stay in test mode until FINERWORKS_LIVE is set to true.") +
    (s.stripeMode === "live" && s.labMode === "test" ? `<p class="err">The shop is closed: Stripe has a live key but FinerWorks is in test mode, so customers would pay for prints that never get made. Add FINERWORKS_LIVE = true in Vercel (after switching the FinerWorks app key to live), or use a Stripe test key.</p>` :
    `<p class="hint">${s.stripe && s.lab && s.blob ? (s.stripeMode === "live" && s.labMode === "live" ? "The shop is live: real payments, real prints." : "The shop is in test mode: use Stripe test cards; FinerWorks receives test orders and prints nothing.") : "The shop opens once Stripe, FinerWorks and photo storage are all connected."}</p>`);
}
$("#check-products").addEventListener("click", async (e) => {
  const box = $("#products-result"); e.target.disabled = true; box.textContent = "Asking FinerWorks…";
  try {
    const { results, note } = await api("check-products", {});
    box.innerHTML = `<table class="tbl"><thead><tr><th>Product</th><th>Size</th><th>FinerWorks cost</th><th>Customer pays</th><th>Profit before lab shipping</th></tr></thead><tbody>${results.map((r) => r.ok
      ? `<tr><td>${esc(r.product)}</td><td>${esc(r.size)}</td><td>$${r.cost.toFixed(2)}</td><td>$${r.price.toFixed(2)} + $${r.shippingCharged.toFixed(2)} shipping</td><td>$${(r.price + r.shippingCharged - r.cost).toFixed(2)}</td></tr>`
      : `<tr class="bad"><td>${esc(r.product)}</td><td>${esc(r.size)}</td><td colspan="3">${esc(r.sku)}: ${esc(r.error)}</td></tr>`).join("")}</tbody></table>${note ? `<p class="hint">${esc(note)}</p>` : ""}`;
  } catch (err) { box.innerHTML = `<p class="err">${esc(err.message)}</p>`; }
  finally { e.target.disabled = false; }
});

boot();

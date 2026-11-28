(function () {
  function wm(el) { return ((el && el.dataset.wm) || "").split(",").map(Number); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function money(cents) { return "$" + (cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 }); }
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* Header: solid background once the page scrolls (always solid on pages without a hero) */
  var head = document.querySelector(".site-head");
  var hasHero = !!document.querySelector(".hero");
  function onScroll() { if (head) head.classList.toggle("solid", !hasHero || window.scrollY > 40); }
  onScroll(); window.addEventListener("scroll", onScroll, { passive: true });

  /* Mobile menu */
  var btn = document.querySelector(".menu-btn");
  if (btn) btn.addEventListener("click", function () {
    var open = document.body.classList.toggle("menu-open");
    btn.setAttribute("aria-expanded", open ? "true" : "false");
  });

  /* Hero slideshow */
  var slides = Array.prototype.slice.call(document.querySelectorAll(".hero figure"));
  var dots = Array.prototype.slice.call(document.querySelectorAll(".hero-dots button"));
  var cap = document.querySelector(".hero-cap");
  var cur = 0, timer = null;
  function show(i) {
    if (!slides.length) return;
    slides[cur].classList.remove("on"); if (dots[cur]) dots[cur].setAttribute("aria-current", "false");
    cur = (i + slides.length) % slides.length;
    var img = slides[cur].querySelector("img");
    if (img && img.dataset.src) { img.src = img.dataset.src; img.removeAttribute("data-src"); }
    slides[cur].classList.add("on"); if (dots[cur]) dots[cur].setAttribute("aria-current", "true");
    if (cap) cap.textContent = slides[cur].dataset.cap || "";
  }
  function start() { if (reduce || slides.length < 2) return; clearInterval(timer); timer = setInterval(function () { show(cur + 1); }, 6500); }
  dots.forEach(function (d) { d.addEventListener("click", function () { show(dots.indexOf(d)); start(); }); });
  function placeHero() {
    slides.forEach(function (f) {
      var a = f.querySelector(".wm-link"), b = wm(f); if (!a || b.length < 4) return;
      var iw = +f.dataset.iw, ih = +f.dataset.ih, s = Math.max(f.clientWidth / iw, f.clientHeight / ih);
      a.style.right = (b[0] / 100 * iw * s) + "px"; a.style.bottom = (b[1] / 100 * ih * s) + "px";
      a.style.width = (b[2] / 100 * iw * s) + "px"; a.style.height = (b[3] / 100 * ih * s) + "px";
    });
  }
  if (slides.length) { show(0); start(); placeHero(); window.addEventListener("resize", placeHero); }

  if (!document.querySelector(".grid")) return;

  /* ---------- Shop data ---------- */
  var shop = null; // filled from /api/shop
  var igHref = (document.querySelector(".nav-ig a") || {}).href || "";
  var igLabel = ((document.querySelector(".nav-ig span") || {}).textContent) || "";

  function figureHtml(p) {
    var r = (p.s.w / p.s.h).toFixed(4), b = p.wm || [];
    var wmStyle = b.length === 4 ? ' style="right:' + b[0] + "%;bottom:" + b[1] + "%;width:" + b[2] + "%;height:" + b[3] + '%"' : "";
    return '<figure style="--r:' + r + '" data-full="' + esc(p.l.url) + '" data-title="' + esc(p.title) + '" data-place="' + esc(p.place) +
      '" data-year="' + esc(p.year) + '" data-exif="" data-wm="' + esc(b.join(",")) + '" data-id="' + esc(p.id) + '" data-col="' + esc(p.collection) +
      '" data-ml="' + esc(p.ml) + '" class="is-new"><a href="' + esc(p.l.url) + '" aria-label="Open ' + esc(p.title) + '"><img src="' + esc(p.s.url) +
      '" alt="' + esc(p.title + ", " + p.place) + '" loading="lazy" decoding="async" width="' + p.s.w + '" height="' + p.s.h + '"></a>' +
      "<figcaption>" + esc(p.title) + "<small>" + esc(p.place) + " · " + esc(p.year) + "</small></figcaption>" +
      (igHref ? '<a class="wm-link" href="' + esc(igHref) + '" target="_blank" rel="noopener" title="Instagram ' + esc(igLabel) + '" aria-label="Instagram ' + esc(igLabel) + '"' + wmStyle + "></a>" : "") +
      "</figure>";
  }

  function printLong(f) {
    var id = f.dataset.id, ps = shop && shop.printSizes && shop.printSizes[id];
    return ps ? Math.max(ps[0], ps[1]) : +f.dataset.ml || 0;
  }
  function allowed(f) {
    var L = printLong(f);
    return shop.sizes.filter(function (s) { return L / s.long >= shop.minPpi; }).map(function (s) { return s.code; });
  }
  function canBuy(f) { return !!(shop && shop.enabled && f && shop.printable.indexOf(f.dataset.id) >= 0 && allowed(f).length); }
  function fromPrice() {
    var min = Infinity;
    Object.keys(shop.products).forEach(function (k) { Object.keys(shop.products[k].prices).forEach(function (s) { min = Math.min(min, shop.products[k].prices[s]); }); });
    return min;
  }

  function applyShop() {
    // Photos Sultan removed from the site in the studio
    var hidden = shop.hidden || [];
    if (hidden.length) {
      document.querySelectorAll(".grid figure").forEach(function (f) { if (hidden.indexOf(f.dataset.id) >= 0) f.remove(); });
      var removed = false;
      for (var i = slides.length - 1; i >= 0; i--) {
        if (slides.length > 1 && hidden.indexOf(slides[i].dataset.id) >= 0) {
          slides[i].remove(); slides.splice(i, 1);
          if (dots[i]) { dots[i].remove(); dots.splice(i, 1); }
          removed = true;
        }
      }
      if (removed) {
        slides.forEach(function (sl) { sl.classList.remove("on"); });
        dots.forEach(function (d) { d.setAttribute("aria-current", "false"); });
        cur = 0; show(0); placeHero();
      }
    }
    // New photos from the studio page
    var shopGrid = document.getElementById("shop-grid");
    var colGrid = document.querySelector(".grid[data-collection]");
    var chips = document.querySelector(".chips");
    (shop.uploads || []).slice().reverse().forEach(function (p) {
      if (document.querySelector('.grid figure[data-id="' + p.id + '"]')) return;
      if (shopGrid) shopGrid.insertAdjacentHTML("afterbegin", figureHtml(p));
      if (colGrid && colGrid.dataset.collection === p.collection) colGrid.insertAdjacentHTML("afterbegin", figureHtml(p));
      if (chips && !chips.querySelector('[data-filter="' + p.collection + '"]')) {
        chips.insertAdjacentHTML("beforeend", '<button type="button" class="chip" data-filter="' + esc(p.collection) + '" aria-pressed="false">' + esc(p.collectionTitle) + "</button>");
      }
    });
    var note = document.querySelector(".shop-note");
    if (note && !shop.enabled) note.textContent = "Online ordering opens soon. Until then, open any photo and choose Inquire about a print to order by email.";
    // Keep photo counts right after removals and uploads
    var colCount = document.querySelector(".col-count");
    if (colCount && colGrid) colCount.textContent = colGrid.querySelectorAll("figure").length;
    if (shopGrid) document.querySelectorAll(".tile[data-col]").forEach(function (t) {
      var n = shopGrid.querySelectorAll('figure[data-col="' + t.dataset.col + '"]').length;
      var c = t.querySelector(".count"); if (c) c.textContent = String(n).padStart(2, "0") + " photographs · " + t.dataset.years;
    });
    // "Prints from $…" on photos that can be ordered
    if (shop.enabled) {
      var from = money(fromPrice());
      document.querySelectorAll(".grid figure").forEach(function (f) {
        if (canBuy(f) && !f.querySelector(".price-tag")) {
          var fc = f.querySelector("figcaption");
          if (fc) fc.insertAdjacentHTML("beforeend", '<span class="price-tag">Prints from ' + from + "</span>");
        }
      });
      if (shop.testMode && !document.querySelector(".test-banner")) {
        document.body.insertAdjacentHTML("afterbegin", '<div class="test-banner" role="note">Shop test mode: checkout uses test cards and no real prints are made.</div>');
      }
    }
  }

  fetch("/api/shop", { headers: { accept: "application/json" } })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (d) { if (d) { shop = d; applyShop(); if (!lb.hidden) render(); if (window.__sspCartReady) window.__sspCartReady(); } })
    .catch(function () {});

  /* ---------- Collection filter on the home page ---------- */
  var chipsEl = document.querySelector(".chips");
  if (chipsEl) chipsEl.addEventListener("click", function (e) {
    var c = e.target.closest(".chip"); if (!c) return;
    chipsEl.querySelectorAll(".chip").forEach(function (x) { x.setAttribute("aria-pressed", x === c ? "true" : "false"); });
    var f = c.dataset.filter;
    document.querySelectorAll("#shop-grid figure").forEach(function (fig) { fig.hidden = f !== "all" && fig.dataset.col !== f; });
  });

  /* ---------- Lightbox ---------- */
  var lb = document.createElement("div");
  lb.className = "lb"; lb.setAttribute("role", "dialog"); lb.setAttribute("aria-modal", "true"); lb.setAttribute("aria-label", "Photo viewer"); lb.hidden = true;
  var arrow = function (d) { return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + d + '"/></svg>'; };
  lb.innerHTML =
    '<div class="lb-top"><span class="lb-count"></span><button type="button" class="lb-close">Close</button></div>' +
    '<div class="lb-stage"><img alt=""><button type="button" class="lb-nav lb-prev" aria-label="Previous photo">' + arrow("M15 4 7 12l8 8") + '</button>' +
    '<button type="button" class="lb-nav lb-next" aria-label="Next photo">' + arrow("M9 4l8 8-8 8") + '</button></div>' +
    '<div class="lb-bottom"><div class="lb-cap"><h3></h3><p></p><span class="lb-exif"></span></div><div class="lb-actions"><a class="lb-ig" target="_blank" rel="noopener"></a><button type="button" class="lb-buy" hidden>Buy a print</button><span class="lb-note" hidden>Not available as a print: this file is too small for a sharp print.</span><a class="lb-print" href="about.html#prints">Inquire about a print</a></div></div>' +
    '<aside class="buy" role="dialog" aria-modal="true" aria-labelledby="buy-h" hidden></aside>';
  document.body.appendChild(lb);
  var igSrc = document.querySelector(".nav-ig a");
  var lbIg = lb.querySelector(".lb-ig");
  if (igSrc) { lbIg.href = igSrc.href; lbIg.innerHTML = igSrc.querySelector("svg").outerHTML + "<span>" + igSrc.querySelector("span").textContent + "</span>"; lbIg.setAttribute("aria-label", "Instagram " + igSrc.querySelector("span").textContent); } else { lbIg.remove(); }
  var lbImg = lb.querySelector(".lb-stage img"), lbBuy = lb.querySelector(".lb-buy"), lbPrint = lb.querySelector(".lb-print"), buyEl = lb.querySelector(".buy"), lbNote = lb.querySelector(".lb-note");
  var items = [], idx = 0, lastFocus = null;
  var lbWm = document.createElement("a"); lbWm.className = "wm-link";
  if (igHref) { lbWm.href = igHref; lbWm.target = "_blank"; lbWm.rel = "noopener"; lbWm.title = "Instagram " + igLabel; lbWm.setAttribute("aria-label", "Instagram " + igLabel); lb.querySelector(".lb-stage").appendChild(lbWm); }
  function placeLbWm() {
    var b = wm(items[idx]); if (!igHref || b.length < 4 || !lbImg.offsetWidth) { lbWm.style.width = "0"; return; }
    var w = lbImg.offsetWidth, h = lbImg.offsetHeight;
    lbWm.style.left = (lbImg.offsetLeft + w * (1 - (b[0] + b[2]) / 100)) + "px";
    lbWm.style.top = (lbImg.offsetTop + h * (1 - (b[1] + b[3]) / 100)) + "px";
    lbWm.style.width = (w * b[2] / 100) + "px"; lbWm.style.height = (h * b[3] / 100) + "px";
  }
  window.addEventListener("resize", placeLbWm);
  function render() {
    var f = items[idx]; if (!f) return; var d = f.dataset;
    lbImg.classList.add("loading");
    lbImg.onload = function () { lbImg.classList.remove("loading"); placeLbWm(); };
    lbImg.src = d.full; lbImg.alt = d.title + ", " + d.place;
    lb.querySelector("h3").textContent = d.title;
    lb.querySelector(".lb-cap p").textContent = d.place + " · " + d.year;
    lb.querySelector(".lb-exif").textContent = d.exif || "";
    lb.querySelector(".lb-count").textContent = String(idx + 1).padStart(2, "0") + " / " + String(items.length).padStart(2, "0");
    var buyable = canBuy(f);
    var tooSmall = !buyable && !!(shop && shop.enabled && shop.printable.indexOf(f.dataset.id) >= 0 && !allowed(f).length);
    lbBuy.hidden = !buyable; lbPrint.hidden = buyable; lbNote.hidden = !tooSmall;
    if (shop && shop.enabled) lbBuy.textContent = "Buy a print · from " + money(fromPrice());
    [items[idx + 1], items[idx - 1]].forEach(function (n) { if (n) { var p = new Image(); p.src = n.dataset.full; } });
  }
  function open(fig) {
    var grid = fig.closest(".grid");
    items = Array.prototype.slice.call(grid.querySelectorAll("figure")).filter(function (x) { return !x.hidden; });
    lastFocus = document.activeElement; idx = Math.max(0, items.indexOf(fig)); lb.hidden = false; render();
    requestAnimationFrame(function () { lb.classList.add("open"); });
    document.documentElement.style.overflow = "hidden"; lb.querySelector(".lb-close").focus();
  }
  function close() { closeBuy(); lb.classList.remove("open"); document.documentElement.style.overflow = ""; setTimeout(function () { lb.hidden = true; }, 300); if (lastFocus) lastFocus.focus(); }
  function step(n) { if (!buyEl.hidden) return; idx = (idx + n + items.length) % items.length; render(); }
  document.addEventListener("click", function (e) {
    var a = e.target.closest(".grid figure > a:first-child"); if (!a) return;
    e.preventDefault(); open(a.parentElement);
  });
  lb.querySelector(".lb-close").addEventListener("click", close);
  lb.querySelector(".lb-prev").addEventListener("click", function () { step(-1); });
  lb.querySelector(".lb-next").addEventListener("click", function () { step(1); });
  lb.querySelector(".lb-stage").addEventListener("click", function (e) { if (e.target === this) close(); });
  document.addEventListener("keydown", function (e) {
    if (lb.hidden) return;
    if (e.key === "Escape") { if (!buyEl.hidden) closeBuy(); else close(); }
    else if (e.key === "ArrowRight") step(1); else if (e.key === "ArrowLeft") step(-1);
  });
  var x0 = null;
  lb.addEventListener("touchstart", function (e) { x0 = e.touches[0].clientX; }, { passive: true });
  lb.addEventListener("touchend", function (e) { if (x0 === null) return; var dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 45) step(dx < 0 ? 1 : -1); x0 = null; });

  /* ---------- Buy a print ---------- */
  var sel = { product: "paper", size: null, color: null };
  function openBuy() {
    var f = items[idx]; if (!canBuy(f)) return;
    var ok = allowed(f);
    if (!sel.size || ok.indexOf(sel.size) < 0) sel.size = ok.indexOf("12X18") >= 0 ? "12X18" : ok[0];
    renderBuy(); buyEl.hidden = false; lb.classList.add("buying");
    var first = buyEl.querySelector("input:checked"); if (first) first.focus();
  }
  function closeBuy() { buyEl.hidden = true; lb.classList.remove("buying"); }
  function renderBuy(err) {
    var f = items[idx], ok = allowed(f), P = shop.products, prod = P[sel.product];
    if (prod.colors && !sel.color) sel.color = prod.colors[0].id;
    var html = '<button type="button" class="buy-close" aria-label="Close">×</button>' +
      '<span class="eyebrow">Buy a print</span><h3 id="buy-h">' + esc(f.dataset.title) + '</h3><p class="buy-place">' + esc(f.dataset.place) + "</p>" +
      '<fieldset><legend>Print</legend><div class="opts">' +
      Object.keys(P).map(function (k) {
        var min = Math.min.apply(null, ok.map(function (s) { return P[k].prices[s]; }));
        return '<label class="opt"><input type="radio" name="b-product" value="' + k + '"' + (sel.product === k ? " checked" : "") + '><span><b>' + esc(P[k].label) + "</b><small>" + esc(P[k].blurb) + "</small><em>from " + money(min) + "</em></span></label>";
      }).join("") + "</div></fieldset>" +
      '<fieldset><legend>Size</legend><div class="sizes-pick">' +
      shop.sizes.map(function (s) {
        var can = ok.indexOf(s.code) >= 0;
        return '<label class="size' + (can ? "" : " off") + '"><input type="radio" name="b-size" value="' + s.code + '"' + (sel.size === s.code ? " checked" : "") + (can ? "" : " disabled") + "><span>" + esc(s.label) + "<em>" + (can ? money(prod.prices[s.code]) : "too large for this file") + "</em></span></label>";
      }).join("") + "</div></fieldset>" +
      (prod.colors ? '<fieldset><legend>Frame</legend><div class="swatches">' + prod.colors.map(function (c) {
        return '<label class="swatch"><input type="radio" name="b-color" value="' + c.id + '"' + (sel.color === c.id ? " checked" : "") + '><span class="sw sw-' + c.id + '" aria-hidden="true"></span><span>' + esc(c.label) + "</span></label>";
      }).join("") + "</div></fieldset>" : "");
    var price = prod.prices[sel.size];
    html += '<dl class="buy-sum"><div class="tot"><dt>Print</dt><dd>' + money(price) + "</dd></div></dl>" +
      '<button type="button" class="cta buy-go">Add to cart</button>' +
      '<p class="buy-fine">Add as many prints as you like, then check out once. Shipping (US) starts at ' + money(shop.products.paper.shipping) + " and is shown in the cart.</p>" +
      '<p class="err" role="alert">' + (err ? esc(err) : "") + "</p>";
    buyEl.innerHTML = html;
  }
  function renderAdded(line) {
    var n = cartCount();
    buyEl.innerHTML = '<button type="button" class="buy-close" aria-label="Close">×</button>' +
      '<span class="eyebrow">Added to your cart</span><h3 id="buy-h">' + esc(line.title) + "</h3>" +
      '<p class="buy-place">' + esc(lineDesc(line)) + "</p>" +
      '<p class="buy-fine">Your cart has ' + n + " print" + (n > 1 ? "s" : "") + ".</p>" +
      '<button type="button" class="cta buy-go buy-view">View cart and check out</button>' +
      '<button type="button" class="cta ghost buy-more">Keep browsing</button>';
    var v = buyEl.querySelector(".buy-view"); if (v) v.focus();
  }
  lbBuy.addEventListener("click", openBuy);
  buyEl.addEventListener("change", function (e) {
    var t = e.target;
    if (t.name === "b-product") { sel.product = t.value; sel.color = null; }
    if (t.name === "b-size") sel.size = t.value;
    if (t.name === "b-color") sel.color = t.value;
    renderBuy();
    var again = buyEl.querySelector('input[name="' + t.name + '"]:checked'); if (again) again.focus();
  });
  buyEl.addEventListener("click", function (e) {
    if (e.target.closest(".buy-close") || e.target.closest(".buy-more")) { closeBuy(); lbBuy.focus(); return; }
    if (e.target.closest(".buy-view")) { close(); openCart(); return; }
    if (!e.target.closest(".buy-go")) return;
    var f = items[idx], prod = shop.products[sel.product];
    var r = addToCart({ photoId: f.dataset.id, product: sel.product, size: sel.size, color: prod.colors ? sel.color : null, title: f.dataset.title, place: f.dataset.place, thumb: (f.querySelector("img") || {}).src || "" });
    if (r.error) { renderBuy(r.error); return; }
    renderAdded(r.line);
  });

  /* ---------- Cart ---------- */
  var KEY = "ssp-cart", cart = [];
  try { cart = JSON.parse(localStorage.getItem(KEY) || "[]"); if (!Array.isArray(cart)) cart = []; } catch (e) { cart = []; }
  function saveCart() { try { localStorage.setItem(KEY, JSON.stringify(cart)); } catch (e) {} updateCartBtn(); }
  function cartCount() { return cart.reduce(function (n, l) { return n + l.qty; }, 0); }
  function lineDesc(l) {
    var P = shop && shop.products[l.product], size = shop && shop.sizes.filter(function (s) { return s.code === l.size; })[0];
    var col = P && P.colors && P.colors.filter(function (c) { return c.id === l.color; })[0];
    return [P ? P.label : l.product, size ? size.label : l.size, col ? col.label + " frame" : null].filter(Boolean).join(" · ");
  }
  function sameLine(a, b) { return a.photoId === b.photoId && a.product === b.product && a.size === b.size && (a.color || null) === (b.color || null); }
  function addToCart(l) {
    var max = shop.cartMaxQty || 5, have = cart.filter(function (x) { return sameLine(x, l); })[0];
    if (have) {
      if (have.qty >= max) return { error: "You already have " + max + " of this print in your cart." };
      have.qty++; saveCart(); return { line: have };
    }
    if (cart.length >= (shop.cartMaxLines || 10)) return { error: "Your cart is full (" + (shop.cartMaxLines || 10) + " different prints). Please check out first." };
    l.qty = 1; cart.push(l); saveCart(); return { line: l };
  }
  function lineValid(l) { return !!(shop && shop.products[l.product] && shop.products[l.product].prices[l.size] != null && shop.printable.indexOf(l.photoId) >= 0); }
  function shippingFor(lines) {
    if (!lines.length) return 0;
    var n = 0, top = 0;
    lines.forEach(function (l) { n += l.qty; top = Math.max(top, shop.products[l.product].shipping); });
    return top + (n - 1) * (shop.extraPrintShipping || 0);
  }

  var cartBtn = document.createElement("button");
  cartBtn.type = "button"; cartBtn.className = "cart-btn"; cartBtn.hidden = true;
  cartBtn.setAttribute("aria-haspopup", "dialog");
  document.body.appendChild(cartBtn);
  function updateCartBtn() {
    var n = cartCount();
    cartBtn.hidden = !(shop && shop.enabled && n);
    cartBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14l-1.2 12.2a1 1 0 0 1-1 .8H7.2a1 1 0 0 1-1-.8L5 7Z" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M9 9V6a3 3 0 0 1 6 0v3" fill="none" stroke="currentColor" stroke-width="1.6"/></svg><span>Cart</span><b>' + n + "</b>";
    cartBtn.setAttribute("aria-label", "Cart, " + n + " print" + (n === 1 ? "" : "s"));
  }

  var cartEl = document.createElement("div");
  cartEl.className = "cart-wrap"; cartEl.hidden = true;
  cartEl.innerHTML = '<div class="cart-shade"></div><aside class="cart" role="dialog" aria-modal="true" aria-labelledby="cart-h"></aside>';
  document.body.appendChild(cartEl);
  var cartPanel = cartEl.querySelector(".cart"), cartFocus = null;
  function renderCart(err, badId) {
    var lines = cart, valid = lines.filter(lineValid), sub = 0;
    valid.forEach(function (l) { sub += shop.products[l.product].prices[l.size] * l.qty; });
    var ship = shippingFor(valid), max = shop.cartMaxQty || 5;
    var html = '<button type="button" class="buy-close cart-close" aria-label="Close cart">×</button><span class="eyebrow">Your cart</span><h3 id="cart-h">' +
      (lines.length ? cartCount() + " print" + (cartCount() > 1 ? "s" : "") : "Your cart is empty") + "</h3>";
    if (!lines.length) html += '<p class="buy-fine">Open any photo and choose Buy a print to add it here.</p>';
    html += '<ul class="cart-lines">' + lines.map(function (l, i) {
      var ok = lineValid(l), P = shop.products[l.product], price = ok ? P.prices[l.size] : 0;
      return '<li class="cart-line' + (ok && l.photoId !== badId ? "" : " bad") + '" data-i="' + i + '">' +
        (l.thumb ? '<img src="' + esc(l.thumb) + '" alt="">' : '<span class="cart-ph"></span>') +
        '<div class="cart-info"><b>' + esc(l.title) + "</b><small>" + esc(lineDesc(l)) + "</small>" +
        (ok ? '<div class="qty"><button type="button" data-q="-1" aria-label="One fewer"' + (l.qty <= 1 ? " disabled" : "") + '>−</button><span aria-live="polite">' + l.qty + '</span><button type="button" data-q="1" aria-label="One more"' + (l.qty >= max ? " disabled" : "") + ">+</button></div>"
            : '<small class="err">No longer available. Please remove it.</small>') +
        '</div><div class="cart-side"><span class="cart-price">' + (ok ? money(price * l.qty) : "") + '</span><button type="button" class="cart-rm" aria-label="Remove ' + esc(l.title) + '">Remove</button></div></li>';
    }).join("") + "</ul>";
    if (lines.length) {
      html += '<dl class="buy-sum"><div><dt>Prints</dt><dd>' + money(sub) + "</dd></div><div><dt>Shipping (US)</dt><dd>" + money(ship) + '</dd></div><div class="tot"><dt>Total</dt><dd>' + money(sub + ship) + "</dd></div></dl>" +
        '<button type="button" class="cta buy-go cart-go"' + (valid.length === lines.length ? "" : " disabled") + ">Checkout securely</button>" +
        '<p class="buy-fine">Secure payment by Stripe. Everything ships together to one US address; the delivery estimate is shown at checkout. Shipping is ' + money(shop.products.paper.shipping) + " for paper or " + money(shop.products.framed.shipping) + " if the order has a framed print, plus " + money(shop.extraPrintShipping || 0) + " for each extra print.</p>";
    }
    html += '<p class="err" role="alert">' + (err ? esc(err) : "") + "</p>";
    cartPanel.innerHTML = html;
  }
  function openCart() {
    if (!shop || !shop.enabled) return;
    cartFocus = document.activeElement; renderCart(); cartEl.hidden = false;
    document.documentElement.style.overflow = "hidden";
    requestAnimationFrame(function () { cartEl.classList.add("open"); });
    var c = cartPanel.querySelector(".cart-close"); if (c) c.focus();
  }
  function closeCart() {
    cartEl.classList.remove("open"); document.documentElement.style.overflow = "";
    setTimeout(function () { cartEl.hidden = true; }, 250);
    if (cartFocus && cartFocus.focus) cartFocus.focus(); else cartBtn.focus();
  }
  cartBtn.addEventListener("click", openCart);
  cartEl.querySelector(".cart-shade").addEventListener("click", closeCart);
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && !cartEl.hidden) closeCart(); });
  cartPanel.addEventListener("click", function (e) {
    if (e.target.closest(".cart-close")) { closeCart(); return; }
    var li = e.target.closest(".cart-line"), i = li ? +li.dataset.i : -1;
    var q = e.target.closest("[data-q]");
    if (q && li) { var l = cart[i]; l.qty = Math.max(1, Math.min(shop.cartMaxQty || 5, l.qty + +q.dataset.q)); saveCart(); renderCart(); var again = cartPanel.querySelector('.cart-line[data-i="' + i + '"] [data-q="' + q.dataset.q + '"]'); if (again && !again.disabled) again.focus(); return; }
    if (e.target.closest(".cart-rm") && li) {
      cart.splice(i, 1); saveCart();
      if (!cart.length) { renderCart(); var c = cartPanel.querySelector(".cart-close"); if (c) c.focus(); return; }
      renderCart(); return;
    }
    var go = e.target.closest(".cart-go"); if (!go) return;
    go.disabled = true; go.textContent = "Opening secure checkout…";
    fetch("/api/shop", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ items: cart.map(function (l) { return { photoId: l.photoId, product: l.product, size: l.size, color: l.color, qty: l.qty }; }) })
    }).then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (res) {
        if (res.ok && res.j.url) { window.location.href = res.j.url; return; }
        renderCart(res.j.error || "Checkout could not start. Please try again.", res.j.photoId);
      })
      .catch(function () { renderCart("Checkout could not start. Please check your connection and try again."); });
  });
  window.__sspCartReady = function () { updateCartBtn(); if (!cartEl.hidden) renderCart(); };
})();

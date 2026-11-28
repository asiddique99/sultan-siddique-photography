(function () {
  var id = new URLSearchParams(location.search).get("session_id");
  var msg = document.getElementById("th-msg"), title = document.getElementById("th-title");
  if (!id) { title.textContent = "No order found"; msg.textContent = "This page opens after checkout. Browse the shop to order a print."; return; }
  var tries = 0;
  function load() {
    tries++;
    fetch("/api/shop?confirm=" + encodeURIComponent(id), { headers: { accept: "application/json" } })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (d.error) { msg.textContent = d.error; if (tries < 4) setTimeout(load, 4000); return; }
        if (!d.paid) { title.textContent = "Payment not completed"; msg.textContent = "Your card was not charged. You can go back and try again."; return; }
        title.textContent = "Thank you";
        msg.textContent = d.status === "sent"
          ? "Your order is confirmed and has gone to the print lab. A receipt is on its way to " + (d.email || "your email") + "."
          : "Your payment went through. We're passing the order to the print lab now; you don't need to do anything else.";
        if (d.status !== "sent" && tries < 4) setTimeout(load, 5000);
        document.getElementById("th-card").hidden = false;
        var fig = document.querySelector('.grid figure[data-id="' + d.photoId + '"]');
        var img = document.getElementById("th-img");
        img.hidden = true;
        try { localStorage.removeItem("ssp-cart"); } catch (e) {}
        var cb = document.querySelector(".cart-btn"); if (cb) cb.hidden = true;
        var its = d.items && d.items.length ? d.items : [{ title: d.title, product: d.product, size: d.size, color: d.color, qty: 1 }];
        var n = its.reduce(function (a, i) { return a + (i.qty || 1); }, 0);
        document.getElementById("th-photo").textContent = its.length > 1 || n > 1 ? n + " prints" : (its[0].title || "");
        var itemEl = document.getElementById("th-item");
        itemEl.textContent = "";
        its.forEach(function (i) {
          var line = document.createElement("span"); line.style.display = "block";
          line.textContent = (its.length > 1 || n > 1 ? (i.qty > 1 ? i.qty + " × " : "") + i.title + ": " : "") + [i.product, i.size, i.color ? i.color + " frame" : null].filter(Boolean).join(" · ");
          itemEl.appendChild(line);
        });
        document.getElementById("th-ship").textContent = d.shipTo ? "Shipping to " + d.shipTo : "";
        document.getElementById("th-ref").textContent = (d.reference ? "Order reference " + d.reference : "") + (d.testMode ? " · test order, no charge" : "");
      })
      .catch(function () { msg.textContent = "We couldn't reach the shop just now. Your payment is safe; refresh this page in a minute."; });
  }
  load();
})();

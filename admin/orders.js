// Orders & payments screen for the admin.
// Reads the "Orders" tab of the backend Google Sheet (backend/README.md) through
// the Apps Script web app, and lets you move each order along
// (Confirmed → Delivered → Balance paid …) using the signed-in admin session.
(function () {
  const C = window.FAV_CONFIG;
  const esc = C.escapeHtml;
  const money = n => (n === "" || n == null) ? "–" : C.formatPrice(Math.round(Number(n) * 100) / 100);
  const $ = s => document.querySelector(s);

  let endpoint = "", orders = [], progressList = [], sheetUrl = "", filter = "all", query = "";

  const screen = $("#screen-orders");

  async function loadEndpoint() {
    if (endpoint) return endpoint;
    const biz = await fetch("../data/business.json", { cache: "no-store" }).then(r => r.json());
    endpoint = biz.enquiry_endpoint || "";
    return endpoint;
  }

  function open() {
    document.querySelectorAll(".screen").forEach(s => { s.hidden = s !== screen; });
    $("#top-actions").hidden = false;
    window.scrollTo(0, 0);
    if (location.hash !== "#orders") history.replaceState(null, "", "#orders");
    refresh();
  }

  async function refresh() {
    const body = $("#orders-body");
    body.innerHTML = `<p class="muted">Loading orders…</p>`;
    try {
      await loadEndpoint();
    } catch (e) {
      body.innerHTML = `<div class="card"><p class="error">Couldn't read the site settings. Check your connection and tap Refresh.</p></div>`;
      return;
    }
    if (!endpoint) return renderSetup();
    try {
      const api = window.FAV_ADMIN;
      if (!api || typeof api.backendSigned !== "function") throw new Error("signed admin client unavailable");
      const res = await api.backendSigned({ action: "orders" });
      if (!res.ok && ["no_session", "signed_out"].includes(res.error)) return renderAuth();
      if (!res.ok) throw new Error(res.error || "error");
      orders = res.orders || [];
      progressList = res.progress || [];
      sheetUrl = res.sheet || "";
      render();
    } catch (e) {
      body.innerHTML = `<div class="card"><p class="error">Couldn't load orders from the backend. Check your connection and tap Refresh.</p></div>`;
    }
  }

  function renderSetup() {
    $("#orders-body").innerHTML = `
      <div class="card narrow">
        <h2>Connect the backend to see orders</h2>
        <p class="muted">Orders and payments are saved in your Google Sheet backend. It isn't connected yet.</p>
        <ol class="setup-steps">
          <li>Follow <b>backend/README.md</b> in your repository to create the Sheet and deploy the Apps Script web app (about 10 minutes).</li>
          <li>Put the web app URL in <b>data/business.json</b> as <code>"enquiry_endpoint"</code>.</li>
          <li>Sign in to the admin with the configured email and password.</li>
        </ol>
      </div>`;
  }

  function renderAuth() {
    $("#orders-body").innerHTML = `
      <div class="card narrow">
        <h2>Sign in to view orders</h2>
        <p class="muted">Orders and payments use your email/password admin session. Return to the admin sign-in screen, sign in, then refresh this page.</p>
      </div>`;
  }

  const isPaidOnline = o => Number(o.PaidNowGHS) > 0;
  const unverified = o => String(o.Verification).startsWith("UNVERIFIED") || String(o.Verification).startsWith("NOT FOUND") || /UNDERPAID/.test(o.Notes);
  const isOpen = o => !["Delivered", "Balance paid", "Cancelled"].includes(o.Progress);

  const FILTERS = [
    ["all", "All orders", () => true],
    ["open", "To deliver", isOpen],
    ["paid", "Paid online", isPaidOnline],
    ["balance", "Balance due", o => Number(o.BalanceGHS) > 0 && o.Progress !== "Cancelled"],
    ["check", "Needs checking", unverified]
  ];

  function render() {
    const today = new Date().toDateString();
    const live = orders.filter(o => o.Progress !== "Cancelled");
    const stats = {
      all: orders.length,
      open: orders.filter(isOpen).length,
      paid: live.reduce((s, o) => s + (Number(o.PaidNowGHS) || 0), 0),
      balance: live.reduce((s, o) => s + (Number(o.BalanceGHS) || 0), 0),
      check: orders.filter(unverified).length
    };
    const f = FILTERS.find(x => x[0] === filter)[2];
    const q = query.trim().toLowerCase();
    const list = orders.filter(f).filter(o => !q || [o.Reference, o.Customer, o.Phone, o.Product, o.Delivery].join(" ").toLowerCase().includes(q));

    $("#orders-body").innerHTML = `
      <div class="stats">
        ${FILTERS.map(([id, label]) => `
          <button class="stat${id === "check" && stats.check ? " warn" : ""}" data-filter="${id}" aria-pressed="${filter === id}">
            <b>${id === "paid" || id === "balance" ? money(stats[id]) : stats[id]}</b><span>${label}</span>
          </button>`).join("")}
      </div>
      <div class="dash-tools">
        <input type="search" id="orders-search" placeholder="Search name, phone, reference…" value="${esc(query)}" aria-label="Search orders">
        ${sheetUrl ? `<a class="btn btn-ghost" href="${esc(sheetUrl)}" target="_blank" rel="noopener">Open Sheet ↗</a>` : ""}
      </div>
      ${list.length ? `<div class="orders">${list.map(o => card(o, today)).join("")}</div>` :
        `<div class="card center"><p class="muted">${orders.length ? "No orders match." : "No orders yet. They'll appear here as soon as customers check out."}</p></div>`}`;
    $("#orders-search").addEventListener("input", e => { query = e.target.value; renderKeepFocus(); });
  }

  // Re-render but keep the cursor in the search box.
  function renderKeepFocus() {
    const pos = $("#orders-search").selectionStart;
    render();
    const s = $("#orders-search");
    s.focus();
    try { s.setSelectionRange(pos, pos); } catch (e) { /* ignore */ }
  }

  function card(o, today) {
    const d = o.Timestamp ? new Date(o.Timestamp) : null;
    const when = d ? (d.toDateString() === today ? "Today " + d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })) : "";
    const phone = String(o.Phone || "");
    const wa = phone.replace(/\D/g, "").replace(/^0/, "233");
    const v = String(o.Verification || "");
    const vPill = v.startsWith("VERIFIED") ? `<span class="pill ok">Paid · verified</span>`
      : unverified(o) ? `<span class="pill sold">Check payment</span>`
        : isPaidOnline(o) ? `<span class="pill est">Paid</span>`
          : `<span class="pill est">${esc(o.PaymentOption || "Unpaid")}</span>`;
    return `
      <article class="order${unverified(o) ? " flag" : ""}" data-ref="${esc(o.Reference)}">
        <div class="order-top">
          <div>
            <div class="item-name">${esc(o.Customer || "(no name)")} ${vPill}</div>
            <div class="item-meta">${esc(o.Reference)} · ${esc(when)}</div>
          </div>
          <select class="order-progress" aria-label="Order progress">
            ${progressList.map(p => `<option ${p === o.Progress ? "selected" : ""}>${esc(p)}</option>`).join("")}
          </select>
        </div>
        <div class="order-item">${esc(o.Product)}${o.Quantity ? ` × ${esc(o.Quantity)}` : ""}</div>
        <dl class="order-facts">
          <dt>Total</dt><dd>${money(o.TotalGHS)}</dd>
          <dt>Paid online</dt><dd>${money(o.PaidNowGHS)}${o.Method ? ` · ${esc(o.Method)}` : ""}</dd>
          <dt>Balance</dt><dd class="${Number(o.BalanceGHS) > 0 ? "due" : ""}">${money(o.BalanceGHS)}</dd>
          <dt>Payment</dt><dd>${esc(o.PaymentOption)}</dd>
          <dt>Delivery</dt><dd>${esc(o.Delivery)}</dd>
          <dt>Check</dt><dd class="small">${esc(v)}</dd>
          ${o.Notes ? `<dt>Notes</dt><dd class="small">${esc(o.Notes)}</dd>` : ""}
        </dl>
        ${phone ? `<div class="order-actions">
          <a class="btn btn-wa btn-sm" href="https://wa.me/${esc(wa)}?text=${encodeURIComponent(`Hello ${String(o.Customer || "").split(" ")[0]}, this is F.A Vision Enterprise about your order ${o.Reference}.`)}" target="_blank" rel="noopener">WhatsApp</a>
          <a class="btn btn-ghost btn-sm" href="tel:${esc(phone)}">Call</a>
        </div>` : ""}
      </article>`;
  }

  async function setProgress(ref, progress, select) {
    const order = orders.find(x => x.Reference === ref);
    const previous = order ? order.Progress : "";
    select.disabled = true;
    try {
      const payload = { action: "update_order", reference: ref, progress };
      if (progress === "Balance paid") {
        const balance = Number(order && order.BalanceGHS);
        if (!Number.isFinite(balance) || balance <= 0) throw new Error("This order has no outstanding balance to settle.");
        const amount = prompt(`Enter the exact balance received (${money(balance)}):`, balance.toFixed(2));
        if (amount === null) { select.value = previous; select.disabled = false; return; }
        if (!Number.isFinite(Number(amount)) || Math.round(Number(amount) * 100) !== Math.round(balance * 100)) {
          alert(`Enter the exact outstanding balance: ${money(balance)}.`);
          select.value = previous; select.disabled = false; return;
        }
        const method = prompt("Payment method: cash, mobile money, bank transfer, card, or other", "cash");
        if (method === null) { select.value = previous; select.disabled = false; return; }
        const normalizedMethod = method.trim().toLowerCase();
        if (!["cash", "mobile money", "bank transfer", "card", "other"].includes(normalizedMethod)) {
          alert("Choose cash, mobile money, bank transfer, card, or other.");
          select.value = previous; select.disabled = false; return;
        }
        payload.paid_amount = Number(amount);
        payload.payment_method = normalizedMethod;
        if (normalizedMethod !== "cash") {
          const paymentReference = prompt("Enter the payment reference:");
          if (paymentReference === null) { select.value = previous; select.disabled = false; return; }
          if (!paymentReference.trim()) {
            alert("A payment reference is required for non-cash payments.");
            select.value = previous; select.disabled = false; return;
          }
          payload.payment_reference = paymentReference.trim();
        }
      }
      const api = window.FAV_ADMIN;
      if (!api || typeof api.backendSigned !== "function") throw new Error("Signed admin client unavailable.");
      const result = await api.backendSigned(payload);
      if (!result.ok) throw new Error(result.error || "Backend rejected the update.");
      if (order) {
        order.Progress = progress;
        if (progress === "Balance paid") order.BalanceGHS = 0;
      }
      render();
    } catch (e) {
      select.value = previous;
      select.disabled = false;
      alert(`Couldn't save order progress: ${e.message || "check your connection and try again."}`);
    }
  }

  screen.addEventListener("click", e => {
    const f = e.target.closest("[data-filter]");
    if (f) { filter = f.dataset.filter; render(); }
  });
  screen.addEventListener("change", e => {
    const sel = e.target.closest(".order-progress");
    if (sel) setProgress(sel.closest(".order").dataset.ref, sel.value, sel);
  });
  $("#orders-refresh").addEventListener("click", refresh);
  document.addEventListener("click", e => {
    if (e.target.closest("[data-orders]")) { e.preventDefault(); open(); }
  });
})();

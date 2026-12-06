// Facebook Page monetization checklist (Social autopilot -> Engagement tab).
// This is a manual status tracker: it never enrolls a Page, changes payouts,
// or represents eligibility. Meta may change the program and invite rules.
(function () {
  const C = window.FAV_CONFIG;
  const A = window.FAV_ADMIN;
  if (!C || !A) return;
  const esc = C.escapeHtml;
  const FILE = "data/monetization.json";
  const EMPTY = { pages: {} };
  const PICK = "fa-monetization-page";
  const LINKS = {
    dashboard: "https://www.facebook.com/professional_dashboard",
    quality: "https://business.facebook.com/accountquality",
    partner: "https://www.facebook.com/business/help/1354460702724193",
    standards: "https://www.facebook.com/communitystandards/",
    brandSafety: "https://www.facebook.com/business/help/398027273807053",
    content: "https://www.facebook.com/creators/blog/introducing-facebook-content-monetization"
  };
  let S = null, busy = false;

  function normalise(s) {
    s = s && typeof s === "object" ? s : {};
    s.pages = s.pages && typeof s.pages === "object" ? s.pages : {};
    return s;
  }
  async function load(force) {
    if (!S || force) S = normalise(await A.readJsonFile(FILE, EMPTY));
    return S;
  }
  async function save(mutate, message) {
    S = normalise(await A.saveJson(FILE, s => mutate(normalise(s)), message, EMPTY));
  }
  const today = () => new Date().toLocaleDateString("en-CA");

  function pages() {
    const list = (window.FAV_BRANDS && window.FAV_BRANDS.list && window.FAV_BRANDS.list()) || [];
    return list.map(b => {
      const a = (b.accounts || {}).facebook || {};
      return { id: b.id, name: b.short || b.name || b.id, handle: a.handle || "", live: a.status === "live" && !!a.handle };
    }).filter(p => p.live);
  }
  function state(id) {
    const p = S.pages[id] || {};
    return {
      enrolled: p.enrolled || "unknown",
      payout: p.payout || "unknown",
      policies: p.policies || "unknown",
      standards: p.standards || "unknown",
      brandSafety: p.brandSafety || "unknown",
      original: p.original || "unknown",
      consistent: p.consistent || "unknown",
      d: p.d || "",
      note: p.note || ""
    };
  }
  function picked(list) {
    let id = null;
    try { id = localStorage.getItem(PICK); } catch (e) {}
    return list.find(p => p.id === id) || list[0] || null;
  }
  function due() {
    if (!S) return 0;
    return pages().filter(p => {
      const s = state(p.id);
      return s.enrolled === "unknown" || s.payout === "unknown" || s.policies !== "green" ||
        s.standards !== "green" || s.brandSafety !== "green" || s.original !== "yes" ||
        s.consistent !== "yes";
    }).length;
  }
  function statusSelect(id, key, labels) {
    const value = state(id)[key];
    return `<select data-mn-key="${esc(key)}" ${busy ? "disabled" : ""}>${Object.entries(labels).map(([v, label]) => `<option value="${esc(v)}"${v === value ? " selected" : ""}>${esc(label)}</option>`).join("")}</select>`;
  }
  function renderCard() {
    if (!S) return "";
    const list = pages(), cur = picked(list), n = due();
    if (!cur) {
      return `<section class="fa-card" id="mn-card">
        <header><h2>Monetization <span class="pill sold">Page needed</span></h2></header>
        <p class="muted">Set a live Facebook Page in <a href="#brands" data-brands>Brands</a> before checking monetization.</p>
      </section>`;
    }
    const s = state(cur.id);
    const row = (title, desc, key, labels) => `<div class="br-row" style="align-items:center">
      <label style="flex:1 1 260px"><b>${esc(title)}</b><small class="muted" style="display:block">${esc(desc)}</small></label>
      ${statusSelect(cur.id, key, labels)}
    </div>`;
    const content = esc("Content Monetization combines In-stream ads, Ads on Reels, and Performance Bonus for Reels, longer videos, photos and text posts.");
    return `<section class="fa-card" id="mn-card">
      <header><h2>Monetization <span class="pill ${n ? "sold" : "ok"}">${n ? `${n} Page${n === 1 ? "" : "s"} to check` : "status checked"}</span></h2></header>
      <p class="muted">${content}</p>
      <div class="pills vs-accts">${list.map(p => `<button type="button" data-mn-page="${esc(p.id)}" aria-pressed="${cur.id === p.id}">${esc(p.name)} · Facebook Page <small>${esc(p.handle)}</small></button>`).join("")}</div>
      <div class="fa-card" style="margin-top:10px">
        <b>Program status</b>
        ${row("Page enrollment", "Check the Professional dashboard for an invite or setup option.", "enrolled", { unknown: "Not checked", enrolled: "Enrolled", eligible: "Eligible / setup available", not_eligible: "Not eligible", paused: "Paused or restricted" })}
        ${row("Payout setup", "Complete payout information only if Meta offers the setup in your dashboard.", "payout", { unknown: "Not checked", started: "Started", complete: "Complete", unavailable: "No setup available" })}
        ${row("Partner Monetization Policies", "Partner Monetization Policies must be in good standing.", "policies", { unknown: "Not checked", green: "Good standing", issue: "Issue found" })}
        ${row("Community Standards", "Check restrictions and removed content.", "standards", { unknown: "Not checked", green: "Good standing", issue: "Issue found" })}
        ${row("Brand Safety controls", "Review Brand Safety and monetization controls for this Page.", "brandSafety", { unknown: "Not checked", green: "Good standing", issue: "Issue found" })}
      </div>
      <div class="fa-card" style="margin-top:10px">
        <b>What you can do now</b>
        <ol>
          <li>Open Professional dashboard &gt; Monetization. Check for an invite or payout setup and complete it if available.</li>
          <li>Keep the Page in good standing: post original content you created and follow Community Standards.</li>
          <li>Post consistently from this Page, not a different Page. Use original photos/videos of desks, dining sets and other real F.A Vision work.</li>
        </ol>
        ${row("Original content", "Post photos and videos you created, not unoriginal compilations.", "original", { unknown: "Not checked", yes: "Using original content", mixed: "Mixed / needs review", no: "Not compliant" })}
        ${row("Consistent Page posting", "Keep posting from the same live Page.", "consistent", { unknown: "Not checked", yes: "Consistent", no: "Posting from another Page" })}
      </div>
      <label style="display:grid;gap:4px;margin-top:10px">Status note
        <input type="text" maxlength="300" name="mn-note" value="${esc(s.note)}" placeholder="Invite, payout, policy or posting status">
      </label>
      <div class="fa-actions" style="margin-top:8px">
        <button type="button" class="btn btn-sell" data-mn-save ${busy ? "disabled" : ""}>Save monetization status</button>
        <a class="btn btn-primary" href="${esc(LINKS.dashboard)}" target="_blank" rel="noopener">Open Professional dashboard ↗</a>
        <a class="btn btn-ghost" href="${esc(LINKS.partner)}" target="_blank" rel="noopener">Partner Monetization Policies ↗</a>
        <a class="btn btn-ghost" href="${esc(LINKS.standards)}" target="_blank" rel="noopener">Community Standards ↗</a>
        <a class="btn btn-ghost" href="${esc(LINKS.brandSafety)}" target="_blank" rel="noopener">Brand Safety ↗</a>
        <a class="btn btn-ghost" href="${esc(LINKS.quality)}" target="_blank" rel="noopener">Account Quality ↗</a>
        <a class="btn btn-ghost" href="${esc(LINKS.content)}" target="_blank" rel="noopener">Content Monetization ↗</a>
      </div>
      ${s.d ? `<p class="muted fa-small">Last saved ${esc(s.d)}.</p>` : `<p class="muted fa-small">No status saved yet. Meta decides eligibility; this feature only tracks and prepares your checks.</p>`}
    </section>`;
  }
  const rerender = () => { if (window.FAV_FBAUTO && window.FAV_FBAUTO.render) window.FAV_FBAUTO.render(); };

  document.addEventListener("click", e => {
    const pageBtn = e.target.closest && e.target.closest("#mn-card [data-mn-page]");
    if (pageBtn) {
      try { localStorage.setItem(PICK, pageBtn.dataset.mnPage); } catch (e2) {}
      rerender();
    }
  });

  document.addEventListener("change", e => {
    const sel = e.target.closest && e.target.closest("#mn-card [data-mn-key]");
    if (!sel || busy) return;
    const cur = picked(pages());
    if (!cur) return;
    busy = true;
    save(s => {
      s.pages[cur.id] = s.pages[cur.id] || {};
      s.pages[cur.id][sel.dataset.mnKey] = sel.value;
      s.pages[cur.id].d = today();
      return s;
    }, `Monetization: ${cur.name} ${sel.dataset.mnKey} updated`).catch(err => A.toast(A.friendly(err), true)).finally(() => { busy = false; rerender(); });
  });

  document.addEventListener("click", e => {
    const saveBtn = e.target.closest && e.target.closest("#mn-card [data-mn-save]");
    if (!saveBtn || busy) return;
    const cur = picked(pages());
    if (!cur) return;
    const note = document.querySelector("#mn-card [name=mn-note]");
    busy = true;
    save(s => {
      s.pages[cur.id] = s.pages[cur.id] || {};
      s.pages[cur.id].note = String(note && note.value || "").trim().slice(0, 300);
      s.pages[cur.id].d = today();
      return s;
    }, `Monetization: ${cur.name} status saved`).catch(err => A.toast(A.friendly(err), true)).finally(() => { busy = false; rerender(); });
  });

  window.FAV_MONETIZATION = { load, state: () => S, renderCard, due, pages };
})();

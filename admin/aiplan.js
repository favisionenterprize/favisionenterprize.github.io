// "🧭 AI Plan" screen (dashboard button, deep link #aiplan): the rules register from the
// "FA Vision AI Operating System Blueprint". Alexander Awuku is the final say on every rule.
// Data: data/ai-plan.json { owner, paused, paused_at, updated, rules: [{ id, dept, task, line, setting, status, steps[] }] }
//   line    : ai | draft | human        (AI does it alone / AI drafts, Alexander sends / Human only)
//   setting : allow | approve | block   (Always allow / Needs approval / Blocked)
//   status  : proposed | approved | retired
//   steps   : Social autopilot runStep keys this rule governs ("ig", "x", "engage:" = any key starting with it)
// Gate (window.FAV_AIPLAN.gate(stepKey)) is used by fbauto.js runStep() and launch():
//   paused → skip everything · rule not approved, retired, blocked or human-only → skip
//   needs approval / AI drafts → confirm box once per run · otherwise go. Steps no rule covers → go.
// Edits save through FAV_ADMIN.saveJson. Skips/asks are kept in localStorage "fa-aiplan-log" (last 60).
(function () {
  "use strict";
  const $ = s => document.querySelector(s);
  const A = () => window.FAV_ADMIN || {};
  const FILE = "data/ai-plan.json";
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const toast = (m, bad) => { if (A().toast) A().toast(m, bad); };
  const LINES = { ai: "AI does it alone", draft: "AI drafts, Alexander sends", human: "Human only" };
  const SETTINGS = { allow: "Always allow", approve: "Needs approval", block: "Blocked" };
  const STATUS = { proposed: "Proposed", approved: "Approved", retired: "Retired" };
  const DEPTS = ["Sales", "Marketing", "Support", "Finance", "Workshop", "Staff"];
  const EMPTY = { owner: "Alexander Awuku", paused: false, paused_at: null, rules: [] };
  let P = null, dirty = false, loading = null, asked = {};
  let aiStatus = null, aiStatusLoading = false, aiStatusError = "", aiTestMessage = "";

  // ---------------------------------------------------------------- data
  function normalise(p) {
    p = p && typeof p === "object" ? p : JSON.parse(JSON.stringify(EMPTY));
    p.rules = Array.isArray(p.rules) ? p.rules : [];
    p.rules.forEach(r => {
      if (!LINES[r.line]) r.line = "draft";
      if (!SETTINGS[r.setting]) r.setting = "approve";
      if (!STATUS[r.status]) r.status = "proposed";
      r.steps = Array.isArray(r.steps) ? r.steps : [];
    });
    p.paused = !!p.paused;
    const h = p.hourly = Object.assign({ on: false, start_hour: 7, end_hour: 21, notify: true }, p.hourly || {});
    h.per_hour = Object.assign({ ig: 1, x: 2, tiktok: 1 }, h.per_hour || {});
    h.desk = Object.assign({ on: true, product: "FAV-014", groups: 10, every_hours: 3 }, h.desk || {});
    return p;
  }
  async function load(force) {
    if (P && !force) return P;
    if (!loading) loading = (async () => {
      try { P = normalise(await A().readJsonFile(FILE, EMPTY)); }
      catch (e) { P = P || normalise(null); }
      finally { loading = null; }
      return P;
    })();
    return loading;
  }
  async function save(message, mutate) {
    if (A().busy) A().busy("Saving your AI plan…");
    try {
      P = normalise(await A().saveJson(FILE, cur => {
        const next = mutate(normalise(cur));
        next.updated = new Date().toISOString().slice(0, 10);
        return next;
      }, message, EMPTY));
      dirty = false;
      toast("AI plan saved ✓");
    } catch (e) { toast(A().friendly ? A().friendly(e) : String(e), true); }
    finally { if (A().busy) A().busy(null); render(); }
  }

  // ---------------------------------------------------------------- gate
  function ruleFor(key) {
    if (!P) return null;
    let best = null, len = -1;
    for (const r of P.rules) if (!r.enforces) for (const s of r.steps) {   // P1/P2 are posting rules, not gates (see on())
      const hit = s.endsWith(":") ? key.startsWith(s) : key === s;
      if (hit && s.length > len) { best = r; len = s.length; }
    }
    return best;
  }
  function log(entry) {
    try {
      const L = JSON.parse(localStorage.getItem("fa-aiplan-log") || "[]");
      L.unshift(Object.assign({ t: new Date().toISOString() }, entry));
      localStorage.setItem("fa-aiplan-log", JSON.stringify(L.slice(0, 60)));
    } catch (e) { /* storage off: no log */ }
  }
  // { v: "go" | "skip" | "ask", r?, why? }
  function decide(key) {
    if (!P) return { v: "go" };
    if (P.paused) return { v: "skip", why: "Pause All is on" };
    const r = ruleFor(key);
    if (!r) return { v: "go" };
    if (r.status !== "approved") return { v: "skip", r, why: `${r.id} is ${STATUS[r.status]}` };
    if (r.setting === "block" || r.line === "human") return { v: "skip", r, why: `${r.id} is ${r.setting === "block" ? "Blocked" : "Human only"}` };
    if (r.setting === "approve" || r.line === "draft") return { v: "ask", r };
    return { v: "go", r };
  }
  // true = run the step. runId groups the "Needs approval" question so it's asked once per run.
  function gate(key, runId) {
    const d = decide(String(key || ""));
    if (d.v === "skip") { log({ key, v: "skipped", why: d.why }); return false; }
    if (d.v === "ask") {
      const k = (runId || "") + "|" + d.r.id;
      if (asked[k] === undefined) asked[k] = window.confirm(`${d.r.id} needs your approval:\n\n${d.r.task}\n\nRun it now?`);
      log({ key, v: asked[k] ? "you approved" : "you declined", why: d.r.id });
      return asked[k];
    }
    return true;
  }
  const paused = () => !!(P && P.paused);
  // Posting rules (P1 brand stamp, P2 join questions): on unless Alexander retires or blocks them. They apply to the
  // steps they list; switching one off switches that behaviour off, it never stops the posting itself.
  const on = id => { const r = P && P.rules.find(x => x.id === id); return !r || (r.status === "approved" && r.setting !== "block" && r.line !== "human"); };

  // ---------------------------------------------------------------- hourly posting
  // While the admin is open (PC on), at the start of each hour between start_hour and end_hour (Ghana time = GMT)
  // it runs hr:<net>:<n> for each network and, every desk.every_hours, desk:<product>:<groups>. Each step still
  // goes through gate() (rules M1 / M2, Pause All). Last runs in localStorage "fa-hourly".
  const HR_KEY = "fa-hourly", HR_MAX = 4, DESK_MAX = 20;
  const lsGet = () => { try { return JSON.parse(localStorage.getItem(HR_KEY) || "{}"); } catch (e) { return {}; } };
  const lsSet = v => { try { localStorage.setItem(HR_KEY, JSON.stringify(v)); } catch (e) { /* storage off */ } };
  const hourKey = d => d.toISOString().slice(0, 13);
  function hourlySteps(now, last) {
    const h = P.hourly, steps = [];
    for (const net of ["ig", "x", "tiktok"]) { const n = Math.min(HR_MAX, Number(h.per_hour[net]) || 0); if (n > 0) steps.push(`hr:${net}:${n}`); }
    const d = h.desk;
    if (d.on && d.product && (!last.desk || now - Date.parse(last.desk) >= (Number(d.every_hours) || 3) * 36e5 - 5 * 6e4))
      steps.push(`desk:${d.product}:${Math.min(DESK_MAX, Number(d.groups) || 10)}`);
    return steps;
  }
  function notify(msg) {
    toast(msg);
    try { if (P.hourly.notify && window.Notification && Notification.permission === "granted") new Notification("F.A Vision autopilot", { body: msg, icon: "../assets/images/logo.png", tag: "fa-hourly" }); } catch (e) { /* ignore */ }
  }
  function runHour(force) {
    const F = window.FAV_FBAUTO, now = Date.now(), last = lsGet();
    if (!P || !F) return "not ready";
    if (P.paused) return "paused";
    if (document.querySelector("#favautobox")) return "busy";   // a run is already going
    const steps = hourlySteps(now, force ? {} : last).filter(k => decide(k).v !== "skip");
    if (!steps.length) return "nothing";
    const posts = steps.filter(k => k.startsWith("hr:")).reduce((a, k) => a + Number(k.split(":")[2]), 0);
    const desk = steps.find(k => k.startsWith("desk:"));
    lsSet(Object.assign(last, { hour: hourKey(new Date(now)), ran: new Date(now).toISOString() }, desk ? { desk: new Date(now).toISOString() } : {}));
    notify(`Hourly posting starting: ${posts} post${posts === 1 ? "" : "s"} on Instagram/X/TikTok${desk ? ` + ${desk.split(":")[1]} into ${desk.split(":")[2]} Facebook groups` : ""}.`);
    F.runStep(steps.concat("report"), true);
    return "started";
  }
  function hourlyTick() {
    if (!P || !P.hourly.on || P.paused) return;
    const d = new Date(), hr = d.getUTCHours(), last = lsGet();
    if (hr < P.hourly.start_hour || hr >= P.hourly.end_hour) return;
    if (last.hour === hourKey(d)) return;
    if (!window.FAV_FBAUTO || !window.FAV_FBAUTO.liveAddon || !window.FAV_FBAUTO.liveAddon()) return;   // add-on not ready: try next minute
    runHour(false);
  }
  setInterval(() => { try { hourlyTick(); } catch (e) { /* never break the admin */ } }, 60000);

  // ---------------------------------------------------------------- screen
  let screen = $("#screen-aiplan");
  if (!screen) {
    screen = document.createElement("main");
    screen.className = "screen"; screen.id = "screen-aiplan"; screen.hidden = true;
    screen.innerHTML = `<div class="dash-head"><div><h1>🧭 AI Plan</h1>
      <p class="muted">Your rules for every department. <b>You are the final say</b>: a rule runs only when its Status is Approved. Retired, Blocked or Human only rules never run, and Needs approval asks you first. Pause All stops every automation at once.</p></div>
      <div class="dash-head-actions"><button class="btn btn-ghost btn-sm" data-go="dash">← My products</button></div></div>
      <div id="ap-body"><p class="muted">Loading…</p></div>`;
    const last = [...document.querySelectorAll("main.screen")].pop();
    (last ? last.parentNode : document.body).insertBefore(screen, last ? last.nextSibling : null);
    const st = document.createElement("style");
    st.textContent = `#ap-body{display:grid;gap:16px}
.ap-pause{display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;padding:14px 16px;border-radius:14px;background:#e3f4ea;border:1px solid #bfe3cc}
.ap-pause.on{background:#fdecea;border-color:#f5c2bd}.ap-pause b{font-size:16px}
.ap-sum{display:flex;flex-wrap:wrap;gap:8px}.ap-pill{font-size:12px;padding:3px 10px;border-radius:99px;background:#eef1f5}
.ap-dept{background:#fff;border:1px solid #e3e7ee;border-radius:14px;overflow:hidden}
.ap-dept h2{font-size:15px;margin:0;padding:10px 14px;background:#f8fafd;border-bottom:1px solid #eceff3}
.ap-rule{display:grid;grid-template-columns:44px 1fr;gap:10px;padding:12px 14px;border-top:1px solid #f1f3f6}
.ap-rule:first-of-type{border-top:0}.ap-id{font-weight:700;color:#0d55af;padding-top:6px}
.ap-rule textarea{width:100%;box-sizing:border-box;font:inherit;font-size:14px;min-height:48px;padding:7px;border:1px solid #dadce0;border-radius:8px;resize:vertical}
.ap-ctl{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;align-items:center}
.ap-ctl select{font:inherit;font-size:13px;padding:5px 6px;border:1px solid #dadce0;border-radius:8px;background:#fff;width:auto;max-width:100%;flex:0 1 auto}
.ap-ctl select.s-approved{background:#e3f4ea;border-color:#9fd4b2}.ap-ctl select.s-retired{background:#fdecea;border-color:#f0b3ac}.ap-ctl select.s-proposed{background:#fff6e0;border-color:#f0d58c}
.ap-steps{font-size:12px;color:#5f6368}.ap-conf{display:flex;align-items:center;gap:6px;font-size:14px}.ap-hr input[type=number],.ap-hr input[name=desk_product]{font:inherit;font-size:13px;padding:4px 6px;border:1px solid #dadce0;border-radius:6px}.ap-bar{position:sticky;bottom:0;display:flex;gap:10px;justify-content:flex-end;padding:10px;background:rgba(255,255,255,.95);border-top:1px solid #e3e7ee}
.ap-prules{border-color:#bcd3f2}.ap-prule{display:grid;grid-template-columns:44px 1fr;gap:10px;padding:10px 14px;border-top:1px solid #f1f3f6}.ap-prule:first-of-type{border-top:0}.ap-pill.ok{background:#e3f4ea;color:#1b6b3a}.ap-pill.no{background:#fdecea;color:#b3261e}.ap-rule-on{color:#1b6b3a}
.ap-log{font-size:12px;color:#3c4043;max-height:220px;overflow:auto;margin:0;padding-left:18px}
.ap-ai{display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;padding:14px 16px;background:linear-gradient(120deg,#f3f6fc,#fff 68%,#fff5ee);border:1px solid #dfe5f0;border-radius:14px}
.ap-ai-copy{min-width:220px;flex:1}.ap-ai-copy b{color:#192652}.ap-ai-tools{display:flex;flex-wrap:wrap;gap:8px}.ap-ai-state{font-size:13px;color:#5f6368}.ap-ai-state.good{color:#1b6b3a}.ap-ai-state.bad{color:#a52a23}
@media (max-width:600px){.ap-rule{grid-template-columns:1fr}.ap-id{padding:0}}`;
    document.head.appendChild(st);
  }
  if (!document.querySelector("[data-aiplan]")) {
    const bar = document.querySelector("#screen-dash .dash-head-actions");
    if (bar) bar.insertAdjacentHTML("afterbegin", `<button class="btn btn-ghost" data-aiplan>🧭 AI Plan <span class="ps-badge" id="ap-badge" hidden></span></button>`);
  }

  async function show() {
    document.querySelectorAll(".screen").forEach(s => { s.hidden = s !== screen; });
    const top = $("#top-actions"); if (top) top.hidden = false;
    window.scrollTo(0, 0);
    if (location.hash !== "#aiplan") history.replaceState(null, "", "#aiplan");
    $("#ap-body").innerHTML = `<p class="muted">Loading…</p>`;
    if (!dirty) await load(true);
    render();
    refreshAiStatus();
  }
  const opts = (map, cur) => Object.keys(map).map(k => `<option value="${k}"${k === cur ? " selected" : ""}>${esc(map[k])}</option>`).join("");
  async function refreshAiStatus() {
    aiStatusLoading = true; aiStatusError = ""; aiTestMessage = ""; render();
    try {
      if (!A().backendSigned) throw new Error("The signed-in backend is unavailable.");
      const result = await A().backendSigned({ action: "ai_status" });
      if (!result || !result.ok) throw new Error(result && result.error === "signed_out" ? "Sign in again to check AI settings." : "Could not read AI settings.");
      aiStatus = result;
    } catch (err) {
      aiStatus = null;
      aiStatusError = String(err && err.message || err);
    } finally {
      aiStatusLoading = false;
      render();
    }
  }
  function aiReadiness() {
    let detail = "Checking private Apps Script settings…", stateClass = "";
    if (!aiStatusLoading && aiStatusError) {
      detail = aiStatusError;
      stateClass = "bad";
    } else if (!aiStatusLoading && aiStatus) {
      const p = aiStatus.providers || {};
      if (aiStatus.primary) {
        const active = p[aiStatus.primary] || {};
        const label = { gemini: "Gemini", openai: "ChatGPT (OpenAI)", claude: "Claude" }[aiStatus.primary] || aiStatus.primary;
        detail = `${label} key is configured${active.model ? ` · ${active.model}` : ""}. Credentials are hidden; run the explicit test to verify the connection.`;
        stateClass = "good";
      } else {
        detail = "No Gemini, ChatGPT (OpenAI), or Claude key is configured. Muse can still use its built-in templates.";
        stateClass = "bad";
      }
    }
    const pexels = aiStatus && aiStatus.providers && aiStatus.providers.pexels;
    return `<section class="ap-ai" aria-live="polite">
      <div class="ap-ai-copy"><b>✨ AI runtime readiness</b><div class="ap-ai-state ${stateClass}">${esc(detail)}</div>
        ${pexels ? `<div class="ap-ai-state">Pexels image search: ${pexels.configured ? "key configured" : "not configured"} · Openverse remains available.</div>` : ""}
        ${aiTestMessage ? `<div class="ap-ai-state">${esc(aiTestMessage)}</div>` : ""}
      </div>
      <div class="ap-ai-tools"><button class="btn btn-ghost btn-sm" data-ai-refresh${aiStatusLoading ? " disabled" : ""}>Refresh status</button>
        <button class="btn btn-primary btn-sm" data-ai-test${!aiStatus || !aiStatus.primary || aiStatusLoading ? " disabled" : ""}>Test AI response</button></div>
    </section>`;
  }
  function badge() {
    const b = $("#ap-badge"); if (!b || !P) return;
    const n = P.rules.filter(r => r.status === "proposed").length;
    b.hidden = !(P.paused || n);
    b.textContent = P.paused ? "paused" : String(n);
  }
  function render() {
    badge();
    if (screen.hidden || !P) return;
    const count = s => P.rules.filter(r => r.status === s).length;
    const depts = DEPTS.concat([...new Set(P.rules.map(r => r.dept))].filter(d => !DEPTS.includes(d)));
    let logRows = [];
    try { logRows = JSON.parse(localStorage.getItem("fa-aiplan-log") || "[]"); } catch (e) { /* none */ }
    $("#ap-body").innerHTML = `
      ${aiReadiness()}
      <div class="ap-pause${P.paused ? " on" : ""}">
        <div><b>${P.paused ? "⏸ Everything is paused" : "▶ Automations are running"}</b><br>
        <span class="muted">${P.paused ? `Paused ${esc(String(P.paused_at || "").replace("T", " ").slice(0, 16))}. No autopilot step runs until you resume.` : "Each autopilot step checks its rule below before it runs."}</span></div>
        <button class="btn ${P.paused ? "btn-sell" : "btn-ghost"}" data-ap-pause>${P.paused ? "▶ Resume all" : "⏸ Pause All"}</button>
      </div>
      <div class="ap-sum"><span class="ap-pill">${P.rules.length} rules</span><span class="ap-pill">✓ ${count("approved")} approved</span><span class="ap-pill">● ${count("proposed")} proposed</span><span class="ap-pill">✕ ${count("retired")} retired</span><span class="ap-pill">Final say: ${esc(P.owner || "Alexander Awuku")}</span>${P.updated ? `<span class="ap-pill">Saved ${esc(P.updated)}</span>` : ""}</div>
      ${postingRules()}
      ${hourlyCard()}
      ${depts.map(d => {
        const rs = P.rules.filter(r => r.dept === d);
        if (!rs.length) return "";
        return `<section class="ap-dept"><h2>${esc(d)}</h2>${rs.map(r => `
          <div class="ap-rule" data-rid="${esc(r.id)}">
            <div class="ap-id">${esc(r.id)}</div>
            <div><textarea data-f="task" aria-label="Rule ${esc(r.id)}">${esc(r.task)}</textarea>
              <div class="ap-ctl">
                <select data-f="line" aria-label="Line">${opts(LINES, r.line)}</select>
                <select data-f="setting" aria-label="Action setting">${opts(SETTINGS, r.setting)}</select>
                <select data-f="status" class="s-${esc(r.status)}" aria-label="Status">${opts(STATUS, r.status)}</select>
                <span class="ap-steps">${r.enforces ? `<b class="ap-rule-on">${r.status === "approved" && r.setting !== "block" ? "✓ On for" : "✕ Off for"}</b> every posting and joining step: ${esc(r.steps.join(", "))}` : r.steps.length ? "Controls: " + esc(r.steps.join(", ")) : "Not automated yet"}</span>
              </div></div>
          </div>`).join("")}</section>`;
      }).join("")}
      <section class="ap-dept"><h2>Add a rule</h2><div class="ap-rule"><div class="ap-id">+</div><div>
        <textarea id="ap-new" placeholder="What should happen?"></textarea>
        <div class="ap-ctl"><select id="ap-new-dept" aria-label="Department">${depts.map(d => `<option>${esc(d)}</option>`).join("")}</select>
        <button class="btn btn-ghost btn-sm" data-ap-add>+ Add (starts as Proposed)</button></div></div></div></section>
      <section class="ap-dept"><h2>What the plan stopped or asked (this browser)</h2><div style="padding:10px 14px">
        ${logRows.length ? `<ol class="ap-log">${logRows.map(l => `<li>${esc(String(l.t).replace("T", " ").slice(0, 16))} · ${esc(l.key)} · ${esc(l.v)}${l.why ? " (" + esc(l.why) + ")" : ""}</li>`).join("")}</ol>` : `<p class="muted">Nothing yet.</p>`}
      </div></section>
      <div class="ap-bar"><span class="muted" id="ap-state" style="margin-right:auto;align-self:center">${dirty ? "Unsaved changes" : "All changes saved"}</span>
        <button class="btn btn-sell" data-ap-save${dirty ? "" : " disabled"}>Save my rules</button></div>`;
  }

  function postingRules() {
    const rs = P.rules.filter(r => r.enforces);
    if (!rs.length) return "";
    return `<section class="ap-dept ap-prules"><h2>📌 Posting rules (apply to every post and join)</h2>${rs.map(r => `<div class="ap-prule"><span class="ap-id">${esc(r.id)}</span><div><b>${esc(String(r.task).split(":")[0])}</b> <span class="ap-pill ${on(r.id) ? "ok" : "no"}">${on(r.id) ? "✓ On" : "✕ Off"}</span><br><span class="muted">Owner: ${esc(r.owner || P.owner || "Alexander Awuku")} · change its Status below to switch it off.</span></div></div>`).join("")}</section>`;
  }
  function hourlyCard() {
    const h = P.hourly, last = lsGet(), notif = window.Notification ? Notification.permission : "unsupported";
    const n = (name, v, max) => `<input type="number" name="${name}" min="0" max="${max}" value="${esc(v)}" style="width:64px">`;
    return `<section class="ap-dept" id="ap-hourly"><h2>⏱ Hourly posting (rules M1 and M2)</h2><form class="ap-hr" style="padding:12px 14px;display:grid;gap:10px">
      <label class="ap-conf"><input type="checkbox" name="on"${h.on ? " checked" : ""}> Post every hour while this admin is open on your PC</label>
      <div class="ap-ctl">From ${n("start_hour", h.start_hour, 23)} to ${n("end_hour", h.end_hour, 24)} o'clock (Ghana time)</div>
      <div class="ap-ctl">Each hour: Instagram ${n("ig", h.per_hour.ig, HR_MAX)} · X ${n("x", h.per_hour.x, HR_MAX)} · TikTok ${n("tiktok", h.per_hour.tiktok, HR_MAX)} posts</div>
      <div class="ap-ctl"><label class="ap-conf"><input type="checkbox" name="desk_on"${h.desk.on ? " checked" : ""}> Student desk</label> <input name="desk_product" value="${esc(h.desk.product)}" style="width:90px"> into ${n("desk_groups", h.desk.groups, DESK_MAX)} new groups every ${n("desk_every", h.desk.every_hours, 24)} hours</div>
      <label class="ap-conf"><input type="checkbox" name="notify"${h.notify ? " checked" : ""}> Alert me on this PC when posting starts</label>
      <p class="muted" style="margin:0;font-size:13px">Safe limits: up to ${HR_MAX} posts an hour per network and ${DESK_MAX} groups per desk session. Faster than this, Facebook, Instagram and TikTok treat it as spam and can block the Page and your profile. Raise slowly, a little each week.
      ${last.ran ? `<br>Last hourly run: ${esc(String(last.ran).replace("T", " ").slice(0, 16))}${last.desk ? ` · last desk run: ${esc(String(last.desk).replace("T", " ").slice(0, 16))}` : ""}` : ""}</p>
      <div class="ap-ctl"><button type="button" class="btn btn-sell btn-sm" data-ap-hr-save>Save hourly posting</button>
        <button type="button" class="btn btn-ghost btn-sm" data-ap-hr-run>▶ Run this hour now</button>
        ${notif === "default" ? `<button type="button" class="btn btn-ghost btn-sm" data-ap-hr-notify>🔔 Allow alerts</button>` : notif === "denied" ? `<span class="ap-steps">Alerts are blocked in this browser's site settings.</span>` : ""}</div>
    </form></section>`;
  }

  // ---------------------------------------------------------------- events
  document.addEventListener("click", async e => {
    if (e.target.closest("[data-aiplan]")) { e.preventDefault(); show(); return; }
    if (screen.hidden || !P) return;
    if (e.target.closest("[data-ai-refresh]")) { await refreshAiStatus(); return; }
    if (e.target.closest("[data-ai-test]")) {
      if (!window.confirm("Send one short test prompt to the configured AI provider? This uses one request and may count against provider limits or billing.")) return;
      aiTestMessage = "Testing the configured provider…"; render();
      try {
        const result = await A().backendSigned({ action: "muse", mode: "assistant", messages: [{ role: "user", text: "Reply with exactly: FA Vision AI connection is working." }] });
        if (!result || !result.ok) throw new Error(result && result.error === "no_ai_key" ? "No usable AI key is configured." : "The AI test failed. Refresh status and check the Apps Script logs.");
        aiTestMessage = `Connection verified · ${result.provider || "AI"}${result.model ? ` · ${result.model}` : ""}${result.ms ? ` · ${(result.ms / 1000).toFixed(1)}s` : ""}.`;
      } catch (err) {
        aiTestMessage = String(err && err.message || err);
      }
      render();
      return;
    }
    if (e.target.closest("[data-ap-pause]")) {
      const on = !P.paused;
      if (on && !window.confirm("Pause every automation now? Nothing will post, reply or renew until you press Resume.")) return;
      await save(on ? "AI plan: Pause All" : "AI plan: resume", cur => { cur.paused = on; cur.paused_at = on ? new Date().toISOString() : null; return cur; });
      return;
    }
    if (e.target.closest("[data-ap-save]")) {
      const mine = JSON.parse(JSON.stringify(P.rules));
      await save("AI plan: rules updated by Alexander", cur => {
        const byId = Object.fromEntries(mine.map(r => [r.id, r]));
        cur.rules = cur.rules.map(r => byId[r.id] ? Object.assign(r, byId[r.id]) : r);
        mine.forEach(r => { if (!cur.rules.some(x => x.id === r.id)) cur.rules.push(r); });
        return cur;
      });
      return;
    }
    if (e.target.closest("[data-ap-hr-notify]")) { try { await Notification.requestPermission(); } catch (x) { /* */ } render(); return; }
    if (e.target.closest("[data-ap-hr-run]")) {
      const r = runHour(true);
      if (r !== "started") toast({ paused: "Pause All is on.", busy: "A run is already going.", nothing: "Nothing to post: rules M1/M2 are off or set to 0.", "not ready": "Open the Social autopilot once so the add-on connects, then try again." }[r] || r, true);
      return;
    }
    if (e.target.closest("[data-ap-hr-save]")) {
      const f = $("#ap-hourly form"), num = (k, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(f[k].value) || 0)));
      const h = { on: f.on.checked, notify: f.notify.checked, start_hour: num("start_hour", 0, 23), end_hour: num("end_hour", 1, 24),
        per_hour: { ig: num("ig", 0, HR_MAX), x: num("x", 0, HR_MAX), tiktok: num("tiktok", 0, HR_MAX) },
        desk: { on: f.desk_on.checked, product: (f.desk_product.value || "FAV-014").trim().toUpperCase(), groups: num("desk_groups", 1, DESK_MAX), every_hours: num("desk_every", 1, 24) } };
      if (h.end_hour <= h.start_hour) return toast("The end hour must be after the start hour.", true);
      await save("AI plan: hourly posting updated by Alexander", cur => { cur.hourly = h; return cur; });
      return;
    }
    if (e.target.closest("[data-ap-add]")) {
      const task = ($("#ap-new").value || "").trim();
      if (!task) return toast("Type what the rule should do first.", true);
      const dept = $("#ap-new-dept").value;
      const pre = (dept[0] || "X").toUpperCase();
      let n = 1; while (P.rules.some(r => r.id === pre + n)) n++;
      P.rules.push({ id: pre + n, dept, task, line: "draft", setting: "approve", status: "proposed", steps: [] });
      dirty = true; render();
    }
  });
  function edit(e) {
    if (screen.hidden || !P) return;
    const row = e.target.closest && e.target.closest("[data-rid]"), f = e.target.dataset && e.target.dataset.f;
    if (!row || !f) return;
    const r = P.rules.find(x => x.id === row.dataset.rid);
    if (!r) return;
    r[f] = e.target.value;
    if (f === "status") e.target.className = "s-" + r.status;
    if (!dirty) {
      dirty = true;
      const b = $("[data-ap-save]"); if (b) b.disabled = false;
      const s = $("#ap-state"); if (s) s.textContent = "Unsaved changes";
    }
  }
  document.addEventListener("input", edit);
  document.addEventListener("change", edit);
  window.addEventListener("beforeunload", e => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });

  // Load once the admin is ready, so the autopilot can check the rules without opening this screen.
  (function warm(tries) {
    if (A().readJsonFile) load().then(badge).catch(() => {});
    else if (tries < 40) setTimeout(() => warm(tries + 1), 500);
  })(0);

  window.FAV_AIPLAN = { open: show, load, gate, decide, paused, on, render, runHour, _test: { set: p => { P = normalise(p); asked = {}; }, state: () => P, hourlySteps, hourlyTick } };
})();

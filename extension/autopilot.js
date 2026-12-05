// FA Vision Autopilot: runs on facebook.com, but only in a tab the FA Vision
// admin opened with a job. The admin hands the job to the add-on's background
// script, which keeps it for this tab (so Facebook's www → web redirect can't
// lose it). Older admins put it in the address (#favauto=…); that still works. Jobs:
//   post   – post today's listing into each queued group, pausing between groups
//   renew  – renew each queued Marketplace listing, in batches with a pause
//   import – read the list of groups you've joined
// When the job ends (or Facebook shows any warning) it returns to the admin
// with what happened, and the admin saves it.
(async () => {
  const KEY = "favauto";
  // Sleep that keeps time when the tab is hidden, minimised or the screen is locked: the add-on's
  // background (5.2+) does the waiting in short steps, because the browser slows timers in hidden tabs
  // to once a minute. Older add-ons don't answer, so it falls back to a normal timer.
  let bgSleepOk = true;
  const sleep = ms => new Promise(done => {
    const end = Date.now() + ms;
    let finished = false;
    const complete = () => { if (!finished) { finished = true; done(); } };
    const remaining = () => Math.max(0, end - Date.now());
    const tick = () => {
      const left = remaining();
      if (left <= 0) return complete();
      if (!bgSleepOk) return setTimeout(complete, left);
      let answered = false;
      const fallback = setTimeout(() => {
        if (answered || finished) return;
        answered = true;
        bgSleepOk = false;
        setTimeout(complete, remaining());
      }, left + 1500);
      try {
        chrome.runtime.sendMessage({ type: "sleep", ms: Math.min(left, 20000) }, r => {
          if (answered || finished) return;
          answered = true;
          clearTimeout(fallback);
          if (chrome.runtime.lastError || !r || !r.slept) bgSleepOk = false;
          if (bgSleepOk) tick();
          else setTimeout(complete, remaining());
        });
      } catch (e) {
        if (answered || finished) return;
        answered = true;
        clearTimeout(fallback);
        bgSleepOk = false;
        setTimeout(complete, remaining());
      }
    };
    tick();
  });
  const rand = (a, b) => Math.round(a + Math.random() * (b - a));

  // ------------------------------------------------------------- job (kept by the background script, per tab)
  const bg = msg => new Promise(res => { try { chrome.runtime.sendMessage(msg, r => res(r || {})); } catch (e) { res({}); } });
  let job = null;
  // Dialog handler context: "Discard post?" may discard only OUR unsent text from this job.
  const DCTX = () => ({ ours: () => { try { const it = job && job.q && job.q[job.i]; const want = it && String(it.text || it.description || "").slice(0, 30).trim(); const box = [...document.querySelectorAll("[contenteditable=true],textarea")].map(e => e.innerText || e.value || "").join(" "); return !!want && box.includes(want); } catch (e) { return false; } } });
  const m = location.hash.match(/favauto=([^&]+)/);
  try {
    const fresh = m ? JSON.parse(decodeURIComponent(m[1])) : null;
    const stored = (await bg({ type: "getJob" })).job || null;
    if (fresh && !(stored && stored.id === fresh.id)) { job = fresh; job.navFor = 0; }   // already on the first page
    else job = stored;
  } catch (e) { job = null; }
  if (!job || !job.kind) return;                       // not an autopilot tab: do nothing
  if (!/^(post|renew|import|declines|grow)$/.test(job.kind)) return;   // other jobs belong to engage.js, marketplace.js, profile.js, boost.js and the other scripts
  if (m) history.replaceState(history.state, "", location.pathname + location.search);
  job.i = job.i || 0;
  job.res = job.res || [];
  const save = () => bg({ type: "saveJob", job });
  await save();

  // ------------------------------------------------------------- status box with a Stop button
  let stopAsked = false;
  function box(msg, bad) {
    let d = document.getElementById("favautobox");
    if (!d) {
      d = document.createElement("div");
      d.id = "favautobox";
      d.style.cssText = "position:fixed;z-index:2147483647;left:16px;bottom:16px;max-width:400px;padding:14px 16px;border-radius:12px;font:600 14px/1.45 system-ui,sans-serif;color:#fff;box-shadow:0 10px 30px rgba(0,0,0,.35);display:flex;gap:12px;align-items:flex-start";
      const t = document.createElement("span"); t.id = "favautomsg"; t.style.flex = "1";
      const b = document.createElement("button");
      b.textContent = "Stop";
      b.style.cssText = "flex:0 0 auto;border:0;border-radius:8px;padding:6px 12px;font:700 13px system-ui;background:#fff;color:#c62828;cursor:pointer";
      b.onclick = () => { stopAsked = true; finish("Stopped by you."); };
      d.append(t, b);
      document.body.appendChild(d);
    }
    d.style.background = bad ? "#c62828" : "#0d55af";
    document.getElementById("favautomsg").textContent = "FA Vision autopilot · " + msg;
  }

  async function finish(stopped) {
    const out = { kind: job.kind, id: job.id, res: job.res, stopped: stopped || null, switched: job.switched || null, actor: job.actor || null, then: job.then || null, groups: job.groups || null, dry: !!job.dry, snapshot: job.snapshot || null, mode: job.mode || null,
      ...(job.as ? { as: job.as } : {}), ...(job.rb ? { rb: job.rb } : {}), ...(job.relay ? { relay: true, rb: job.rb || null, dropped: job.dropped || [], turn: job.turn || 0, kwi: job.kwi || {}, skipBy: job.skipBy || {}, home: job.home || null, more: !!job.more } : {}) };
    if (window.FAV_DIALOGS) { const dl = window.FAV_DIALOGS.log(); if (dl.length) out.dialogs = dl; }
    await bg({ type: "clearJob" });
    if (window.FAV_DIALOGS) window.FAV_DIALOGS.leaving();
    location.href = job.back + "#favauto-done=" + encodeURIComponent(JSON.stringify(out));
  }

  // Any of these on screen means Facebook is limiting the account: stop at once.
  const WARN = /temporarily blocked|temporarily restricted|you('|’)re restricted|your account (has been |is )?restricted|we limit how often|you can('|’)t use this feature|you can('|’)t post right now|try again later|suspicious activity|confirm your identity/i;
  function warning() {
    { const dg = window.FAV_DIALOGS && window.FAV_DIALOGS.tick(DCTX()); if (dg && dg.stop) return dg.stop; }   // shared dialog handler (extension/dialogs.js)
    const t = (document.querySelector("[role=dialog]") || document.body).innerText || "";
    const hit = t.match(WARN);
    return hit ? hit[0] : null;
  }

  // No access to post (this group, or this profile for now) → switch to another Facebook profile / Page and
  // try the same group again (job.sw_on, order job.sw_profiles, at most job.sw_max switches a run). Security
  // checks ("confirm your identity", "suspicious activity") are NOT in this list: they still stop the run.
  const NOPOST = /you can('|’)t post (right now|in this group|here|to this group)|only admins( and moderators)? (can|are allowed to) post|posting (has been |is )?(turned off|disabled|paused|limited)|you('|’)re (temporarily )?(blocked|restricted) from posting|you can('|’)t use this feature|we limit how often|temporarily (blocked|restricted)|you('|’)re restricted|your account (has been |is )?restricted/i;
  function noPost() {
    const t = (document.querySelector("[role=dialog]") || document.querySelector("[role=main]") || document.body).innerText || "";
    const hit = t.match(NOPOST);
    return hit ? hit[0] : null;
  }
  // Brand posts (item.as = that brand's Page name, set by the admin from data/brands.json) never fall back to
  // another profile: posting a brand's ad under the wrong name is worse than skipping it.
  const canSwitch = () => job.sw_on !== false && !(job.q && job.q[job.i] && job.q[job.i].as) && (job.switched || []).filter(x => !x.brand).length < (Number(job.sw_max) || 3);
  const sameName = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();
  async function startSwitch(reason, target) {
    job.sw = { stage: "menu", reason, at: job.i, ...(target ? { target } : {}) };
    job.tried = job.tried || [];
    if (job.actor && !job.tried.includes(job.actor)) job.tried.push(job.actor);
    job.navFor = -1;
    await save();
    box(target ? `Switching to ${target} (${reason})…` : `No access to post ("${reason}"). Switching to another profile…`, !target);
    await sleep(1500);
    if (window.FAV_DIALOGS) window.FAV_DIALOGS.leaving();
    location.href = "https://www.facebook.com/";
  }
  // Runs on facebook.com home while job.sw is set. Returns true when it moved on (switched or gave up).
  async function doSwitch() {
    const sw = job.sw, tried = job.tried || [];
    const fail = async why => {
      job.sw = null; job.navFor = -1;
      job.switched = (job.switched || []).concat({ from: job.actor || "", to: null, why: sw.reason, t: new Date().toISOString(), fail: why, ...(sw.target ? { brand: true } : {}) });
      await save();
      return { ok: false, why, target: sw.target || null };
    };
    if (sw.stage === "after") {
      job.sw = null; job.navFor = -1;
      job.switched = (job.switched || []).concat({ from: sw.from || tried[tried.length - 2] || "", to: job.actor, why: sw.reason, t: new Date().toISOString(), ...(sw.target ? { brand: true } : {}) });
      await save();
      return { ok: true };
    }
    box("Opening your profiles…");
    await sleep(rand(1500, 2500));
    const menu = await waitFor(() => findBtn(/^(your profile|account controls and settings|account|switch profiles?)$/i), 15000);
    if (!menu) return fail("couldn't find the profile menu");
    menu.click();
    const all = await waitFor(() => findBtn(/see all profiles|switch profiles?|see more profiles/i), 8000);
    if (all) { all.click(); await sleep(rand(1200, 2000)); }
    const root = await waitFor(() => [...document.querySelectorAll("[role=dialog],[role=menu]")].filter(visible).pop(), 8000) || document;
    const skip = /^(see all profiles|see more profiles|switch profiles?|create (new )?(profile|page)|settings|log out|close|back|help)/i;
    const nameOf = el => ((el.getAttribute("aria-label") || el.innerText || "").split("\n")[0] || "").replace(/^switch to\s+/i, "").trim();
    const items = [...root.querySelectorAll('[role=radio],[role=menuitemradio],[role=button],[role=link],[role=menuitem]')]
      .filter(el => visible(el) && nameOf(el) && !skip.test(nameOf(el)) && nameOf(el).length < 80);
    const current = items.find(el => el.getAttribute("aria-checked") === "true" || el.getAttribute("aria-current") === "true");
    if (current && !job.actor) { job.actor = nameOf(current); if (!tried.includes(job.actor)) tried.push(job.actor); }
    if (current && !job.home) job.home = nameOf(current);           // the profile the run started as: switched back to at the end
    let pick;
    if (sw.target) {                                                  // brand switch: exactly that Page
      if (current && sameName(nameOf(current), sw.target)) { job.actor = nameOf(current); job.sw = null; job.navFor = -1; await save(); document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); return { ok: true }; }
      pick = items.find(el => sameName(nameOf(el), sw.target)) || items.find(el => nameOf(el).toLowerCase().includes(String(sw.target).toLowerCase()));
      if (!pick) return fail(`"${sw.target}" isn't in your profile list`);
    } else {
      const usable = items.filter(el => el !== current && !tried.includes(nameOf(el)));
      const want = (job.sw_profiles || []).map(x => String(x).trim().toLowerCase()).filter(Boolean);
      pick = want.length
        ? want.map(w => usable.find(el => nameOf(el).toLowerCase() === w || nameOf(el).toLowerCase().includes(w))).find(Boolean)
        : usable[0];
      if (!pick) return fail(want.length ? "none of your chosen profiles is left to try" : "no other profile or Page to switch to");
    }
    const name = nameOf(pick);
    job.sw.from = job.actor || (current ? nameOf(current) : "");
    job.actor = name; job.tried = tried.concat(name); job.sw.stage = "after";
    await save();
    box(`Switching to ${name}…`);
    pick.click();
    await sleep(rand(5000, 7000));               // Facebook usually reloads here; the next load finishes the switch
    if (job.sw && job.sw.stage === "after") return doSwitch();
    return { ok: true };
  }

  // Quality gate (same rule as admin/captions.js ensure): never post a blank description. Real text =
  // what's left without hashtags, @mentions and links; 15+ characters needed.
  const realLen = t => { const m = String(t || "").replace(/https?:\/\/\S+/g, "").replace(/[#@][\p{L}\p{N}_.]+/gu, "").replace(/\s+/g, " ").trim(); return /^(no description|add (a )?description)\.?$/i.test(m) ? 0 : m.length; };
  const tagged = t => /(^|\s)#[\p{L}\p{N}_]{2,}/u.test(String(t || ""));
  const BLANK = "blank description — not posted";
  const NOSTAMP = "no brand stamp — not posted";   // rule P1: every picture shows the posting brand's name + logo (admin/brandstamp.js sets it.stamp)
  const visible = el => !!el && el.getClientRects().length > 0;
  const matches = (el, re) => [
    el.getAttribute("aria-label"), el.getAttribute("aria-placeholder"),
    el.getAttribute("data-placeholder"), el.getAttribute("title"), el.innerText
  ].some(value => re.test((value || "").trim()));
  function findBtn(re, root) {
    return [...(root || document).querySelectorAll('[role=button],button,[role=menuitem],[role=link]')]
      .find(b => visible(b) && matches(b, re));
  }
  function postEditor() {
    const editors = [...document.querySelectorAll('[contenteditable=true],textarea')].filter(visible);
    return editors.find(el => {
      const label = [
        el.getAttribute("aria-label"), el.getAttribute("aria-placeholder"),
        el.getAttribute("data-placeholder"), el.getAttribute("placeholder")
      ].filter(Boolean).join(" ");
      if (/comment|reply|search/i.test(label)) return false;
      if (/write something|what('|’|â€™)s on your mind|create (a )?post|start discussion|write a post|post to|compose/i.test(label)) return true;
      const dialog = el.closest('[role=dialog]');
      return !!dialog && !!findBtn(/^post$/i, dialog);
    });
  }
  // The photo comes through the add-on's background script (Facebook's page blocks downloads from other sites).
  function getImage(url) {
    return new Promise((res, rej) => chrome.runtime.sendMessage({ type: "image", url }, r => (r && r.dataUrl ? res(r.dataUrl) : rej(new Error((r && r.error) || "no image")))));
  }
  async function waitFor(fn, ms) {
    if (window.FAV_DIALOGS) window.FAV_DIALOGS.tick(DCTX());
    for (let t = 0; t < ms; t += 250) {
      if (window.FAV_DIALOGS && t % 1000 < 300) window.FAV_DIALOGS.tick(DCTX());
      if (stopAsked) return null;
      const v = fn();
      if (v) return v;
      await sleep(250);
    }
    return null;
  }
  async function countdown(secs, text) {
    for (let s = secs; s > 0 && !stopAsked; s--) { box(`${text} ${s >= 60 ? Math.ceil(s / 60) + " min" : s + " s"}…`); await sleep(1000); }
  }
  // Navigate to `url` once for the current item, then carry on when that page loads.
  async function arrive(url) {
    if (job.navFor === job.i) return true;
    job.navFor = job.i;
    await save();
    if (window.FAV_DIALOGS) window.FAV_DIALOGS.leaving();
    location.href = url;
    return false;
  }

  // First comment under our own new group post: find the post in the feed by its first line,
  // open its comment box, type the comment and press Enter. Best effort: a miss never fails the post.
  async function firstComment(caption, text, n) {
    try {
      box(`${n}: adding the first comment…`);
      const key = String(caption).split("\n").map(x => x.trim()).find(x => x.length > 12) || "";
      const probe = key.slice(0, 40);
      const post = await waitFor(() => [...document.querySelectorAll('[role=feed] [role=article], [role=article]')]
        .find(a => visible(a) && !a.closest('[role=article] [role=article]') && (a.innerText || "").includes(probe)), 20000);
      if (!post) return "first comment not added (post not found)";
      post.scrollIntoView({ block: "center" });
      await sleep(rand(1200, 2200));
      const boxFor = () => [...post.querySelectorAll('[contenteditable=true][role=textbox]')].find(e => visible(e) && /comment/i.test(e.getAttribute("aria-label") || e.getAttribute("aria-placeholder") || "comment"));
      let input = boxFor();
      if (!input) { const cb = findBtn(/^(leave a )?comment$/i, post); if (cb) { cb.click(); input = await waitFor(boxFor, 6000); } }
      if (!input) return "first comment not added (no comment box)";
      input.focus();
      await sleep(400);
      document.execCommand("insertText", false, text);
      await sleep(600);
      if (!(input.innerText || "").trim()) return "first comment not added (couldn't type)";
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }));
      const sent = await waitFor(() => !(input.innerText || "").trim(), 8000);
      await sleep(1200);
      return sent ? "first comment added" : "first comment not added (Enter didn't send)";
    } catch (e) { return "first comment not added"; }
  }

  // ------------------------------------------------------------- membership questions (every join path: daily grow + Profile relay)
  // After "Join", Facebook may open a dialog with the group's questions. answerQuestions() fills it from the
  // acting profile's own brand data (job.qa[profile name], else job.qa_default; sent by the admin from
  // data/brands.json + data/business.json): rules boxes ticked, yes/agree/seller options picked, short honest
  // answers for why/where/how found/follow the rules, phone/email ONLY from the brand's stored public contacts.
  // Anything asking for passwords, ID numbers, bank/card/MoMo details, payment or inviting friends — or a required
  // question it can't answer truthfully — cancels that join: { status: "manual", qs: [question] }. Answered and
  // submitted → { status: "pending", qa: [{ q, a }] } (counts once the group's admin accepts). dry (Test) fills
  // the dialog but never presses Submit → { status: "test", qa }. Never clicks anything outside the dialog.
  const FORBID_Q = /password|passcode|\bpin\b|\botp\b|verification code|\bid (number|no|card)|ghana ?card|national id|passport|social security|\bssn\b|\bbank\b|account (number|no)|card (number|details|no)|\bcvv\b|\bmomo\b|mobile money|payment|\bpay\b|\bfee\b|send money|invite|add (\d+ )?friends|tag (\d+ )?friends|refer (\d+ )?(friends|people)/i;
  const pickOne = a => a[Math.floor(Math.random() * a.length)];
  // The acting profile's answers; actor not known yet (no switch in this run) → the main profile's (F.A Vision).
  function qaProfile() { const all = job.qa || {}; const k = job.actor && Object.keys(all).find(n => sameName(n, job.actor)); return (k && all[k]) || job.qa_default || null; }
  function answerText(q, b) {
    const ql = String(q || "").toLowerCase();
    if (FORBID_Q.test(ql)) return { manual: "asks for private, payment or invite details" };
    if (/e-?mail/.test(ql)) return b && b.email ? { a: b.email } : { manual: "asks for an email (none stored for this brand)" };
    if (/phone|whatsapp|mobile|contact|number/.test(ql)) return b && b.wa ? { a: b.wa } : { manual: "asks for a phone number (none stored for this brand)" };
    if (/how did you (find|hear|know|come|get)|where did you (find|hear|see)|who (invited|referred|added)|referr?ed|find (this|the|our) group|hear about/.test(ql))
      return { a: /who/.test(ql) ? "No one, I found the group on Facebook search." : pickOne(["Facebook search", "Through Facebook search.", "I found it on Facebook search."]) };
    if (/rule|agree|spam|respect|abide|comply|guideline|promise|will you|do you accept/.test(ql)) return { a: pickOne(["Yes, I will follow the group rules.", "Yes. I'll follow the rules and won't spam.", "Yes, I agree to follow the group rules."]) };
    if (!b) return null;
    if (/buyer|seller/.test(ql)) return { a: pickOne([`Seller (and buyer too): ${b.name} sells ${b.what}.`, `Both. ${b.name} sells ${b.what} and buys from members too.`]) };
    if (/where|location|locat|city|town|country|based|\bfrom\b|live|reside|region|area/.test(ql)) return { a: b.place };
    if (/name/.test(ql) && /business|page|shop|company|brand|store/.test(ql)) return { a: b.name };
    if (/why|join|reason|purpose|interest|what do you (sell|do|deal)|business|\bbuy|\bsell|intend|plan to|hope|tell us about/.test(ql))
      return { a: pickOne([`${b.name} sells ${b.what}. We'd like to share genuine deals with members and buy from them too.`, `We sell ${b.what} (${b.name}) and want to share good offers with the group.`, `${b.name} here: we deal in ${b.what} and would love to connect with buyers and sellers in the group.`]) };
    return null;
  }
  async function answerQuestions(dlg, dry) {
    const b = qaProfile(), qa = [], qs = [];
    let manual = null;
    const textOf = el => ((el && (el.innerText || el.textContent)) || "").trim();
    const firstLine = s => String(s || "").split("\n").map(x => x.trim()).filter(Boolean)[0] || "";
    function qText(el, skipTexts) {
      const al = el.getAttribute("aria-label");
      if (al && al.length > 3 && !/^(write an answer|answer|type here|write something)/i.test(al)) return al.trim();
      const lb = el.getAttribute("aria-labelledby");
      if (lb) { const t = lb.split(/\s+/).map(id => textOf(document.getElementById(id))).join(" ").trim(); if (t) return t; }
      if (el.id) { const l = dlg.querySelector(`label[for="${CSS.escape(el.id)}"]`); if (l && textOf(l)) return textOf(l); }
      let c = el;
      for (let k = 0; k < 6 && c && c !== dlg; k++) {
        c = c.parentElement;
        let rest = textOf(c);
        for (const s of (skipTexts || []).concat(textOf(el))) if (s) rest = rest.split(s).join("\n");
        const line = firstLine(rest);
        if (line.length > 3) return line;
      }
      return "";
    }
    const required = (el, q) => el.getAttribute("aria-required") === "true" || el.required || /\*|\brequired\b/i.test(q);
    const setVal = (el, v) => {
      el.focus();
      if (el.isContentEditable) { document.execCommand("selectAll", false, null); document.execCommand("insertText", false, v); return; }
      const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value").set.call(el, v);
      el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true }));
    };
    const isOn = el => el.getAttribute("aria-checked") === "true" || el.checked === true;
    if (dlg.querySelector("input[type=password]")) manual = "the dialog asks for a password";
    // 1. free-text answers
    const fields = [...dlg.querySelectorAll('textarea, input[type=text], input[type=email], input[type=tel], input:not([type]), [contenteditable=true][role=textbox]')].filter(visible).filter(el => !/search/i.test(el.getAttribute("aria-label") || ""));
    for (const el of fields) {
      if (manual) break;
      const q = qText(el);
      const r = answerText(q, b);
      if (r && r.manual) { manual = r.manual; qs.push(q); break; }
      if (!r) { if (required(el, q)) { manual = "a required question it can't answer truthfully"; qs.push(q); } continue; }
      setVal(el, r.a); qa.push({ q: q.slice(0, 200), a: r.a });
      await sleep(rand(500, 1100));
    }
    // 2. multiple choice / yes-no: radio groups
    const radios = [...dlg.querySelectorAll('[role=radio], input[type=radio]')].filter(el => visible(el) || el.type === "radio");
    const groups = new Map();
    for (const r of radios) { const g = r.closest("[role=radiogroup]") || (r.name && r.form) || r.parentElement.parentElement; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(r); }
    for (const [g, opts] of groups) {
      if (manual) break;
      if (opts.some(isOn)) continue;
      const optText = o => (o.getAttribute("aria-label") || textOf(o) || textOf(o.closest("label")) || textOf(o.parentElement)).trim();
      const texts = opts.map(optText);
      const q = (g.getAttribute && g.getAttribute("aria-label")) || qText(opts[0], texts) || "";
      if (FORBID_Q.test(q)) { manual = "asks for private, payment or invite details"; qs.push(q); break; }
      const good = /\b(yes|i agree|agree|i will|accept|i do|both|seller|business|vendor|follow|sure)\b/i, bad = /\b(no|not|disagree|won'?t|never|decline)\b/i;
      let i = /buyer|seller/i.test(q) ? texts.findIndex(t => /both/i.test(t)) : -1;
      if (i < 0 && /buyer|seller/i.test(q)) i = texts.findIndex(t => /seller|business|vendor/i.test(t));
      if (i < 0) i = texts.findIndex(t => good.test(t) && !bad.test(t));
      if (i < 0 && b && b.place) { const words = b.place.toLowerCase().split(/[\s,]+/).filter(w => w.length > 3); i = texts.findIndex(t => words.some(w => t.toLowerCase().includes(w))); }
      if (i < 0) { manual = "a multiple-choice question it can't answer truthfully"; qs.push(q); break; }
      opts[i].click(); qa.push({ q: q.slice(0, 200), a: texts[i] });
      await sleep(rand(400, 900));
    }
    // 3. checkboxes: rules / terms / "I agree" (other multi-select boxes only when they agree or say seller/business)
    for (const cb of [...dlg.querySelectorAll('[role=checkbox], input[type=checkbox]')]) {
      if (manual) break;
      if (isOn(cb)) continue;
      const t = (cb.getAttribute("aria-label") || textOf(cb.closest("label")) || textOf(cb) || qText(cb)).trim();
      if (FORBID_Q.test(t)) continue;
      if (/agree|rules|terms|i will|accept|confirm|understand|seller|business/i.test(t)) { cb.click(); qa.push({ q: t.slice(0, 200), a: "✓ ticked" }); await sleep(rand(300, 700)); }
    }
    const closeDialog = async () => {
      const close = findBtn(/^close$|^cancel$|^not now$/i, dlg); if (close) close.click(); await sleep(1200);
      const d2 = [...document.querySelectorAll("[role=dialog]")].filter(visible).pop();
      const exit = d2 && findBtn(/^(exit|discard|leave|exit without (submitting|answering))$/i, d2); if (exit) exit.click();
      await sleep(800);
    };
    if (manual) { await closeDialog(); return { status: "manual", why: manual, qs: qs.filter(Boolean).map(x => x.slice(0, 200)), qa }; }
    if (dry) { await sleep(1500); await closeDialog(); return { status: "test", qa, why: "Test only: answers filled, Submit not pressed" }; }
    const submit = await waitFor(() => { const s = findBtn(/^(submit|send|join group|request to join|done)$/i, dlg); return s && s.getAttribute("aria-disabled") !== "true" ? s : null; }, 6000);
    if (!submit) { await closeDialog(); return { status: "manual", why: "the Submit button stayed off (a question is still unanswered)", qs: [firstLine(textOf(dlg)).slice(0, 200)], qa }; }
    submit.click();
    await sleep(2500);
    if (document.contains(dlg) && visible(dlg) && findBtn(/^(submit|send)$/i, dlg)) { await closeDialog(); return { status: "manual", why: "Facebook didn't accept the answers", qs: [firstLine(textOf(dlg)).slice(0, 200)], qa }; }
    return { status: "pending", qa };
  }
  // The dialog (if any) after pressing Join → status for that join.
  async function afterJoin(row) {
    const dlg = [...document.querySelectorAll("[role=dialog]")].find(visible);
    if (dlg && /question|answer|rules|agree/i.test(dlg.innerText || "")) {
      if (job.qa_on === false) {                     // rule P2 switched off in 🧭 AI Plan: leave the questions for Alexander
        const close = findBtn(/^close$|^cancel$|^not now$/i, dlg); if (close) close.click(); await sleep(1200);
        const exit = findBtn(/^(exit|leave|discard)$/i); if (exit) exit.click();
        return { status: "questions", why: "Join request needs answers (automatic answers are off in AI Plan)" };
      }
      return answerQuestions(dlg, !!job.dry);
    }
    const t = (row.innerText || "");
    return { status: /cancel request|pending|requested/i.test(t) ? "pending" : /joined|visit|view group|member/i.test(t) ? "joined" : "pending" };
  }

  await sleep(1500);
  box("Starting…");

  // ============================================================= Profile relay, join phase (job.kind "grow", job.relay)
  // The ticked profiles / Pages take turns: profile A joins one group, switch, profile B joins one, … until
  // job.limit groups are joined (pending requests don't count) or job.batch attempts are made (then it hands
  // back with more: true so the admin saves the log and starts the next batch). A profile Facebook limits
  // ("can't join right now", "temporarily blocked", …) is dropped for the day; security checks stop the run.
  const ACCOUNT = /suspicious activity|confirm your identity|security check|account (has been |is )?(disabled|locked|suspended)/i;
  const JOINLIMIT = /can('|’)t join|joined too many|join.*limit|try again later|temporarily|restricted|we limit how often|you can('|’)t use this feature/i;
  if (job.kind === "grow" && job.relay) {
    job.dropped = job.dropped || []; job.turn = job.turn || 0; job.skipBy = job.skipBy || {}; job.kwi = job.kwi || {}; job.step = job.step || 0;
    const joined = () => job.res.filter(r => r.status === "joined").length;
    const tries = () => job.res.filter(r => r.status !== "failed").length;
    const alive = () => (job.profiles || []).filter(p => !job.dropped.some(d => sameName(d, p)));
    const whoNow = () => { const a = alive(); return a.length ? a[job.turn % a.length] : null; };
    const kwOf = who => job.kwi[who] || 0;
    const end = async (why, final) => {
      if (final && job.home && job.actor && !sameName(job.actor, job.home) && !job.returned) { job.returned = true; job.endWhy = why || null; await save(); return startSwitch("back to your main profile", job.home); }
      box(`Relay: ${joined()} joined. Going back to your admin…`); await sleep(1500); return finish(why || job.endWhy || null);
    };
    const drop = async (who, why) => {
      job.dropped.push(who);
      job.res.push({ g: null, name: "", status: "failed", as: who, drop: true, why: `${who} dropped for today: ${why}`, t: new Date().toISOString() });
      await save();
      box(`${who} can't join more groups today ("${why}"). Carrying on with the others…`, true); await sleep(2500);
    };
    // One page load per step: job.step counts the steps, job.navStep is the step the current page was opened for.
    const go = async () => {
      job.step++; job.navFor = -1; await save();
      const nw = whoNow();
      if (nw && !sameName(nw, job.actor)) return startSwitch(`${nw}'s turn`, nw);
      location.reload();
    };
    if (job.sw) {
      const target = job.sw.target;
      const r = await doSwitch();
      if (job.returned) return finish(job.endWhy || null);
      if (!r.ok) { await drop(target, `couldn't switch to it (${r.why})`); job.step++; await save(); }
    }
    if (!alive().length) return end("Every profile was limited by Facebook today (or none could be switched to). Try again tomorrow, or press Skip to posting.", true);
    if (joined() >= job.limit) return end(null, true);
    if (tries() >= (job.batch || 10)) { job.more = !job.dry; await save(); return end(null, !!job.dry); }
    const who = whoNow();
    if (kwOf(who) >= job.q.length) { await drop(who, "no more big groups found for it with your search words"); return go(); }
    if (!sameName(who, job.actor)) return startSwitch(`${who}'s turn`, who);
    const it = job.q[kwOf(who)];
    if (job.navStep !== job.step) { job.navStep = job.step; await save(); location.href = it.url; return; }
    await sleep(rand(3500, 5500));
    let w = warning();
    if (w && ACCOUNT.test(w)) return finish(`Facebook showed "${w}". The relay stopped.`);
    if (w) { await drop(who, w); return go(); }
    const skip = new Set(job.skip || []);           // every profile joins DIFFERENT groups (40 distinct new groups in all)
    const deny = job.deny ? new RegExp(job.deny, "i") : null;
    const num = s => { const m = String(s).match(/([\d.,]+)\s*([KkMm])?\s*members/); if (!m) return 0; const n = parseFloat(m[1].replace(/,/g, "")); return Math.round(n * ({ k: 1e3, m: 1e6 }[(m[2] || "").toLowerCase()] || 1)); };
    const local = new RegExp(job.local || "ghana|accra|kumasi|tema|kasoa|odorkor|weija|madina|legon|ashaiman|takoradi|\\bgh\\b", "i");
    const fits = r => r.members >= (job.minGlobal || job.min) || (r.members >= job.min && local.test(r.name));
    box(`Relay · ${who}: searching "${it.kw}"… ${joined()}/${job.limit} joined`);
    for (let t = 0; t < 4 && !stopAsked; t++) { window.scrollBy(0, 1500); await sleep(1500); }
    window.scrollTo(0, 0); await sleep(800);
    const rows = [], seen = new Set();
    for (const b of document.querySelectorAll('[role=button],button')) {
      if (!visible(b) || !/^join( group)?$/i.test((b.innerText || b.getAttribute("aria-label") || "").trim())) continue;
      let c = b;
      for (let k = 0; k < 12 && c; k++) { c = c.parentElement; if (c && /members/i.test(c.innerText || "") && c.querySelector('a[href*="/groups/"]')) break; }
      const a = c && c.querySelector('a[href*="/groups/"]'), mm = a && a.href.match(/\/groups\/([^/?#]+)/);
      if (!mm || seen.has(mm[1])) continue;
      seen.add(mm[1]);
      rows.push({ id: mm[1], name: (a.innerText || "").trim().split("\n")[0], members: num(c.innerText), btn: b, row: c });
    }
    const testQs = job.dry && job.test_join;      // Test: open ONE private group's questions (filled, never submitted)
    const r = rows.filter(x => x.name && fits(x) && !skip.has(x.id) && !(deny && deny.test(x.name)) && (!testQs || /private/i.test(x.row.innerText || ""))).sort((a, b) => b.members - a.members)[0];
    if (!r) { job.kwi[who] = kwOf(who) + 1; await save(); return go(); }   // nothing left here for this profile: its next search word
    job.skip = (job.skip || []).concat(r.id); job.skipBy[who] = (job.skipBy[who] || []).concat(r.id);
    const size = r.members >= 1e6 ? (r.members / 1e6).toFixed(1) + "M" : Math.round(r.members / 1e3) + "K";
    if (job.dry && !testQs) {
      job.res.push({ g: r.id, name: r.name, members: r.members, status: "test", as: who, why: "Test only: would join this group", url: `https://www.facebook.com/groups/${r.id}/`, t: new Date().toISOString() });
      job.turn++; await save(); box(`Test · ${who} would join ${r.name} (${size}). Not joining.`); await sleep(2500); return go();
    }
    box(`Relay · ${who}: joining ${r.name} (${size} members)… ${joined()}/${job.limit} joined`);
    r.btn.scrollIntoView({ block: "center" });
    await sleep(rand(1200, 2600));
    if (testQs) { job.test_join = false; await save(); }
    r.btn.click();
    await sleep(3000);
    w = warning();
    const dlgText = ([...document.querySelectorAll("[role=dialog]")].find(visible) || {}).innerText || "";
    if (w && ACCOUNT.test(w)) { job.res.push({ g: r.id, name: r.name, members: r.members, status: "failed", as: who, why: w, t: new Date().toISOString() }); await save(); return finish(`Facebook showed "${w}". The relay stopped.`); }
    if (w || JOINLIMIT.test(dlgText)) {
      const why = w || (dlgText.split("\n").map(x => x.trim()).find(x => JOINLIMIT.test(x)) || "").slice(0, 120) || "can't join right now";
      const close = findBtn(/^close$|^ok$|^cancel$/i, [...document.querySelectorAll("[role=dialog]")].find(visible) || undefined); if (close) close.click();
      job.res.push({ g: r.id, name: r.name, members: r.members, status: "failed", as: who, why, t: new Date().toISOString() });
      await drop(who, why); return go();
    }
    const a = await afterJoin(r.row);
    const status = testQs && a.status !== "test" && a.status !== "manual" ? "pending" : a.status;   // Test with no questions: Facebook sent a request
    job.res.push({ g: r.id, name: r.name, members: r.members, status, as: who, url: `https://www.facebook.com/groups/${r.id}/`, t: new Date().toISOString(), ...(a.why ? { why: a.why } : testQs && status === "pending" ? { why: "Test: this group had no questions, so Facebook sent a join request" } : {}), ...(a.qa && a.qa.length ? { qa: a.qa } : {}), ...(a.qs && a.qs.length ? { qs: a.qs } : {}) });
    job.turn++; await save();
    const label = { joined: "joined", pending: "asked to join (waiting for the group's admin)", manual: "needs a manual answer, skipped", test: "test: answers filled, not sent" }[status] || status;
    if (joined() < job.limit && tries() < (job.batch || 10)) await countdown(rand(job.pmin || 40, job.pmax || 100), `${who} ${label} · ${joined()}/${job.limit} joined. Next profile in`);
    if (stopAsked) return;
    return go();
  }

  // ============================================================= post into groups
  if (job.kind === "post" && job.sw) {
    let r;
    try { r = await doSwitch(); }
    catch (error) {
      const why = error && error.message ? error.message : String(error || "unknown error");
      const it = job.q[job.i];
      if (it) job.res.push({ g: it.g, p: it.p, ok: false, why: `No access to post; profile switching failed: ${why}`, t: new Date().toISOString() });
      await save();
      return finish(`Profile switching failed: ${why}. Nothing more was posted.`);
    }
    if (!r.ok && r.target && job.i >= job.q.length) return finish(`Couldn't switch back to ${r.target}: ${r.why}. Switch back by hand before the next run.`);
    if (!r.ok && r.target) {                       // brand Page not found: skip that brand's post, carry on with the rest
      const it = job.q[job.i];
      job.res.push({ g: it.g, p: it.p, ok: false, why: `Brand post for ${r.target} not posted: ${r.why}`, t: new Date().toISOString() });
      job.i++; job.skipAs = r.target; await save();
      if (job.i >= job.q.length) return finish();
      box(`Couldn't switch to ${r.target}. Skipping its posts…`, true); await sleep(2500);
    } else if (!r.ok) {
      const it = job.q[job.i];
      job.res.push({ g: it.g, p: it.p, ok: false, why: `No access to post; couldn't switch profile (${r.why})`, t: new Date().toISOString() });
      job.i++; await save();
      return finish(`No access to post and ${r.why}. Nothing more was posted.`);
    }
    box(`Now posting as ${job.actor}. Back to the group…`);
    await sleep(1500);
  }
  if (job.kind === "post") {
    // Brand posts may have switched the profile: switch back to the profile the run started as before finishing.
    if (job.i >= job.q.length) {
      if (job.home && job.actor && !sameName(job.actor, job.home) && !job.returned && (job.switched || []).some(x => x.brand && x.to)) { job.returned = true; await save(); return startSwitch("back to your main profile", job.home); }
      return finish();
    }
    const it = job.q[job.i];
    if (it.as && job.skipAs && sameName(it.as, job.skipAs)) {
      job.res.push({ g: it.g, p: it.p, ok: false, why: `Brand post for ${it.as} not posted: Page not found earlier in this run`, t: new Date().toISOString() });
      job.i++; job.navFor = -1; await save(); return location.reload();
    }
    if (it.as && !sameName(it.as, job.actor)) return startSwitch(`${it.as} post`, it.as);
    if (!(await arrive(it.url))) return;
    const asWho = () => job.actor && (job.switched || []).some(x => x.to) ? `posted as ${job.actor}` : "";
    const record = (ok, why) => { job.res.push({ g: it.g, p: it.p, ok, why: [why, ok && asWho()].filter(Boolean).join(" · "), t: new Date().toISOString(), ...(job.actor ? { as: job.actor } : {}) }); job.i++; save(); };
    const next = async ok => {
      if (job.i >= job.q.length) {
        if (job.home && job.actor && !sameName(job.actor, job.home) && !job.returned && (job.switched || []).some(x => x.brand && x.to)) { job.returned = true; await save(); return startSwitch("back to your main profile", job.home); }
        box("All done. Going back to your admin…"); await sleep(1500); return finish();
      }
      if (ok) await countdown(rand(job.min || 60, job.max || 180), `Posted ✓ (${job.res.filter(r => r.ok).length} so far). Next group in`);
      else await sleep(4000);
      if (stopAsked) return;
      await arrive(job.q[job.i].url);
    };
    const n = `Group ${job.i + 1} of ${job.q.length}`;
    if (realLen(it.text) < 15) { record(false, BLANK); box(`${n}: ${BLANK}. Skipping…`, true); return next(false); }
    if (it.img && !it.stamp) { record(false, NOSTAMP); box(`${n}: ${NOSTAMP}. Skipping…`, true); return next(false); }
    box(`${n}: opening ${it.name}…`);
    await sleep(rand(2500, 4500));
    let np = noPost(); if (np && canSwitch()) return startSwitch(np);
    let w = warning(); if (w) return finish(`Facebook showed "${w}". Nothing more was posted.`);

    let editor = postEditor();
    if (!editor) {
      const opener = await waitFor(() =>
        findBtn(/^(write something|write (a )?post|start discussion|create (a )?(public )?post|post to (group|the group)|what('|’)s on your mind)/i), 15000);
      if (!opener) {
        np = noPost();
        if (np && canSwitch()) return startSwitch(np);
        const why = findBtn(/^join group$/i) ? "Not a member of this group" : np ? `No access to post: ${np}` : "Couldn't find the post box";
        record(false, why); box(`${n}: ${why}. Skipping…`, true); return next(false);
      }
      opener.click();
      editor = await waitFor(postEditor, 12000);
    }
    if (!editor) { record(false, "Post box didn't open"); box(`${n}: post box didn't open. Skipping…`, true); return next(false); }
    const dialog = editor.closest("[role=dialog]") || document;
    editor.focus();
    document.execCommand("selectAll", false, null);
    document.execCommand("delete", false, null);
    await sleep(300);
    box(`${n}: typing the caption…`);
    const dt = new DataTransfer();
    dt.setData("text/plain", it.text);
    editor.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    await sleep(900);
    if (!editor.innerText.trim()) { document.execCommand("insertText", false, it.text); await sleep(600); }
    if (!editor.innerText.trim()) { record(false, "Couldn't type the caption"); box(`${n}: couldn't type. Skipping…`, true); return next(false); }

    // Photo: paste it into the post box; if that doesn't attach, use the Photo/video file picker.
    let photoNote = "";
    try {
      box(`${n}: adding the photo…`);
      const blob = await fetch(await getImage(it.img)).then(r => r.blob());
      const type = blob.type || "image/jpeg";
      const file = new File([blob], "fa-vision." + (/video/.test(type) ? "mp4" : "jpg"), { type });   // Boost: Page Reels/videos too
      const hasPhoto = () => [...dialog.querySelectorAll("img")].some(i => /^blob:|scontent|fbcdn/.test(i.src) && i.naturalWidth > 60) || [...dialog.querySelectorAll("video")].some(v => /^blob:/.test(v.src || "") || v.querySelector("source"));
      const ft = new DataTransfer(); ft.items.add(file);
      editor.dispatchEvent(new ClipboardEvent("paste", { clipboardData: ft, bubbles: true, cancelable: true }));
      if (!(await waitFor(hasPhoto, 6000))) {
        const pv = findBtn(/photo\/video|^photo$/i, dialog);
        if (pv) { pv.click(); await sleep(800); }
        const input = [...dialog.querySelectorAll('input[type=file]')].find(i => /image/.test(i.accept || "image")) || document.querySelector('[role=dialog] input[type=file]');
        if (input) {
          const ft2 = new DataTransfer(); ft2.items.add(file);
          input.files = ft2.files;
          input.dispatchEvent(new Event("change", { bubbles: true }));
        }
        if (!(await waitFor(hasPhoto, 10000))) photoNote = "Posted without photo";
      }
    } catch (e) { photoNote = `Posted without photo: ${e && e.message ? e.message : "image could not be loaded"}`; }

    np = noPost(); if (np && canSwitch()) return startSwitch(np);
    w = warning(); if (w) return finish(`Facebook showed "${w}". Nothing more was posted.`);
    const post = await waitFor(() => { const b = findBtn(/^post$/i, dialog); return b && b.getAttribute("aria-disabled") !== "true" ? b : null; }, 30000);
    if (!post) { record(false, "Post button stayed off"); box(`${n}: Post button stayed off. Skipping…`, true); return next(false); }
    await sleep(rand(800, 1600));
    // Right before Post: read the box again. Empty or without its hashtags (the photo paste can wipe it) → paste again.
    if (realLen(editor.innerText) < 15 || (tagged(it.text) && !tagged(editor.innerText))) {
      box(`${n}: the caption went missing, putting it back…`);
      editor.focus(); document.execCommand("selectAll", false, null); document.execCommand("delete", false, null);
      const dt2 = new DataTransfer(); dt2.setData("text/plain", it.text);
      editor.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt2, bubbles: true, cancelable: true }));
      await sleep(900);
      if (realLen(editor.innerText) < 15) { document.execCommand("insertText", false, it.text); await sleep(600); }
    }
    if (realLen(editor.innerText) < 15) { record(false, BLANK); box(`${n}: ${BLANK}. Skipping…`, true); return next(false); }
    if (/\.mp4(\?|$)/i.test(it.img || "")) photoNote = [photoNote, "no sound: Facebook's web composer has no music picker (the video keeps its own beat)"].filter(Boolean).join(" · ");
    if (job.dry) {
      // Test mode: everything worked up to the Post button. Close without posting.
      box(`${n}: test passed ✓ (caption typed${photoNote ? ", photo NOT attached" : ", photo attached"}, Post button ready). Not posting.`);
      await sleep(2500);
      document.execCommand("selectAll", false, null);
      document.execCommand("delete", false, null);
      const close = findBtn(/^close composer dialog$|^close$/i, dialog);
      if (close) { close.click(); await sleep(1200); const discard = findBtn(/^discard$/i); if (discard) discard.click(); }
      record(true, "Test only, not posted" + (photoNote ? " · photo didn't attach" : ""));
      return next(false);
    }
    // Shared dialog handler: one last check for a popup over the composer; a dialog handled now → re-check the caption.
    if (window.FAV_DIALOGS) {
      const before = window.FAV_DIALOGS.log().length, dg = window.FAV_DIALOGS.tick(DCTX());
      if (dg && dg.stop) { record(false, dg.stop); return finish(`Facebook showed ${dg.stop}. Nothing more was posted.`); }
      if (window.FAV_DIALOGS.log().length > before && (realLen(editor.innerText) < 15 || (tagged(it.text) && !tagged(editor.innerText)))) {
        const dt3 = new DataTransfer(); dt3.setData("text/plain", it.text); editor.focus();
        editor.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt3, bubbles: true, cancelable: true })); await sleep(800);
        if (realLen(editor.innerText) < 15) { record(false, BLANK); return next(false); }
      }
    }
    post.click();
    box(`${n}: posting…`);
    const closed = await waitFor(() => !document.contains(editor) || !visible(editor), 60000);
    await sleep(1500);
    np = noPost(); if (np && canSwitch()) return startSwitch(np);
    w = warning(); if (w) { record(false, w); return finish(`Facebook showed "${w}". Nothing more was posted.`); }
    if (!closed) { record(false, "Facebook didn't confirm the post"); return next(false); }
    const pending = /pending|admin approval|submitted|will be reviewed/i.test(document.body.innerText.slice(0, 5000));
    let commentNote = "";
    if (it.comment && !pending) commentNote = await firstComment(it.text, it.comment, n);
    record(true, [pending && "Waiting for admin approval", photoNote, commentNote].filter(Boolean).join(" · "));
    return next(true);
  }

  // ============================================================= renew Marketplace listings
  // Works on "Your listings" (marketplace/you/selling): each card's "More options"
  // menu has "Renew listing" once the listing is old enough.
  if (job.kind === "renew") {
    if (!/\/marketplace\/you\/selling/.test(location.pathname) && !(await arrive("https://www.facebook.com/marketplace/you/selling"))) return;
    await sleep(rand(3000, 4500));
    let w = warning(); if (w) return finish(`Facebook showed "${w}". Renewing stopped.`);
    if (/\/marketplace\/ineligible/.test(location.pathname) || /pages can('|’)t use marketplace/i.test(document.body.innerText.slice(0, 3000))) {
      return finish("Facebook is using your F.A Vision Page, and Pages can't use Marketplace. Switch to your personal profile in Facebook, then tap Renew again.");
    }
    job.done = job.done || [];
    const today = new Date().toLocaleDateString("en-CA");
    const parseListed = s => {
      const now = new Date(); let d;
      const m1 = s.match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/);
      if (m1) {
        const y = m1[3] ? (+m1[3] < 100 ? 2000 + +m1[3] : +m1[3]) : now.getFullYear();
        d = new Date(y, +m1[1] - 1, +m1[2]);
        if (!m1[3] && d > now) d.setFullYear(y - 1);
      } else if (/today|hour|minute|just now/i.test(s)) d = now;
      else if (/yesterday/i.test(s)) d = new Date(now - 864e5);
      else {
        d = new Date(s.replace(/,/g, "") + " " + now.getFullYear());
        if (isNaN(d)) return null;
        if (d > now) d.setFullYear(d.getFullYear() - 1);
      }
      return d.toLocaleDateString("en-CA");
    };
    const MORE = '[role=button][aria-label^="More options for"]';
    function cards() {
      const seen = {};
      return [...document.querySelectorAll(MORE)].filter(visible).map(more => {
        let c = more;
        for (let i = 0; i < 14 && c; i++) { c = c.parentElement; if (c && /(Listed|Renewed) on/.test(c.innerText || "") && c.querySelectorAll(MORE).length === 1) break; }
        const text = (c && c.innerText) || "";
        const title = more.getAttribute("aria-label").replace(/^More options for /, "").trim();
        const lm = text.match(/(?:Listed|Renewed) on ([^\n·|]+)/);
        const listed = lm ? parseListed(lm[1].trim()) : null;
        const status = (text.match(/\n(Active|In stock|Pending|Sold|Out of stock)\n/) || [])[1] || "";
        const base = title + "|" + (listed || "");
        seen[base] = (seen[base] || 0) + 1;
        return { key: base + "|" + seen[base], title, listed, status, more };
      });
    }
    async function loadAll() {
      let last = -1;
      for (let t = 0; t < 20 && !stopAsked; t++) {
        window.scrollTo(0, document.documentElement.scrollHeight);
        await sleep(1500);
        const n = document.querySelectorAll(MORE).length;
        if (n === last) break;
        last = n;
      }
      window.scrollTo(0, 0);
    }
    box("Reading your listings…");
    await loadAll();
    if (!job.snapshot) { job.snapshot = cards().map(c => ({ t: c.title, listed: c.listed, status: c.status })); await save(); }
    if (!job.snapshot.length) return finish("No listings found on Your listings. Make sure Facebook is on your personal profile.");
    // Facebook keeps the original "Listed on" date after a renewal, so the menu decides:
    // "Renew listing" = ready now; "Renew (N days)" (greyed out) = ready again in N days.
    const plusDays = n => new Date(Date.parse(today) + n * 864e5).toISOString().slice(0, 10);
    let renewed = job.res.filter(r => r.ok).length;
    while (!stopAsked) {
      w = warning(); if (w) return finish(`Facebook showed "${w}". Renewing stopped.`);
      const c = cards().find(x => !job.done.includes(x.key) && !/sold|pending|out of stock/i.test(x.status));
      if (!c) break;
      if (renewed > 0 && renewed % (job.batch || 20) === 0 && job.pausedAt !== renewed) {
        job.pausedAt = renewed; await save();
        await countdown(job.pause || 120, `Batch done (${renewed} renewed). Next batch in`);
        if (stopAsked) return;
        continue;
      }
      job.done.push(c.key);
      box(`Checking "${c.title}"…`);
      c.more.scrollIntoView({ block: "center" });
      await sleep(rand(600, 1200));
      c.more.click();
      const item = await waitFor(() => [...document.querySelectorAll('[role=menuitem]')]
        .find(x => visible(x) && /^renew/i.test((x.innerText || "").trim())), 3500);
      const label = item ? (item.innerText || "").trim() : "";
      const ready = item && /^renew listing$/i.test(label) && item.getAttribute("aria-disabled") !== "true";
      if (!ready) {
        c.more.click();                                   // close the menu again
        const wait = label.match(/\((\d+)\s*day/i);
        job.res.push({ t: c.title, listed: c.listed, ok: false, next: wait ? plusDays(+wait[1]) : null, why: wait ? `Next renewal in ${wait[1]} days` : "No Renew option" });
        await save();
        await sleep(rand(800, 1400));
        continue;
      }
      item.click();
      await sleep(1500);
      const confirm = await waitFor(() => findBtn(/^renew( listing)?$/i, document.querySelector("[role=dialog]") || undefined), 2500);
      if (confirm) { confirm.click(); await sleep(1500); }
      w = warning(); if (w) { job.res.push({ t: c.title, listed: c.listed, ok: false, why: w }); return finish(`Facebook showed "${w}". Renewing stopped.`); }
      job.res.push({ t: c.title, listed: c.listed, ok: true, next: plusDays(7), why: "" });
      renewed++;
      await save();
      box(`Renewed ✓ "${c.title}" (${renewed} so far)`);
      await sleep(rand(2500, 5000));
    }
    if (stopAsked) return;
    box(`Done: ${renewed} renewed. Going back to your admin…`);
    await sleep(1500);
    return finish();
  }

  // ============================================================= declined posts: find groups that decline us, then leave them
  // job.q starts with the notifications page and the "declined" / "removed" pages of the
  // groups we posted in lately. Each group found declining us gets a "leave" step added.
  //   res: [{ g, name, why, left }]
  if (job.kind === "declines") {
    job.found = job.found || {};
    const markDeclined = (id, name, why) => {
      if (!id || job.found[id] || (job.keep || []).includes(id)) return;
      job.found[id] = { g: id, name: name || id, why, left: false };
      job.q.push({ type: "leave", g: id, name: name || id, url: `https://www.facebook.com/groups/${id}/` });
    };
    const done = async () => {
      job.res = Object.values(job.found);
      box(`Done: ${job.res.length} group${job.res.length === 1 ? "" : "s"} declined our posts, ${job.res.filter(r => r.left).length} left. Going back…`);
      await sleep(1500);
      return finish();
    };
    if (job.i >= job.q.length) return done();
    const it = job.q[job.i];
    if (!(await arrive(it.url))) return;
    const step = () => { job.i++; save(); };
    const go = async () => { if (job.i >= job.q.length) return done(); await sleep(rand(2500, 5000)); if (!stopAsked) await arrive(job.q[job.i].url); };
    await sleep(rand(3000, 4500));
    let w = warning(); if (w) { job.res = Object.values(job.found); return finish(`Facebook showed "${w}". Clean-up stopped.`); }

    if (it.type === "notif") {
      box("Reading your notifications for declined posts…");
      const DECL = /declined your post|declined your request to post|didn('|’)t approve your post|removed your post|post (was|has been) (declined|removed|rejected)|rejected your post/i;
      for (let t = 0; t < 6 && !stopAsked; t++) { window.scrollBy(0, 1400); await sleep(1300); }
      for (const a of document.querySelectorAll('a[href*="/groups/"]')) {
        const row = a.closest('[role=row],[role=listitem],[role=article]') || a;
        const text = row.innerText || "";
        if (!DECL.test(text)) continue;
        const mm = a.href.match(/\/groups\/([^/?#]+)/);
        if (!mm || /^(joins|feed|discover)$/i.test(mm[1])) continue;
        markDeclined(mm[1], (job.names || {})[mm[1]] || (a.innerText || "").trim().split("\n")[0], "Declined our post (notification)");
      }
      step(); return go();
    }
    if (it.type === "check") {
      box(`Checking ${it.name} for declined posts…`);
      // The page shows either "No posts to show" or a header "Declined · N" (checked live, Oct 2026).
      const main = await waitFor(() => { const m = document.querySelector("[role=main]"); return m && /no posts to show|nothing to show|declined|removed/i.test(m.innerText || "") ? m : null; }, 12000) || document.querySelector("[role=main]") || document.body;
      const text = main.innerText || "";
      const count = text.match(/(Declined|Removed)[\s|]*·\s*(\d+)/i);
      const empty = /no posts to show|nothing to show|you don('|’)t have any/i.test(text);
      const posts = [...main.querySelectorAll("[role=article]")].filter(visible).length;
      if ((count && +count[2] > 0) || (!empty && posts > 0 && /declined|removed|rejected/i.test(text))) markDeclined(it.g, it.name, `${it.what === "removed" ? "Removed" : "Declined"} ${count ? count[2] + " of our posts" : "our posts"}`);
      step(); return go();
    }
    if (it.type === "leave") {
      const f = job.found[it.g];
      box(`Leaving ${it.name} (it declined our posts)…`);
      if (job.dry) { f.why += " · test only, not left"; step(); return go(); }
      const joined = await waitFor(() => findBtn(/^joined$|^member$|^joined group$/i), 10000);
      if (!joined) { const gone = !!findBtn(/^join group$/i); f.why += gone ? " · already left" : " · couldn't find the Joined button"; f.left = gone; step(); return go(); }
      joined.click();
      const leave = await waitFor(() => [...document.querySelectorAll('[role=menuitem],[role=button]')].find(x => visible(x) && /^leave group$/i.test((x.innerText || "").trim())), 5000);
      if (!leave) { f.why += " · no Leave option"; document.body.click(); step(); return go(); }
      leave.click();
      const confirm = await waitFor(() => findBtn(/^leave( group)?$/i, document.querySelector("[role=dialog]") || undefined), 12000);
      if (confirm) { confirm.click(); await sleep(2500); }
      f.left = !!confirm && !!(await waitFor(() => findBtn(/^join group$/i), 6000));
      if (!f.left) f.why += " · leave not confirmed";
      step(); return go();
    }
    step(); return go();
  }

  // ============================================================= grow: join large groups that fit, up to job.limit today
  // job.q = search pages (one per keyword). job.skip = group ids not to join (already in,
  // removed for declining). Each join is { g, name, members, status: "joined" | "pending" | "questions" | "failed" }.
  if (job.kind === "grow") {
    const added = () => job.res.filter(r => r.status !== "failed").length;
    const done = async why => { box(`Done: ${added()} new group${added() === 1 ? "" : "s"} today. Going back…`); await sleep(1500); return finish(why); };
    if (job.i >= job.q.length || added() >= job.limit) return done();
    const it = job.q[job.i];
    if (!(await arrive(it.url))) return;
    await sleep(rand(3500, 5000));
    let w = warning(); if (w) return finish(`Facebook showed "${w}". Joining stopped for today.`);
    const skip = new Set(job.skip || []);
    const deny = job.deny ? new RegExp(job.deny, "i") : null;
    const num = s => { const m = String(s).match(/([\d.,]+)\s*([KkMm])?\s*members/); if (!m) return 0; const n = parseFloat(m[1].replace(/,/g, "")); return Math.round(n * ({ k: 1e3, m: 1e6 }[(m[2] || "").toLowerCase()] || 1)); };
    function rows() {
      const out = [], seen = new Set();
      for (const b of document.querySelectorAll('[role=button],button')) {
        if (!visible(b) || !/^join( group)?$/i.test((b.innerText || b.getAttribute("aria-label") || "").trim())) continue;
        let c = b;
        for (let k = 0; k < 12 && c; k++) { c = c.parentElement; if (c && /members/i.test(c.innerText || "") && c.querySelector('a[href*="/groups/"]')) break; }
        if (!c) continue;
        const a = c.querySelector('a[href*="/groups/"]');
        const mm = a && a.href.match(/\/groups\/([^/?#]+)/);
        if (!mm || seen.has(mm[1])) continue;
        seen.add(mm[1]);
        out.push({ id: mm[1], name: (a.innerText || "").trim().split("\n")[0], members: num(c.innerText), btn: b, row: c });
      }
      return out;
    }
    box(`Searching "${it.kw}" for big groups…`);
    for (let t = 0; t < 4 && !stopAsked; t++) { window.scrollBy(0, 1500); await sleep(1500); }
    window.scrollTo(0, 0); await sleep(800);
    const all = rows();
    job.seen = (job.seen || 0) + all.length;
    // Size tiers: any group with job.minGlobal+ members (1M+ always qualifies), or a
    // local (Ghana/Accra) group with job.min+ members. Biggest first.
    const local = new RegExp(job.local || "ghana|accra|kumasi|tema|kasoa|odorkor|weija|madina|legon|ashaiman|takoradi|\\bgh\\b", "i");
    const fits = r => r.members >= (job.minGlobal || job.min) || (r.members >= job.min && local.test(r.name));
    const found = all.filter(r => r.name && fits(r) && !skip.has(r.id) && !(deny && deny.test(r.name))).sort((a, b) => b.members - a.members);
    for (const r of found) {
      if (stopAsked || added() >= job.limit) break;
      skip.add(r.id); job.skip = [...skip];
      box(`Joining ${r.name} (${r.members >= 1e6 ? (r.members / 1e6).toFixed(1) + "M" : Math.round(r.members / 1e3) + "K"} members)… ${added()}/${job.limit} today`);
      r.btn.scrollIntoView({ block: "center" });
      await sleep(rand(900, 1800));
      r.btn.click();
      await sleep(3000);
      w = warning();
      const dlgText = ([...document.querySelectorAll("[role=dialog]")].find(visible) || {}).innerText || "";
      if (!w && /can('|’)t join|joined too many|join.*limit/i.test(dlgText)) w = "You can't join more groups right now";
      if (w) { job.res.push({ g: r.id, name: r.name, members: r.members, status: "failed", why: w }); await save(); return finish(`Facebook showed "${w}". Joining stopped for today.`); }
      // Membership questions: answered from the profile's brand data and submitted (shared answerQuestions above);
      // anything it mustn't or can't answer → "manual" (join cancelled, question shown in the admin).
      const a = await afterJoin(r.row);
      const status = a.status;
      job.res.push({ g: r.id, name: r.name, members: r.members, status, url: `https://www.facebook.com/groups/${r.id}/`, t: new Date().toISOString(), ...(job.actor ? { as: job.actor } : {}), ...(a.why ? { why: a.why } : {}), ...(a.qa && a.qa.length ? { qa: a.qa } : {}), ...(a.qs && a.qs.length ? { qs: a.qs } : {}) });
      await save();
      if (added() < job.limit) await countdown(rand(job.pmin || 40, job.pmax || 100), `Joined ${added()}/${job.limit} today. Next in`);
    }
    if (stopAsked) return;
    job.i++; await save();
    if (job.i >= job.q.length || added() >= job.limit) return done();
    await sleep(rand(3000, 6000));
    await arrive(job.q[job.i].url);
    return;
  }

  // ============================================================= import joined groups
  if (job.kind === "import") {
    // Profile relay: read the groups of one Page / profile (job.as), switching to it first; the admin then
    // knows which groups that Page is a member of (it only posts there). Switches back at the end.
    if (job.as) {
      if (job.sw) {
        const back = job.returned, r = await doSwitch();
        if (back) return finish(r.ok ? null : `Couldn't switch back to ${job.home}: ${r.why}. Switch back by hand before the next run.`);
        if (!r.ok) return finish(`Couldn't switch to ${job.as}: ${r.why}`);
        job.navFor = -1; await save();
      }
      if (!job.groups && !sameName(job.actor, job.as)) return startSwitch(`read ${job.as}'s groups`, job.as);
      if (job.groups && job.home && !sameName(job.actor, job.home) && !job.returned) { job.returned = true; await save(); return startSwitch("back to your main profile", job.home); }
      if (job.groups) return finish();
    }
    if (!/^\/groups\/joins/.test(location.pathname) && !(await arrive("https://www.facebook.com/groups/joins/?nav_source=tab"))) return;
    const SKIP = /^(joins|feed|discover|create|notifications|search|you|categories|membership_requests)$/i;
    const seen = new Map();
    const collect = () => {
      for (const a of (document.querySelector("[role=main]") || document).querySelectorAll('a[href*="/groups/"]')) {
        let u; try { u = new URL(a.href, location.origin); } catch (e) { continue; }
        const mm = u.pathname.match(/^\/groups\/([^/]+)\/?$/);
        if (!mm || SKIP.test(mm[1])) continue;
        const id = mm[1];
        const text = (a.innerText || a.getAttribute("aria-label") || "").trim().split("\n")[0];
        const name = /^(view group|see group|visit group)$/i.test(text) ? "" : text;
        const have = seen.get(id);
        if (!have) seen.set(id, { id, name, url: `https://www.facebook.com/groups/${id}/` });
        else if (!have.name && name) have.name = name;
      }
    };
    let last = -1, still = 0;
    for (let t = 0; t < 120 && still < 5 && !stopAsked; t++) {
      collect();
      box(`Reading your groups… ${seen.size} found`);
      window.scrollTo(0, document.documentElement.scrollHeight);
      await sleep(1600);
      still = seen.size === last ? still + 1 : 0;
      last = seen.size;
    }
    if (stopAsked) return;
    job.groups = [...seen.values()].filter(g => g.name);
    await save();
    box(`Found ${job.groups.length} groups${job.as ? ` for ${job.as}` : ""}. Going back to your admin…`);
    await sleep(1200);
    if (job.as && job.home && job.actor && !sameName(job.actor, job.home) && !job.returned) { job.returned = true; await save(); return startSwitch("back to your main profile", job.home); }
    return finish();
  }
})();

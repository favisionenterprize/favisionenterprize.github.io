// Runs on the FA Vision admin: tells the page the add-on is installed and how it
// updates, and passes jobs from the autopilot screen (Facebook and Instagram) to the add-on.
const mark = () => {
  document.documentElement.dataset.favsyncExt = "1";
  document.documentElement.dataset.favautoExt = "5";
  document.documentElement.dataset.favautoLanes = "1";   // 5.5: can open ⚡ Prime lane tabs   // 4 = Instagram, 5 = updates itself from the website
};
if (document.documentElement) mark(); else document.addEventListener("readystatechange", mark, { once: true });

// Each time the admin opens, the add-on fetches the latest scripts from the website.
function hello(force, done, requestId) {
  try {
    chrome.runtime.sendMessage({ type: "hello", force: !!force }, st => {
      if (st) {
        const d = document.documentElement.dataset;
        d.favautoMode = st.mode;                // "live" = updates itself, "bundled" = using the copy in the folder
        d.favautoUs = st.userScripts ? "1" : "";
        d.favautoVersion = st.version || "";
        d.favautoShell = st.shell || "";        // add-on version itself (5.1+ may open YouTube)
        d.favautoError = st.error || "";
        window.postMessage({ type: "favauto-status", status: st, requestId: requestId || "" }, location.origin);
      }
      if (done) done(st);
    });
  } catch (e) {
    if (done) done(null);
  }
}
hello(false);

function startJob(url, job, retried) {
  chrome.runtime.sendMessage({ type: "start", url, job }, r => {
    if (r && r.ok) return;
    const error = chrome.runtime.lastError && chrome.runtime.lastError.message || "";
    if (!retried && /receiving end does not exist|could not establish connection|extension context invalidated/i.test(error)) {
      return hello(true, () => startJob(url, job, true));
    }
    window.postMessage({ type: "favauto-start-failed", error }, location.origin);
  });
}

window.addEventListener("message", e => {
  if (e.source !== window || e.origin !== location.origin || !e.data) return;
  if (e.data.type === "favauto-recheck") return hello(true, null, e.data.requestId);
  // 5.5+: ⚡ Prime opens one admin tab per network lane (a page may only open one pop-up per click).
  if (e.data.type === "favauto-lane") {
    chrome.runtime.sendMessage({ type: "lane", url: e.data.url }, r => window.postMessage({ type: "favauto-lane-ok", id: e.data.id, ok: !!(r && r.ok) }, location.origin));
    return;
  }
  if (e.data.type !== "favauto-start") return;
  startJob(e.data.url, e.data.job, false);
});

// 5.3+: give the side panel (FA Vision Agent) your admin sign-in, so it can use your AI through the backend.
// Only the session token from your own email sign-in is copied, and only into this add-on's storage.
function shareSession() {
  let s = "";
  try { s = localStorage.getItem("fav_admin_session") || sessionStorage.getItem("fav_admin_session") || ""; } catch (e) { /* storage blocked */ }
  try { chrome.storage.local.get("adminSession", o => { if ((o.adminSession || "") !== s) chrome.storage.local.set({ adminSession: s }); }); } catch (e) { /* add-on reloaded */ }
}
shareSession();
setInterval(shareSession, 30000);
window.addEventListener("storage", shareSession);

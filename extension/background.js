// Background service worker.
//
// Two jobs:
//   1. Watch navigation (including SPA history-state changes, since most
//      ATS's are single-page apps that never do a full page load on
//      "submit") and forward the URL as a browser_url signal.
//   2. Relay messages from content scripts (DOM confirmation banners,
//      form submit events) to the same backend endpoint.
//
// CONFIG: point this at wherever the Phase 1 backend is running.
const BACKEND_URL = "http://localhost:8787";

let autoDetectEnabled = true;
chrome.storage.local.get(["autoDetectEnabled"], (res) => {
  autoDetectEnabled = res.autoDetectEnabled !== false;
});
chrome.storage.onChanged.addListener((changes) => {
  if (changes.autoDetectEnabled) {
    autoDetectEnabled = changes.autoDetectEnabled.newValue;
  }
});

async function updateBadge() {
  try {
    const res = await fetch(`${BACKEND_URL}/applications?status=pending`);
    if (res.ok) {
      const pendingApps = await res.json();
      const needsReview = pendingApps.filter(a => a.status === "pending" && a.status !== "ignored").length > 0;
      if (needsReview) {
        chrome.action.setBadgeText({ text: "i" });
        chrome.action.setBadgeBackgroundColor({ color: "#f59e0b" });
      } else {
        chrome.action.setBadgeText({ text: "" });
      }
    }
  } catch (err) {
    // silently fail if backend is unreachable
  }
}

async function flushQueue() {
  const data = await chrome.storage.local.get("offline_signals");
  const queue = data.offline_signals || [];
  if (queue.length === 0) return;
  
  const remaining = [];
  let badgeSet = false;
  for (const payload of queue) {
    // Drop stale signals from ignored domains completely
    if (payload.url && isIgnoredUrl(payload.url)) {
      continue;
    }
    
    try {
      const res = await fetch(`${BACKEND_URL}/signals/browser`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        badgeSet = true;
      }
    } catch (err) {
      remaining.push(payload);
    }
  }
  
  await chrome.storage.local.set({ offline_signals: remaining });
  if (badgeSet) {
    updateBadge();
  }
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "flushQueue") flushQueue();
});
chrome.alarms.create("flushQueue", { periodInMinutes: 5 });

async function postSignal(payload) {
  try {
    const res = await fetch(`${BACKEND_URL}/signals/browser`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      console.warn("[job-tracker] backend rejected signal", res.status);
      return;
    }
    updateBadge();
    flushQueue();
  } catch (err) {
    console.warn("[job-tracker] offline. queueing signal:", err.message);
    const data = await chrome.storage.local.get("offline_signals");
    const queue = data.offline_signals || [];
    queue.push(payload);
    await chrome.storage.local.set({ offline_signals: queue });
  }
}

const IGNORED_DOMAINS = [
  "github.com",
  "github.io",
  "gitlab.com",
  "bitbucket.org",
  "stackoverflow.com"
];

function isIgnoredUrl(urlStr) {
  try {
    const url = new URL(urlStr);
    const hostname = url.hostname.toLowerCase();
    return IGNORED_DOMAINS.some(d => hostname === d || hostname.endsWith("." + d));
  } catch (e) {
    return false;
  }
}

// Full page loads (classic multi-page ATS confirmation redirects)
chrome.webNavigation.onCompleted.addListener((details) => {
  if (!autoDetectEnabled) return;
  if (details.frameId !== 0) return; // top frame only
  if (isIgnoredUrl(details.url)) return;
  postSignal({ url: details.url, event_type: "navigation", dom_hints: [] });
});

// SPA-style navigations (Workday/Greenhouse/Lever often update the URL via
// history.pushState after a successful submit, with no full reload)
chrome.webNavigation.onHistoryStateUpdated.addListener((details) => {
  if (!autoDetectEnabled) return;
  if (details.frameId !== 0) return;
  if (isIgnoredUrl(details.url)) return;
  postSignal({ url: details.url, event_type: "navigation", dom_hints: [] });
});

// Messages relayed up from content.js (form submit events, DOM confirmation
// banner text, and any company/role guesses scraped from the page)
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== "job_tracker_signal") return;
  
  // If auto-detect is off, only allow manual triggers
  if (!autoDetectEnabled && message.event_type !== "manual_trigger") {
    sendResponse({ received: true, ignored: true });
    return;
  }
  
  const url = sender.tab?.url || message.url || "";
  if (isIgnoredUrl(url)) {
    sendResponse({ received: true, ignored: true });
    return;
  }
  
  postSignal({
    url: url,
    event_type: message.event_type,
    dom_hints: message.dom_hints || [],
    company_guess: message.company_guess || null,
    role_guess: message.role_guess || null,
    page_text: message.page_text || null,
    extracted_data: message.extracted_data || null,
  });
  sendResponse({ received: true });
});

chrome.runtime.onInstalled.addListener(() => {
  updateBadge();
});

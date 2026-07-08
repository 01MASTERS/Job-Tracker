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

async function flushQueue() {
  const data = await chrome.storage.local.get("offline_signals");
  const queue = data.offline_signals || [];
  if (queue.length === 0) return;
  
  const remaining = [];
  let badgeSet = false;
  for (const payload of queue) {
    try {
      const res = await fetch(`${BACKEND_URL}/signals/browser`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const respData = await res.json();
        if (respData.tier === "reasonable" || respData.tier === "confirmed") {
          badgeSet = true;
        }
      }
    } catch (err) {
      remaining.push(payload);
    }
  }
  
  await chrome.storage.local.set({ offline_signals: remaining });
  if (badgeSet) {
    chrome.action.setBadgeText({ text: "!" });
    chrome.action.setBadgeBackgroundColor({ color: "#2E7D32" });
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
    const data = await res.json();
    if (data.tier === "reasonable" || data.tier === "confirmed") {
      chrome.action.setBadgeText({ text: "!" });
      chrome.action.setBadgeBackgroundColor({ color: "#2E7D32" });
    }
    flushQueue();
  } catch (err) {
    console.warn("[job-tracker] offline. queueing signal:", err.message);
    const data = await chrome.storage.local.get("offline_signals");
    const queue = data.offline_signals || [];
    queue.push(payload);
    await chrome.storage.local.set({ offline_signals: queue });
  }
}

// Full page loads (classic multi-page ATS confirmation redirects)
chrome.webNavigation.onCompleted.addListener((details) => {
  if (details.frameId !== 0) return; // top frame only
  postSignal({ url: details.url, event_type: "navigation", dom_hints: [] });
});

// SPA-style navigations (Workday/Greenhouse/Lever often update the URL via
// history.pushState after a successful submit, with no full reload)
chrome.webNavigation.onHistoryStateUpdated.addListener((details) => {
  if (details.frameId !== 0) return;
  postSignal({ url: details.url, event_type: "navigation", dom_hints: [] });
});

// Messages relayed up from content.js (form submit events, DOM confirmation
// banner text, and any company/role guesses scraped from the page)
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== "job_tracker_signal") return;
  postSignal({
    url: sender.tab?.url || message.url || "",
    event_type: message.event_type,
    dom_hints: message.dom_hints || [],
    company_guess: message.company_guess || null,
    role_guess: message.role_guess || null,
    page_text: message.page_text || null,
  });
  sendResponse({ received: true });
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.action.setBadgeText({ text: "" });
});

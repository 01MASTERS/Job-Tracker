const BACKEND_URL = "http://localhost:8787";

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
  } catch (err) {}
}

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
      if (res.ok) badgeSet = true;
    } catch (err) {
      remaining.push(payload);
    }
  }
  
  await chrome.storage.local.set({ offline_signals: remaining });
  if (badgeSet) updateBadge();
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
    if (!res.ok) return;
    updateBadge();
    flushQueue();
  } catch (err) {
    const data = await chrome.storage.local.get("offline_signals");
    const queue = data.offline_signals || [];
    queue.push(payload);
    await chrome.storage.local.set({ offline_signals: queue });
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== "job_tracker_signal") return;
  
  const url = sender.tab?.url || message.url || "";
  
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

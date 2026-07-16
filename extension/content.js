chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "trigger_manual_extraction") {
    let pageText = document.body?.innerText || null;
    chrome.runtime.sendMessage({
      type: "job_tracker_signal",
      url: window.location.href,
      event_type: "manual_trigger",
      dom_hints: [],
      company_guess: null,
      role_guess: null,
      page_text: pageText
    });
    sendResponse({ ok: true });
  }
});

// Content script, now injected on ALL pages (see manifest.json) since job
// applications happen on hundreds of different ATS platforms and bespoke
// company career sites -- a hardcoded domain allowlist (the Phase 1
// original) misses anything outside Workday/Greenhouse/Lever/LinkedIn,
// which is exactly the bug: a submission on an unlisted site (e.g. a
// company's own careers.<company>.com career portal) never got a content
// script injected at all, so nothing could be detected.
//
// To keep this cheap and non-invasive on ordinary browsing, the script
// gates itself: it only sets up listeners/observers on pages that *look*
// like a job application flow. Everywhere else it's a no-op after one
// quick check.

const APPLICATION_URL_HINTS = /career|jobs?|apply|recruit|talent|position|vacan(cy|cies)|openings?|join-us/i;

// Query-string keys commonly used by multi-step ATS application wizards
// (Workday, Oracle-style cloud recruiting, Taleo, iCIMS, and plenty of
// bespoke in-house flows all use some variant of these).
const APPLICATION_QUERY_KEYS = new Set([
  "step", "stepname", "jobseqno", "jobid", "job_id", "requisitionid",
  "reqid", "req_id", "positionid", "position_id",
]);

// Explicitly block developer tools and generic sites that commonly contain 
// job-related keywords but are never actual ATS platforms.
const IGNORED_DOMAINS = [
  "github.com",
  "github.io",
  "gitlab.com",
  "bitbucket.org",
  "stackoverflow.com"
];

function looksLikeApplicationPage() {
  const hostname = location.hostname.toLowerCase();
  if (IGNORED_DOMAINS.some(d => hostname === d || hostname.endsWith("." + d))) {
    return false;
  }

  if (APPLICATION_URL_HINTS.test(location.href)) return true;
  const params = new URLSearchParams(location.search);
  for (const key of params.keys()) {
    if (APPLICATION_QUERY_KEYS.has(key.toLowerCase())) return true;
  }
  return false;
}

if (!looksLikeApplicationPage()) {
  // Not a job/career-flow-shaped page -- do nothing further.
} else {
  initApplicationDetection();
}

function initApplicationDetection() {

const CONFIRMATION_PHRASES = [
  "application submitted",
  "application was submitted",
  "application has been submitted",
  "thank you for applying",
  "thanks for applying",
  "we have received your application",
  "we've received your application",
  "your application was sent",
  "your application has been sent",
  "your application was received",
  "your application has been received",
];

let recentJDs = [];
chrome.storage.local.get(["recentJDs"], (res) => {
  recentJDs = res.recentJDs || [];
});
chrome.storage.onChanged.addListener((changes) => {
  if (changes.recentJDs) {
    recentJDs = changes.recentJDs.newValue || [];
  }
});

function guessRoleFromPage() {
  if (extractedRoleFromDOM) return extractedRoleFromDOM.slice(0, 120);

  const roleSelectors = [".job-title", "h1.job-title", ".posting-headline h2", "h2.posting-title", "[data-ui='job-title']"];
  for (const sel of roleSelectors) {
    const el = document.querySelector(sel);
    if (el?.innerText) return el.innerText.trim().slice(0, 120);
  }

  const ogTitle = document.querySelector('meta[property="og:title"]');
  if (ogTitle?.content) {
     let text = ogTitle.content.trim();
     if (text.includes(" at ")) text = text.split(" at ")[0].trim();
     if (text.length > 3 && text.toLowerCase() !== "careers") return text.slice(0, 120);
  }
  
  const h1 = document.querySelector("h1");
  if (h1) {
     let text = h1.innerText.trim();
     if (text.length > 3 && text.toLowerCase() !== "careers") return text.slice(0, 120);
  }
  
  const title = document.title;
  if (title) {
     let text = title.split("-")[0].split("|")[0].trim();
     if (text.includes(" at ")) text = text.split(" at ")[0].trim();
     if (text.length > 3 && text.toLowerCase() !== "careers") return text.slice(0, 120);
  }
  return null;
}

const KNOWN_ATS_HOSTNAMES = ["greenhouse.io", "lever.co", "myworkdayjobs.com", "myworkday.com", "bamboohr.com", "ashbyhq.com", "icims.com"];

function guessCompanyFromPage() {
  if (extractedCompanyFromDOM) return extractedCompanyFromDOM.slice(0, 120);

  const companySelectors = [".company-name", ".employer-name", "[data-ui='company-name']"];
  for (const sel of companySelectors) {
    const el = document.querySelector(sel);
    if (el?.innerText) return el.innerText.trim().slice(0, 120);
  }

  const ogSiteName = document.querySelector('meta[property="og:site_name"]');
  if (ogSiteName?.content && ogSiteName.content.toLowerCase() !== "greenhouse") {
      return ogSiteName.content.trim();
  }
  
  const ogTitle = document.querySelector('meta[property="og:title"]');
  if (ogTitle?.content && ogTitle.content.includes(" at ")) {
     return ogTitle.content.split(" at ")[1].split("-")[0].split("|")[0].trim();
  }
  
  const title = document.title;
  if (title && title.includes(" at ")) {
     return title.split(" at ")[1].split("-")[0].split("|")[0].trim();
  }
  if (title && title.includes(" - ")) {
     return title.split(" - ").pop().trim();
  }

  const hostname = location.hostname.replace(/^www\./, "");
  for (const ats of KNOWN_ATS_HOSTNAMES) {
    if (hostname.includes(ats)) return null;
  }
  return hostname.split(".")[0];
}

let autoDetectEnabled = true;
chrome.storage.local.get(["autoDetectEnabled"], (res) => {
  autoDetectEnabled = res.autoDetectEnabled !== false;
});
chrome.storage.onChanged.addListener((changes) => {
  if (changes.autoDetectEnabled) {
    autoDetectEnabled = changes.autoDetectEnabled.newValue;
  }
});

let lastExtractTime = 0;

function saveJDToStorage() {
  if (!autoDetectEnabled) return;

  const currentText = document.body?.innerText || "";
  const lowerText = currentText.toLowerCase();
  const isConfirmation = CONFIRMATION_PHRASES.some(p => lowerText.includes(p));
  
  if (isConfirmation || currentText.length < 500) return;

  // Debounce the extraction to avoid spamming the backend
  if (Date.now() - lastExtractTime < 10000) return;
  lastExtractTime = Date.now();

  chrome.runtime.sendMessage({
    type: "extract_page",
    page_text: currentText
  }, (response) => {
    if (chrome.runtime.lastError || !response) return;
    
    // Only save if it's classified as a JD or both
    if (response.page_type === "jd" || response.page_type === "both") {
      const company = response.company || guessCompanyFromPage();
      const role = response.role || guessRoleFromPage();

      const jdEntry = {
        url: window.location.href,
        hostname: window.location.hostname,
        company: company,
        role: role,
        extracted_data: response,
        timestamp: Date.now()
      };

      chrome.storage.local.get(["recentJDs"], (res) => {
        let jds = res.recentJDs || [];
        jds = jds.filter(jd => jd.url !== jdEntry.url); // deduplicate by exact URL
        jds.unshift(jdEntry);
        jds = jds.slice(0, 5); // keep last 5
        chrome.storage.local.set({ recentJDs: jds });
      });
    }
  });
}

// Initial grab and periodic grab for SPAs
setTimeout(saveJDToStorage, 2000);
setInterval(saveJDToStorage, 5000);

function getBestCachedJD(currentCompany, currentRole) {
  if (!recentJDs || recentJDs.length === 0) return null;
  
  let match = recentJDs.find(jd => 
    jd.company && currentCompany && jd.company.toLowerCase() === currentCompany.toLowerCase() &&
    jd.role && currentRole && jd.role.toLowerCase() === currentRole.toLowerCase()
  );
  if (match) return match;

  match = recentJDs.find(jd => 
    jd.hostname === location.hostname &&
    jd.role && currentRole && jd.role.toLowerCase() === currentRole.toLowerCase()
  );
  if (match) return match;

  const mostRecent = recentJDs[0];
  if (Date.now() - mostRecent.timestamp < 15 * 60 * 1000) {
    return mostRecent;
  }
  
  return null;
}

function sendSignal(type, domHints = []) {
  if (!autoDetectEnabled && type !== "manual_trigger") return;

  let pageText = document.body?.innerText || null;
  const company = guessCompanyFromPage();
  const role = guessRoleFromPage();
  
  let extracted_data = null;

  if (type === "form_submit" || type === "dom_confirmation" || type === "manual_trigger") {
    const bestJd = getBestCachedJD(company, role);
    if (bestJd && bestJd.extracted_data) {
      extracted_data = bestJd.extracted_data;
      pageText = null; // No need to send noisy text if we have perfect pre-extracted JSON!
    }
  }

  const payload = {
    type: "job_tracker_signal",
    url: window.location.href,
    event_type: type,
    dom_hints: domHints,
    company_guess: company,
    role_guess: role,
    page_text: pageText,
    extracted_data: extracted_data
  };
  chrome.runtime.sendMessage(payload);
}

// --- Form submit detection -------------------------------------------------
document.addEventListener(
  "submit",
  (e) => {
    const form = e.target;
    if (!(form instanceof HTMLFormElement)) return;
    if (form.action && form.action.toLowerCase().includes("github")) return;
    
    // Heuristic: only treat it as an "application submit" if the form or its
    // submit button mentions "apply"/"submit" -- avoids flagging unrelated
    // forms (search bars, newsletter signups, etc.) on the same ATS domain.
    const submitter = e.submitter?.innerText?.toLowerCase() || "";
    const formText = form.innerText?.toLowerCase() || "";
    
    if (submitter.includes("github") || formText.includes("github")) return;
    
    if (/apply|submit|next|send/.test(submitter) || /apply|submit application/.test(formText)) {
      sendSignal("form_submit", []);
    }
  },
  true
);

// --- Non-native Form Submit detection (React/Vue/etc) ---
// Catches cases where developers use onClick and prevent default form submission
document.addEventListener(
  "click",
  (e) => {
    let target = e.target;
    while (target && target !== document.body) {
      if (target.tagName === "A" && target.href && target.href.toLowerCase().includes("github")) {
        return;
      }
      if (target.tagName === "BUTTON" || target.getAttribute("role") === "button") {
        const text = target.innerText?.toLowerCase() || "";
        if (/apply|submit|send/.test(text) && !/search|filter|github/.test(text)) {
           sendSignal("form_submit", []);
        }
        break;
      }
      target = target.parentElement;
    }
  },
  true
);

// --- DOM confirmation banner detection --------------------------------------
// ATS confirmation banners typically appear after an async submit with no
// full navigation, so we watch for DOM mutations rather than relying only
// on the submit event above.
let alreadySignaledConfirmation = false;
let lastSignaledUrl = location.href;

let extractedCompanyFromDOM = null;
let extractedRoleFromDOM = null;

const observer = new MutationObserver(() => {
  if (location.href !== lastSignaledUrl) {
    alreadySignaledConfirmation = false;
    lastSignaledUrl = location.href;
    extractedCompanyFromDOM = null;
    extractedRoleFromDOM = null;
  }
  if (alreadySignaledConfirmation) return;
  const bodyText = document.body?.innerText || "";
  const lowerBodyText = bodyText.toLowerCase();
  const hit = CONFIRMATION_PHRASES.find((p) => lowerBodyText.includes(p));
  if (hit) {
    // Try to extract Role and Company from the surrounding text
    const index = lowerBodyText.indexOf(hit);
    const context = bodyText.substring(Math.max(0, index - 80), Math.min(bodyText.length, index + 150)).replace(/\n/g, " ");
    
    // Look for: "Thank you for applying to Software Engineer at Acme Corp"
    // Or: "Your application for Software Engineer at Acme Corp has been submitted"
    const match = context.match(/(?:applying to|application for)\s+(.+?)\s+(?:at|to)\s+([^.!]+)/i);
    if (match) {
        extractedRoleFromDOM = match[1].trim();
        extractedCompanyFromDOM = match[2].trim();
    }
    
    alreadySignaledConfirmation = true;
    sendSignal("dom_confirmation", [hit]);
  }
});

observer.observe(document.body, { childList: true, subtree: true, characterData: true });

} // end initApplicationDetection

// --- Manual trigger detection (from popup) ----------------------------------
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "trigger_manual_extraction") {
    // We can call sendSignal directly if the script is initialized, but if not we should define a fallback or just call it.
    // Wait, sendSignal is scoped inside initApplicationDetection. Let's move this inside or call the global one.
    // It's easier to put this listener globally and define a lightweight sender if initApplicationDetection hasn't run.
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

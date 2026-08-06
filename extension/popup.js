const BACKEND_URL = "http://localhost:8787";

let cache = [];
let currentTab = "review";
let isFirstLoad = true;

const listEl = document.getElementById("list");
const emptyEl = document.getElementById("empty");
const countEl = document.getElementById("count");
const subheadEl = document.getElementById("subhead");
const statusEl = document.getElementById("backendStatus");
const modalEl = document.getElementById("custom-confirm-modal");
const modalMsgEl = document.getElementById("custom-confirm-msg");
const modalOkBtn = document.getElementById("custom-confirm-ok");
const modalCancelBtn = document.getElementById("custom-confirm-cancel");

function showConfirmDialog(message, onConfirm) {
  if (!modalEl || !modalMsgEl || !modalOkBtn || !modalCancelBtn) {
    if (confirm(message)) onConfirm();
    return;
  }
  modalMsgEl.textContent = message;
  modalEl.style.display = "flex";

  const handleOk = async () => {
    cleanup();
    await onConfirm();
  };

  const handleCancel = () => {
    cleanup();
  };

  function cleanup() {
    modalEl.style.display = "none";
    modalOkBtn.removeEventListener("click", handleOk);
    modalCancelBtn.removeEventListener("click", handleCancel);
  }

  modalOkBtn.addEventListener("click", handleOk);
  modalCancelBtn.addEventListener("click", handleCancel);
}
const searchInput = document.getElementById("search-input");
const sourceFilter = document.getElementById("source-filter");
const themeToggle = document.getElementById("theme-toggle");
const themeStylesheet = document.getElementById("theme-stylesheet");

let searchQuery = "";

if (searchInput) {
  searchInput.addEventListener("input", (e) => {
    searchQuery = e.target.value.toLowerCase();
    render();
  });
}

if (sourceFilter) {
  sourceFilter.addEventListener("change", () => {
    sourceFilter.blur();
    render();
  });
}

// Automatically clear select dropdown focus/hover highlight when clicking anywhere else
window.addEventListener("pointerdown", (e) => {
  if (sourceFilter && e.target !== sourceFilter && !sourceFilter.contains(e.target)) {
    sourceFilter.blur();
  }
});

function applyTheme() {
  themeStylesheet.href = "popup-blueprint.css";
}

applyTheme();

const manualTriggerBtn = document.getElementById("manual-trigger-btn");
if (manualTriggerBtn) {
  manualTriggerBtn.addEventListener("click", async () => {
    manualTriggerBtn.textContent = "Scraping...";
    manualTriggerBtn.disabled = true;
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab && tab.id) {
        const results = await chrome.scripting.executeScript({
          target: { tabId: tab.id, allFrames: true },
          func: () => document.body?.innerText || ""
        });
        
        const combinedText = results
          .map(r => r.result)
          .filter(text => text && text.trim().length > 0)
          .join("\n\n--- FRAME BOUNDARY ---\n\n");

        await chrome.runtime.sendMessage({
          type: "job_tracker_signal",
          url: tab.url,
          event_type: "manual_trigger",
          dom_hints: [],
          company_guess: null,
          role_guess: null,
          page_text: combinedText || null
        });
      }
    } catch (e) {
      console.warn("Failed to Scrape extraction", e);
    }
    setTimeout(() => {
      manualTriggerBtn.textContent = "Scrape";
      manualTriggerBtn.disabled = false;
      fetchApplications();
    }, 1500);
  });
}

function getSourceText(app) {
  if (app.ats_source && app.ats_source.trim()) {
    const s = app.ats_source.trim();
    const s_lower = s.lower ? s.lower() : s.toLowerCase();
    if (s_lower === "unknown" || s_lower === "none" || s_lower === "other") {
      return "Other / Unknown";
    }
    if (s_lower.includes("manual")) return "Manual Entry";
    if (s_lower.includes("career") || s_lower.includes("site") || s_lower.includes("direct")) return "Career Page";
    return s;
  }
  try {
    const parsedSignals = JSON.parse(app.signals_json || "[]");
    if (parsedSignals.some(s => s.source === "email")) {
      return "Email";
    }
  } catch (_) {}
  return "Other / Unknown";
}

function updateSourceFilter() {
  const filter = document.getElementById("source-filter");
  if (!filter) return;
  const currentValue = filter.value;
  const sources = new Set();
  
  cache.forEach(app => {
    sources.add(getSourceText(app));
  });
  
  filter.innerHTML = '<option value="">All Sources</option>';
  Array.from(sources).sort().forEach(src => {
    const opt = document.createElement("option");
    opt.value = src;
    opt.textContent = src;
    filter.appendChild(opt);
  });
  
  if (sources.has(currentValue)) {
    filter.value = currentValue;
  }
}

async function fetchApplications() {
  try {
    const res = await fetch(`${BACKEND_URL}/applications`);
    cache = await res.json();
    statusEl.textContent = "";
    statusEl.className = "backend-status ok";
    subheadEl.textContent = "Live";
    
    const reviewCount = cache.filter(a => a.status === "pending" && a.status !== "ignored").length;
    if (chrome.action && chrome.action.setBadgeText) {
      if (reviewCount > 0) {
        chrome.action.setBadgeText({ text: "i" });
        chrome.action.setBadgeBackgroundColor({ color: "#f59e0b" });
      } else {
        chrome.action.setBadgeText({ text: "" });
      }
    }
    
    updateSourceFilter();
    
    if (isFirstLoad) {
      isFirstLoad = false;
      if (reviewCount === 0) {
        const trackedTabBtn = document.querySelector('[data-tab="confirmed"]');
        if (trackedTabBtn) trackedTabBtn.click();
        return; // the click will trigger render()
      }
    }
  } catch (err) {
    statusEl.textContent = "";
    statusEl.className = "backend-status down";
    subheadEl.textContent = "Offline";
    cache = [];
  }
  render();
}

function filteredRows() {
  const sourceFilterValue = document.getElementById("source-filter")?.value;
  return cache.filter((a) => {
    if (a.status === "ignored") return false;
    
    let matchesTab = false;
    if (currentTab === "review") {
      matchesTab = a.status === "pending";
    } else if (currentTab === "confirmed") {
      matchesTab = a.status === "confirmed" || a.status === "edited" || a.status === "auto_confirmed";
    } else if (currentTab === "rejected") {
      matchesTab = a.status === "rejected";
    }
    if (!matchesTab) return false;

    if (sourceFilterValue) {
      if (getSourceText(a) !== sourceFilterValue) return false;
    }

    if (searchQuery) {
      const co = (a.company || "").toLowerCase();
      const ro = (a.role || "").toLowerCase();
      if (!co.includes(searchQuery) && !ro.includes(searchQuery)) {
        return false;
      }
    }
    
    return true;
  });
}

function tierLabel(tier) {
  return { confirmed: "Confirmed", reasonable: "Reasonable", low: "Low", ignore: "Ignored" }[tier] || tier;
}

function updateTabBadges() {
  const reviewCount = cache.filter(a => a.status === "pending" && a.status !== "ignored").length;
  const confirmedCount = cache.filter(a => a.status === "confirmed" || a.status === "edited" || a.status === "auto_confirmed").length;
  const rejectedCount = cache.filter(a => a.status === "rejected").length;
  
  const badgeReview = document.getElementById("badge-review");
  const badgeConfirmed = document.getElementById("badge-confirmed");
  const badgeRejected = document.getElementById("badge-rejected");
  const tabRejected = document.getElementById("tab-rejected");
  
  if (badgeReview) badgeReview.textContent = reviewCount;
  if (badgeConfirmed) badgeConfirmed.textContent = confirmedCount;
  if (badgeRejected) badgeRejected.textContent = rejectedCount;
  
  if (tabRejected) {
    if (rejectedCount > 0) {
      tabRejected.style.display = "inline-block";
    } else {
      tabRejected.style.display = "none";
      if (currentTab === "rejected") {
        document.querySelector('[data-tab="review"]').click();
      }
    }
  }
}

function isToday(date) {
  const today = new Date();
  return date.getDate() === today.getDate() && date.getMonth() === today.getMonth() && date.getFullYear() === today.getFullYear();
}

function isYesterday(date) {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  return date.getDate() === yesterday.getDate() && date.getMonth() === yesterday.getMonth() && date.getFullYear() === yesterday.getFullYear();
}

function updateStats() {
  let todayCount = 0;
  let yesterdayCount = 0;
  cache.forEach(a => {
    if (a.status === "ignored") return;
    const d = new Date(a.first_detected_at);
    if (isToday(d)) todayCount++;
    else if (isYesterday(d)) yesterdayCount++;
  });
  
  const statToday = document.getElementById("stat-today");
  const statYesterday = document.getElementById("stat-yesterday");
  if (statToday) statToday.textContent = todayCount;
  if (statYesterday) statYesterday.textContent = yesterdayCount;
}

function renderRow(app, index) {
  const row = document.createElement("div");
  row.className = `row`;
  row.style.animationDelay = `${index * 0.05}s`;

  let sourceText = getSourceText(app);

  const weights = {
    jd: 4,
    qualification: 3,
    experience: 3,
    salary: 3,
    location: 1,
    job_type: 1,
    company: 1,
    role: 1
  };
  
  let score = 0;
  for (const [f, weight] of Object.entries(weights)) {
    if (app[f] && app[f].trim() !== "" && app[f].trim().toLowerCase() !== "unknown company" && app[f].trim().toLowerCase() !== "unknown role") {
      score += weight;
    }
  }
  
  let richnessClass = "richness-low";
  let richnessText = "Low detail";
  if (score >= 17) {
    richnessClass = "richness-max";
    richnessText = "Perfect detail";
  } else if (score >= 12) {
    richnessClass = "richness-high";
    richnessText = "High detail";
  } else if (score >= 6) {
    richnessClass = "richness-medium";
    richnessText = "Med detail";
  }

  row.innerHTML = `
    <div class="row-main" style="cursor: pointer;" data-action="toggle-details" data-id="${app.id}">
      <div class="row-top">
        <div>
          <div class="row-company">${escapeHtml(app.company)}</div>
          <div class="row-role">${app.url ? `<a href="${escapeHtml(app.url)}" target="_blank" style="color: inherit; text-decoration: underline;" onclick="event.stopPropagation();">${escapeHtml(app.role)}</a>` : escapeHtml(app.role)}</div>
        </div>
        <div class="row-richness" title="${richnessText}">
          <span class="richness-dot ${richnessClass}"></span>
        </div>
      </div>
      <div class="row-source">via ${sourceText}</div>
    </div>
    <div class="row-actions">
      ${app.status === 'pending' ? `
        <button class="confirm" data-action="confirm" data-id="${app.id}">Confirm</button>
        <button data-action="edit" data-id="${app.id}">Edit</button>
        <button class="ignore" data-action="ignore" data-id="${app.id}">Ignore</button>
        <button class="reject icon-btn" data-action="reject" data-id="${app.id}" title="Reject">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="pointer-events: none;"><circle cx="12" cy="12" r="10"></circle><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"></line></svg>
        </button>
        <button class="delete icon-btn" data-action="delete" data-id="${app.id}" title="Delete">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="pointer-events: none;"><path d="M3 6h18"></path><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"></path></svg>
        </button>
      ` : `
        <button data-action="edit" data-id="${app.id}" style="margin-left: auto; margin-right: 8px;">Edit</button>
        ${app.status !== 'rejected' ? `
        <button class="reject icon-btn" data-action="reject" data-id="${app.id}" title="Reject" style="margin-right: 8px;">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="pointer-events: none;"><circle cx="12" cy="12" r="10"></circle><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"></line></svg>
        </button>` : ''}
        <button class="delete icon-btn" data-action="delete" data-id="${app.id}" title="Delete">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="pointer-events: none;"><path d="M3 6h18"></path><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"></path></svg>
        </button>
      `}
    </div>
    <div class="app-details" id="details-${app.id}">
      <div class="detail-item"><strong>Date Filled:</strong> ${new Date(app.first_detected_at).toLocaleDateString(undefined, {year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'})}</div>
      ${app.location ? `<div class="detail-item"><strong>Location:</strong> ${escapeHtml(app.location)}</div>` : ''}
      ${app.job_type ? `<div class="detail-item"><strong>Type:</strong> ${escapeHtml(app.job_type)}</div>` : ''}
      ${app.salary ? `<div class="detail-item"><strong>Salary:</strong> ${escapeHtml(app.salary)}</div>` : ''}
      ${app.experience ? `<div class="detail-item"><strong>Experience:</strong> ${escapeHtml(app.experience)}</div>` : ''}
      ${app.qualification ? `<div class="detail-item"><strong>Qualification:</strong> ${escapeHtml(app.qualification)}</div>` : ''}
      ${app.jd ? `<div class="detail-item jd"><strong>Job Description:</strong><br/>${escapeHtml(app.jd)}</div>` : ''}
    </div>
    <div class="edit-form" id="edit-${app.id}">
      <input type="text" placeholder="Company" value="${escapeHtml(app.company)}" data-field="company" />
      <input type="text" placeholder="Role" value="${escapeHtml(app.role)}" data-field="role" />
      <input type="text" placeholder="Via (e.g. LinkedIn)" value="${escapeHtml(sourceText === 'unknown' ? '' : sourceText)}" data-field="ats_source" />
      <input type="text" placeholder="URL" value="${escapeHtml(app.url || '')}" data-field="url" />
      <input type="text" placeholder="Location" value="${escapeHtml(app.location)}" data-field="location" />
      <input type="text" placeholder="Job Type" value="${escapeHtml(app.job_type)}" data-field="job_type" />
      <input type="text" placeholder="Salary" value="${escapeHtml(app.salary)}" data-field="salary" />
      <input type="text" placeholder="Experience" value="${escapeHtml(app.experience)}" data-field="experience" />
      <input type="text" placeholder="Qualification" value="${escapeHtml(app.qualification)}" data-field="qualification" />
      <textarea placeholder="Job Description" data-field="jd" rows="4">${escapeHtml(app.jd)}</textarea>
      <div class="save-row">
        <button data-action="save-edit" data-id="${app.id}">Save</button>
      </div>
    </div>
  `;
  return row;
}

function render() {
  updateTabBadges();
  updateStats();
  const rows = filteredRows();
  listEl.innerHTML = "";
  emptyEl.hidden = rows.length > 0;
  
  if (rows.length === 0) {
    const emptyTitle = emptyEl.querySelector(".empty-title");
    const emptyBody = emptyEl.querySelector(".empty-body");
    if (currentTab === "review") {
      emptyTitle.textContent = "Nothing waiting on you";
      if (searchQuery) emptyBody.textContent = "No applications match your search.";
      else emptyBody.textContent = "Detected applications will land here for a quick confirm, edit, or ignore.";
    } else if (currentTab === "confirmed") {
      emptyTitle.textContent = "No tracked jobs";
      if (searchQuery) emptyBody.textContent = "No applications match your search.";
      else emptyBody.textContent = "Jobs you confirm or edit will appear here.";
    } else if (currentTab === "rejected") {
      emptyTitle.textContent = "No rejected jobs";
      if (searchQuery) emptyBody.textContent = "No applications match your search.";
      else emptyBody.textContent = "Applications you reject will appear here.";
    }
  }

  countEl.textContent = `${rows.length} item${rows.length === 1 ? "" : "s"}`;

  // Sort rows descending by date to preserve grouping order
  rows.sort((a, b) => new Date(b.first_detected_at) - new Date(a.first_detected_at));

  function getDateLabel(d) {
    if (isToday(d)) return "Today";
    if (isYesterday(d)) return "Yesterday";
    
    const today = new Date();
    today.setHours(0,0,0,0);
    const dStart = new Date(d);
    dStart.setHours(0,0,0,0);
    
    const diffTime = today.getTime() - dStart.getTime();
    const diffDays = Math.round(diffTime / (1000 * 3600 * 24));
    
    if (diffDays > 0 && diffDays < 7) {
      return d.toLocaleDateString(undefined, { weekday: 'long' });
    } else {
      return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
    }
  }

  const grouped = new Map();
  rows.forEach(app => {
    const d = new Date(app.first_detected_at);
    const label = getDateLabel(d);
    if (!grouped.has(label)) {
      grouped.set(label, []);
    }
    grouped.get(label).push(app);
  });

  let displayIndex = 0;
  grouped.forEach((items, title) => {
    if (items.length === 0) return;
    
    const groupDiv = document.createElement("div");
    groupDiv.className = "date-group";
    
    const header = document.createElement("div");
    header.className = "date-group-header";
    header.textContent = title;
    groupDiv.appendChild(header);
    
    items.forEach(app => {
      groupDiv.appendChild(renderRow(app, displayIndex++));
    });
    
    listEl.appendChild(groupDiv);
  });
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str ?? "";
  return div.innerHTML;
}

listEl.addEventListener("click", async (e) => {
  const target = e.target.closest("[data-action]");
  if (!target) return;
  const action = target.dataset.action;
  const id = target.dataset.id;

  if (action === "toggle-details") {
    const detailsEl = document.getElementById(`details-${id}`);
    const isOpening = !detailsEl.classList.contains("open");
    document.querySelectorAll(".app-details.open, .edit-form.open").forEach(el => el.classList.remove("open"));
    if (isOpening) {
      detailsEl.classList.add("open");
    }
  } else if (action === "confirm") {
    await fetch(`${BACKEND_URL}/applications/${id}/confirm`, { method: "POST" });
    fetchApplications();
  } else if (action === "ignore") {
    await fetch(`${BACKEND_URL}/applications/${id}/ignore`, { method: "POST" });
    fetchApplications();
  } else if (action === "reject") {
    await fetch(`${BACKEND_URL}/applications/${id}/reject`, { method: "POST" });
    fetchApplications();
  } else if (action === "delete") {
    const app = cache.find(a => String(a.id) === String(id));
    const label = app ? `"${app.role} at ${app.company}"` : "this application";
    showConfirmDialog(`Are you sure you want to delete ${label}?`, async () => {
      await fetch(`${BACKEND_URL}/applications/${id}`, { method: "DELETE" });
      fetchApplications();
    });
  } else if (action === "edit") {
    const editEl = document.getElementById(`edit-${id}`);
    const isOpening = !editEl.classList.contains("open");
    document.querySelectorAll(".app-details.open, .edit-form.open").forEach(el => el.classList.remove("open"));
    if (isOpening) {
      editEl.classList.add("open");
    }
  } else if (action === "save-edit") {
    const form = document.getElementById(`edit-${id}`);
    const company = form.querySelector('[data-field="company"]').value.trim();
    const role = form.querySelector('[data-field="role"]').value.trim();
    const ats_source = form.querySelector('[data-field="ats_source"]').value.trim();
    const url = form.querySelector('[data-field="url"]').value.trim();
    const location = form.querySelector('[data-field="location"]').value.trim();
    const job_type = form.querySelector('[data-field="job_type"]').value.trim();
    const salary = form.querySelector('[data-field="salary"]').value.trim();
    const experience = form.querySelector('[data-field="experience"]').value.trim();
    const qualification = form.querySelector('[data-field="qualification"]').value.trim();
    const jd = form.querySelector('[data-field="jd"]').value.trim();
    await fetch(`${BACKEND_URL}/applications/${id}/edit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ company, role, ats_source, url, location, job_type, salary, experience, qualification, jd }),
    });
    fetchApplications();
  }
});

fetchApplications();

// Tab switching logic
document.querySelectorAll(".tabs .tab-btn").forEach(btn => {
  btn.addEventListener("click", (e) => {
    document.querySelectorAll(".tabs .tab-btn").forEach(b => b.classList.remove("active"));
    const targetBtn = e.currentTarget;
    targetBtn.classList.add("active");
    currentTab = targetBtn.dataset.tab;
    render();
  });
});

const showManualAddBtn = document.getElementById("show-manual-add-btn");
const manualAddForm = document.getElementById("manual-add-form");
const manualCancelBtn = document.getElementById("manual-cancel-btn");
const manualSaveBtn = document.getElementById("manual-save-btn");

if (showManualAddBtn) {
  showManualAddBtn.addEventListener("click", () => {
    showManualAddBtn.style.display = "none";
    manualAddForm.style.display = "flex";
  });
}

// Job++ Sub-Option Tabs (Form Fill vs AI Text Extract)
const jobplusTabForm = document.getElementById("jobplus-tab-form");
const jobplusTabAi = document.getElementById("jobplus-tab-ai");
const jobplusFormMode = document.getElementById("jobplus-form-mode");
const jobplusAiMode = document.getElementById("jobplus-ai-mode");
const manualAiExtractBtn = document.getElementById("manual-ai-extract-btn");
const manualAiCancelBtn = document.getElementById("manual-ai-cancel-btn");
const manualAiText = document.getElementById("manual-ai-text");
const manualAiStatus = document.getElementById("manual-ai-status");

if (jobplusTabForm && jobplusTabAi) {
  jobplusTabForm.addEventListener("click", () => {
    jobplusTabForm.classList.add("active");
    jobplusTabAi.classList.remove("active");
    jobplusFormMode.style.display = "flex";
    jobplusAiMode.style.display = "none";
  });

  jobplusTabAi.addEventListener("click", () => {
    jobplusTabAi.classList.add("active");
    jobplusTabForm.classList.remove("active");
    jobplusAiMode.style.display = "flex";
    jobplusFormMode.style.display = "none";
  });
}

function resetManualAdd() {
  manualAddForm.style.display = "none";
  showManualAddBtn.style.display = "block";
  document.getElementById("manual-company").value = "";
  document.getElementById("manual-role").value = "";
  document.getElementById("manual-via").value = "";
  document.getElementById("manual-url").value = "";
  document.getElementById("manual-location").value = "";
  document.getElementById("manual-job_type").value = "";
  document.getElementById("manual-salary").value = "";
  document.getElementById("manual-experience").value = "";
  document.getElementById("manual-qualification").value = "";
  document.getElementById("manual-jd").value = "";
  if (manualAiText) manualAiText.value = "";
  if (manualAiStatus) manualAiStatus.textContent = "";

  // Switch back to "Tracked" tab default
  const trackedTabBtn = document.querySelector('.tabs [data-tab="confirmed"]');
  if (trackedTabBtn) {
    document.querySelectorAll(".tabs .tab-btn").forEach(b => b.classList.remove("active"));
    trackedTabBtn.classList.add("active");
    currentTab = "confirmed";
  }
  render();
}

if (manualCancelBtn) {
  manualCancelBtn.addEventListener("click", resetManualAdd);
}
if (manualAiCancelBtn) {
  manualAiCancelBtn.addEventListener("click", resetManualAdd);
}

if (manualSaveBtn) {
  manualSaveBtn.addEventListener("click", async () => {
    const company = document.getElementById("manual-company").value.trim();
    const role = document.getElementById("manual-role").value.trim();
    const ats_source = document.getElementById("manual-via").value.trim();
    const url = document.getElementById("manual-url").value.trim();
    const location = document.getElementById("manual-location").value.trim();
    const job_type = document.getElementById("manual-job_type").value.trim();
    const salary = document.getElementById("manual-salary").value.trim();
    const experience = document.getElementById("manual-experience").value.trim();
    const qualification = document.getElementById("manual-qualification").value.trim();
    const jd = document.getElementById("manual-jd").value.trim();

    if (!company || !role) {
      alert("Company and Role are required.");
      return;
    }

    manualSaveBtn.textContent = "Saving...";
    manualSaveBtn.disabled = true;

    try {
      await fetch(`${BACKEND_URL}/applications/manual`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ company, role, ats_source, url, location, job_type, salary, experience, qualification, jd }),
      });
      resetManualAdd();
      fetchApplications();
    } catch (err) {
      alert("Failed to save application.");
    } finally {
      manualSaveBtn.textContent = "Save";
      manualSaveBtn.disabled = false;
    }
  });
}

if (manualAiExtractBtn) {
  manualAiExtractBtn.addEventListener("click", async () => {
    const text = manualAiText.value.trim();
    if (!text) {
      manualAiStatus.textContent = "Please paste text first.";
      manualAiStatus.style.color = "#ef4444";
      return;
    }

    manualAiExtractBtn.textContent = "Extracting via AI...";
    manualAiExtractBtn.disabled = true;

    let modelName = "AI Model";
    try {
      const infoRes = await fetch(`${BACKEND_URL}/llm_info`);
      if (infoRes.ok) {
        const info = await infoRes.json();
        if (info.model && info.model !== "None (Disabled)") {
          modelName = info.model;
        }
      }
    } catch (_) {}

    manualAiStatus.textContent = `Processing text with ${modelName}...`;
    manualAiStatus.style.color = "#3b82f6";

    try {
      const res = await fetch(`${BACKEND_URL}/signals/browser`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: "",
          event_type: "manual_text_extraction",
          page_text: text
        }),
      });

      const data = await res.json();
      if (data.ok) {
        manualAiStatus.textContent = "Job extracted & saved!";
        manualAiStatus.style.color = "#10b981";
        setTimeout(() => {
          resetManualAdd();
          fetchApplications();
        }, 800);
      } else {
        manualAiStatus.textContent = data.reason || "Extraction failed.";
        manualAiStatus.style.color = "#ef4444";
      }
    } catch (err) {
      manualAiStatus.textContent = "Error connecting to backend server.";
      manualAiStatus.style.color = "#ef4444";
    } finally {
      manualAiExtractBtn.textContent = "Extract & Save Job";
      manualAiExtractBtn.disabled = false;
    }
  });
}

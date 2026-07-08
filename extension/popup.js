const BACKEND_URL = "http://localhost:8787";

let cache = [];

const listEl = document.getElementById("list");
const emptyEl = document.getElementById("empty");
const countEl = document.getElementById("count");
const subheadEl = document.getElementById("subhead");
const statusEl = document.getElementById("backendStatus");

const manualTriggerBtn = document.getElementById("manual-trigger-btn");
if (manualTriggerBtn) {
  manualTriggerBtn.addEventListener("click", async () => {
    manualTriggerBtn.textContent = "Triggering...";
    manualTriggerBtn.disabled = true;
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab && tab.id) {
        await chrome.tabs.sendMessage(tab.id, { type: "trigger_manual_extraction" });
      }
    } catch (e) {
      console.warn("Failed to trigger extraction", e);
    }
    setTimeout(() => {
      manualTriggerBtn.textContent = "Add Job";
      manualTriggerBtn.disabled = false;
      fetchApplications();
    }, 1500);
  });
}

async function fetchApplications() {
  try {
    const res = await fetch(`${BACKEND_URL}/applications`);
    cache = await res.json();
    statusEl.textContent = "";
    statusEl.className = "backend-status ok";
    subheadEl.textContent = "Live";
    
    // Clear the notification badge since the user is now looking at the queue
    if (chrome.action && chrome.action.setBadgeText) {
      chrome.action.setBadgeText({ text: "" });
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
  return cache.filter((a) => a.status !== "ignored");
}

function tierLabel(tier) {
  return { confirmed: "Confirmed", reasonable: "Reasonable", low: "Low", ignore: "Ignored" }[tier] || tier;
}

function render() {
  const rows = filteredRows();
  listEl.innerHTML = "";
  emptyEl.hidden = rows.length > 0;
  countEl.textContent = `${rows.length} item${rows.length === 1 ? "" : "s"}`;

  rows.forEach((app, index) => {
    const row = document.createElement("div");
    row.className = `row tier-${app.confidence_tier}`;
    row.style.animationDelay = `${index * 0.05}s`;

    let sourceText = "unknown";
    try {
      const parsedSignals = JSON.parse(app.signals_json);
      const isEmail = parsedSignals.some(s => s.source === "email");
      if (app.ats_source) {
        sourceText = app.ats_source;
      } else if (isEmail) {
        sourceText = "Email";
      } else {
        sourceText = "Browser Extension";
      }
    } catch (_) {}

    row.innerHTML = `
      <div class="row-main" style="cursor: pointer;" data-action="toggle-details" data-id="${app.id}">
        <div class="row-top">
          <div>
            <div class="row-company">${escapeHtml(app.company)}</div>
            <div class="row-role">${app.url ? `<a href="${escapeHtml(app.url)}" target="_blank" style="color: inherit; text-decoration: underline;" onclick="event.stopPropagation();">${escapeHtml(app.role)}</a>` : escapeHtml(app.role)}</div>
          </div>
          <div class="row-score">${app.status === 'pending' ? tierLabel(app.confidence_tier) : app.status.replace("_", " ")}</div>
        </div>
        <div class="row-source">via ${sourceText}</div>
      </div>
      <div class="row-actions">
        ${app.status === 'pending' ? `
          <button class="confirm" data-action="confirm" data-id="${app.id}">Confirm</button>
          <button data-action="edit" data-id="${app.id}">Edit</button>
          <button class="ignore" data-action="ignore" data-id="${app.id}">Ignore</button>
          <button class="delete icon-btn" data-action="delete" data-id="${app.id}" title="Delete">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="pointer-events: none;"><path d="M3 6h18"></path><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"></path></svg>
          </button>
        ` : `
          <button data-action="edit" data-id="${app.id}" style="margin-left: auto; margin-right: 8px;">Edit</button>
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
        ${app.jd ? `<div class="detail-item jd"><strong>Job Description:</strong><br/>${escapeHtml(app.jd)}</div>` : ''}
      </div>
      <div class="edit-form" id="edit-${app.id}">
        <input type="text" placeholder="Company" value="${escapeHtml(app.company)}" data-field="company" />
        <input type="text" placeholder="Role" value="${escapeHtml(app.role)}" data-field="role" />
        <input type="text" placeholder="Location" value="${escapeHtml(app.location)}" data-field="location" />
        <input type="text" placeholder="Job Type" value="${escapeHtml(app.job_type)}" data-field="job_type" />
        <input type="text" placeholder="Salary" value="${escapeHtml(app.salary)}" data-field="salary" />
        <input type="text" placeholder="Experience" value="${escapeHtml(app.experience)}" data-field="experience" />
        <textarea placeholder="Job Description" data-field="jd" rows="4">${escapeHtml(app.jd)}</textarea>
        <div class="save-row">
          <button data-action="save-edit" data-id="${app.id}">Save</button>
        </div>
      </div>
    `;
    listEl.appendChild(row);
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
    document.getElementById(`details-${id}`).classList.toggle("open");
  } else if (action === "confirm") {
    await fetch(`${BACKEND_URL}/applications/${id}/confirm`, { method: "POST" });
    fetchApplications();
  } else if (action === "ignore") {
    await fetch(`${BACKEND_URL}/applications/${id}/ignore`, { method: "POST" });
    fetchApplications();
  } else if (action === "delete") {
    if (confirm("Are you sure you want to permanently delete this application?")) {
      await fetch(`${BACKEND_URL}/applications/${id}`, { method: "DELETE" });
      fetchApplications();
    }
  } else if (action === "edit") {
    document.getElementById(`edit-${id}`).classList.toggle("open");
  } else if (action === "save-edit") {
    const form = document.getElementById(`edit-${id}`);
    const company = form.querySelector('[data-field="company"]').value.trim();
    const role = form.querySelector('[data-field="role"]').value.trim();
    const location = form.querySelector('[data-field="location"]').value.trim();
    const job_type = form.querySelector('[data-field="job_type"]').value.trim();
    const salary = form.querySelector('[data-field="salary"]').value.trim();
    const experience = form.querySelector('[data-field="experience"]').value.trim();
    const jd = form.querySelector('[data-field="jd"]').value.trim();
    await fetch(`${BACKEND_URL}/applications/${id}/edit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ company, role, location, job_type, salary, experience, jd }),
    });
    fetchApplications();
  }
});

fetchApplications();

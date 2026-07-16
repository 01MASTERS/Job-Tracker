"""
Phase 1 Job Application Tracker -- backend.

Endpoints:
  POST /signals/browser   <- extension background/content scripts post here
  POST /signals/email     <- any mail-fetching job posts parsed emails here
  GET  /applications      <- list applications (optional ?status=)
  POST /applications/{id}/confirm
  POST /applications/{id}/edit
  POST /applications/{id}/ignore

Run:
  pip install -r requirements.txt
  uvicorn main:app --reload --port 8787
"""
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

import db
from models import BrowserSignal, EmailSignalIn, EditPayload, ExtractPageRequest, ManualApplicationPayload
from ats_parsers import match_ats
from email_parser import parse_email
from confidence import Signal, combine_signals, score_to_tier, status_for_tier, TIER_IGNORE

app = FastAPI(title="Job Application Tracker - Phase 1")

# The extension runs as a browser extension origin, not a normal http(s)
# origin -- CORS is wide open here for Phase 1 simplicity. Tighten this
# (e.g. to the extension's chrome-extension:// id) before shipping wider.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def _startup():
    db.init_db()


def _resolve_application(company: str, role: str, ats_source: str | None, signals: list[Signal], url: str | None = None, jd: str | None = None, salary: str | None = None, experience: str | None = None, location: str | None = None, job_type: str | None = None, qualification: str | None = None):
    """Shared logic: score signals, check for a duplicate, and either merge
    into an existing application or insert a new one."""
    score = combine_signals(signals)
    tier = score_to_tier(score)
    status = status_for_tier(tier)

    signal_dicts = [{"source": s.source, "weight": s.weight, "detail": s.detail} for s in signals]

    if tier == TIER_IGNORE:
        # Don't create/update an application row, but the raw signal is
        # still preserved via signal_log (called by the route handlers).
        return None, score, tier

    dup = db.find_candidate_duplicate(company, role)
    if dup:
        merged_score, merged_tier = db.merge_into_application(dup["id"], signal_dicts, jd=jd, salary=salary, experience=experience, location=location, job_type=job_type, qualification=qualification)
        return dup["id"], merged_score, merged_tier

    app_id = db.insert_application(company, role, ats_source, score, tier, status, signal_dicts, url=url, jd=jd, salary=salary, experience=experience, location=location, job_type=job_type, qualification=qualification)
    return app_id, score, tier

@app.post("/extract_page")
def extract_page(request: ExtractPageRequest):
    import llm_extractor
    company, role, source, jd, salary, experience, location, job_type, qualification = llm_extractor.extract(request.page_text)
    return {
        "company": company,
        "role": role,
        "source": source,
        "jd": jd,
        "salary": salary,
        "experience": experience,
        "location": location,
        "job_type": job_type,
        "qualification": qualification
    }


@app.post("/signals/browser")
def receive_browser_signal(signal: BrowserSignal):
    ats_name, ats_weight = match_ats(signal.url, signal.dom_hints)

    weight = 0.0
    if signal.event_type == "form_submit":
        weight = max(weight, 30)
    if signal.event_type == "manual_trigger":
        weight = max(weight, 85)
    if signal.event_type == "dom_confirmation":
        # This is a floor, not the primary source of truth: content.js only
        # ever fires "dom_confirmation" after it has already matched a real
        # confirmation phrase in the page text, and match_ats() below
        # re-derives the actual evidence weight from that same phrase
        # (55 for an unrecognized vendor, up to 60 for a named ATS with a
        # matching URL). Kept in sync with GENERIC_ATS_WEIGHT so this floor
        # never undercuts the real evidence strength.
        weight = max(weight, 35)
    if ats_weight:
        weight = max(weight, ats_weight)

    if weight == 0 and not ats_name:
        # Nothing recognizable -- log raw and bail out without creating noise.
        db.log_signal("browser_url", signal.model_dump(), None)
        return {"application_id": None, "score": 0, "tier": "ignore"}

    company = signal.company_guess
    role = signal.role_guess
    jd = None
    salary = None
    experience = None
    location = None
    job_type = None
    qualification = None

    if signal.extracted_data:
        ext = signal.extracted_data
        if ext.get("company"): company = ext.get("company")
        if ext.get("role"): role = ext.get("role")
        if ext.get("jd"): jd = ext.get("jd")
        if ext.get("salary"): salary = ext.get("salary")
        if ext.get("experience"): experience = ext.get("experience")
        if ext.get("source") and not ats_name: ats_name = ext.get("source")
        if ext.get("location"): location = ext.get("location")
        if ext.get("job_type"): job_type = ext.get("job_type")
        if ext.get("qualification"): qualification = ext.get("qualification")
    elif signal.event_type in ("form_submit", "dom_confirmation", "manual_trigger") and signal.page_text:
        import llm_extractor
        llm_company, llm_role, llm_source, llm_jd, llm_salary, llm_experience, llm_location, llm_job_type, llm_qualification = llm_extractor.extract(signal.page_text)
        if llm_company:
            company = llm_company
        if llm_role:
            role = llm_role
        if llm_jd:
            jd = llm_jd
        if llm_salary:
            salary = llm_salary
        if llm_experience:
            experience = llm_experience
        if llm_source and not ats_name:
            ats_name = llm_source
        if llm_location:
            location = llm_location
        if llm_job_type:
            job_type = llm_job_type
        if llm_qualification:
            qualification = llm_qualification

    company = company or "Unknown Company"
    role = role or "Unknown Role"

    sig = Signal(source="ats_dom" if ats_name else "browser_url", weight=weight,
                 detail={"url": signal.url, "ats": ats_name, "event_type": signal.event_type})

    app_id, score, tier = _resolve_application(company, role, ats_name, [sig], url=signal.url, jd=jd, salary=salary, experience=experience, location=location, job_type=job_type, qualification=qualification)
    db.log_signal("browser_url", signal.model_dump(), app_id)
    return {"application_id": app_id, "score": score, "tier": tier}


@app.post("/signals/email")
def receive_email_signal(payload: EmailSignalIn):
    parsed = parse_email(payload.subject, payload.sender, payload.body)

    if not parsed.matched:
        db.log_signal("email", payload.model_dump(), None)
        return {"application_id": None, "score": 0, "tier": "ignore"}

    company = parsed.company or "Unknown Company"
    role = parsed.role or "Unknown Role"

    sig = Signal(source="email", weight=parsed.weight,
                 detail={"subject": payload.subject, "sender": payload.sender})

    app_id, score, tier = _resolve_application(company, role, None, [sig])
    db.log_signal("email", payload.model_dump(), app_id)
    return {"application_id": app_id, "score": score, "tier": tier}


@app.get("/applications")
def list_applications(status: str | None = None):
    return db.get_applications(status)


@app.post("/applications/{app_id}/confirm")
def confirm_application(app_id: int):
    if not db.get_application(app_id):
        raise HTTPException(404, "Application not found")
    db.update_application_status(app_id, "confirmed")
    return {"ok": True}


@app.post("/applications/{app_id}/edit")
def edit_application(app_id: int, payload: EditPayload):
    if not db.get_application(app_id):
        raise HTTPException(404, "Application not found")
    db.update_application_status(
        app_id, "edited", 
        company=payload.company, 
        role=payload.role,
        jd=payload.jd,
        salary=payload.salary,
        experience=payload.experience,
        location=payload.location,
        job_type=payload.job_type,
        qualification=payload.qualification
    )
    return {"ok": True}


@app.post("/applications/{app_id}/ignore")
def ignore_application(app_id: int):
    if not db.get_application(app_id):
        raise HTTPException(404, "Application not found")
    db.update_application_status(app_id, "ignored")
    return {"ok": True}


@app.post("/applications/{app_id}/reject")
def reject_application(app_id: int):
    if not db.get_application(app_id):
        raise HTTPException(404, "Application not found")
    db.update_application_status(app_id, "rejected")
    return {"ok": True}


@app.delete("/applications/{app_id}")
def delete_application_route(app_id: int):
    if not db.get_application(app_id):
        raise HTTPException(404, "Application not found")
    db.delete_application(app_id)
    return {"ok": True}


@app.post("/applications/manual")
def create_manual_application(payload: ManualApplicationPayload):
    # Manually created apps start out as 'confirmed'
    app_id = db.insert_application(
        company=payload.company,
        role=payload.role,
        ats_source="manual",
        score=100.0,
        tier="confirmed",
        status="confirmed",
        signals=[{"source": "manual", "weight": 100.0, "detail": {"url": payload.url}}],
        url=payload.url,
        location=payload.location,
        job_type=payload.job_type,
        salary=payload.salary,
        experience=payload.experience,
        qualification=payload.qualification,
        jd=payload.jd
    )
    return {"ok": True, "application_id": app_id}


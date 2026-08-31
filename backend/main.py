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
from models import BrowserSignal, EditPayload, ExtractPageRequest, ManualApplicationPayload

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


@app.get("/llm_info")
def get_llm_info():
    import llm_extractor
    provider = llm_extractor.LLM_PROVIDER
    if provider == "gemini":
        model = llm_extractor.GEMINI_MODEL
    elif provider == "ollama":
        model = llm_extractor.OLLAMA_MODEL
    elif provider == "openai_compatible":
        model = llm_extractor.OPENAI_MODEL
    else:
        model = "None (Disabled)"
    return {"provider": provider, "model": model}


@app.on_event("startup")
def _startup():
    db.init_db()




@app.post("/extract_page")
def extract_page(request: ExtractPageRequest):
    import llm_extractor
    company, role, source, jd, salary, experience, location, job_type, qualification, url = llm_extractor.extract(request.page_text)
    return {
        "company": company,
        "role": role,
        "source": source,
        "jd": jd,
        "salary": salary,
        "experience": experience,
        "location": location,
        "job_type": job_type,
        "qualification": qualification,
        "url": url
    }


@app.post("/signals/browser")
def receive_browser_signal(signal: BrowserSignal):
    ats_name = None
    company = signal.company_guess
    role = signal.role_guess
    jd = None
    salary = None
    experience = None
    location = None
    job_type = None
    qualification = None

    final_url = signal.url

    if signal.extracted_data:
        ext = signal.extracted_data
        if ext.get("company"): company = ext.get("company")
        if ext.get("role"): role = ext.get("role")
        if ext.get("jd"): jd = ext.get("jd")
        if ext.get("salary"): salary = ext.get("salary")
        if ext.get("experience"): experience = ext.get("experience")
        if ext.get("source"): ats_name = ext.get("source")
        if ext.get("location"): location = ext.get("location")
        if ext.get("job_type"): job_type = ext.get("job_type")
        if ext.get("qualification"): qualification = ext.get("qualification")
    elif signal.page_text:
        import llm_extractor
        llm_company, llm_role, llm_source, llm_jd, llm_salary, llm_experience, llm_location, llm_job_type, llm_qualification, llm_url = llm_extractor.extract(signal.page_text)
        if llm_company: company = llm_company
        if llm_role: role = llm_role
        if llm_jd: jd = llm_jd
        if llm_salary: salary = llm_salary
        if llm_experience: experience = llm_experience
        if llm_source: ats_name = llm_source
        if llm_location: location = llm_location
        if llm_job_type: job_type = llm_job_type
        if llm_qualification: qualification = llm_qualification
        if llm_url and not final_url: final_url = llm_url

    company = company or "Unknown Company"
    role = role or "Unknown Role"
    ats_name = ats_name or "Unknown"

    if company == "Unknown Company" and role == "Unknown Role":
        return {"ok": False, "reason": "Failed to extract any meaningful job details"}

    app_id = db.insert_application(
        company=company,
        role=role,
        ats_source=ats_name,
        url=final_url,
        jd=jd,
        salary=salary,
        experience=experience,
        location=location,
        job_type=job_type,
        qualification=qualification
    )
    return {"ok": True, "application_id": app_id, "score": 100.0, "tier": "confirmed"}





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
        url=payload.url,
        jd=payload.jd,
        salary=payload.salary,
        experience=payload.experience,
        location=payload.location,
        job_type=payload.job_type,
        qualification=payload.qualification,
        ats_source=payload.ats_source
    )
    return {"ok": True}


@app.post("/applications/{app_id}/ignore")
def ignore_application(app_id: int):
    if not db.get_application(app_id):
        raise HTTPException(404, "Application not found")
    db.delete_application(app_id)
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
    app_id = db.insert_application(
        company=payload.company,
        role=payload.role,
        ats_source=payload.ats_source or "manual",
        url=payload.url,
        location=payload.location,
        job_type=payload.job_type,
        salary=payload.salary,
        experience=payload.experience,
        qualification=payload.qualification,
        jd=payload.jd,
        status="confirmed"
    )
    return {"ok": True, "application_id": app_id}


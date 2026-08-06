# pyrefly: ignore [missing-import]
from pydantic import BaseModel


class BrowserSignal(BaseModel):
    url: str
    event_type: str          # "navigation" | "form_submit" | "dom_confirmation"
    dom_hints: list[str] = []
    company_guess: str | None = None
    role_guess: str | None = None
    page_text: str | None = None
    extracted_data: dict | None = None

class ExtractPageRequest(BaseModel):
    page_text: str





class EditPayload(BaseModel):
    company: str | None = None
    role: str | None = None
    url: str | None = None
    jd: str | None = None
    salary: str | None = None
    experience: str | None = None
    location: str | None = None
    job_type: str | None = None
    qualification: str | None = None
    ats_source: str | None = None


class ApplicationOut(BaseModel):
    id: int
    company: str
    role: str
    url: str | None = None
    ats_source: str | None
    confidence_score: float
    confidence_tier: str
    status: str
    signals_json: str
    jd: str | None = None
    salary: str | None = None
    experience: str | None = None
    location: str | None = None
    job_type: str | None = None
    qualification: str | None = None
    first_detected_at: str
    last_updated_at: str

class ManualApplicationPayload(BaseModel):
    company: str
    role: str
    url: str | None = None
    location: str | None = None
    job_type: str | None = None
    salary: str | None = None
    experience: str | None = None
    qualification: str | None = None
    jd: str | None = None
    ats_source: str | None = None

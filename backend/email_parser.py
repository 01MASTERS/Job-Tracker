"""
Email confirmation detector.

Phase 1 scope: a rule-based parser that takes already-fetched email fields
(subject/sender/body) and decides whether it looks like a job-application
confirmation, and if so tries to extract company + role.

Wiring note: this module intentionally does NOT include IMAP/OAuth
credentials or polling logic -- that's an infra/deployment concern per
mailbox. `main.py` exposes POST /signals/email so any mail-fetching job
(a cron script, a Gmail push webhook, etc.) can feed parsed emails in here.
"""
import re
from dataclasses import dataclass

CONFIRMATION_SUBJECT_PATTERNS = [
    r"application (received|submitted|confirmation)",
    r"thank(s| you) for applying",
    r"we('ve| have) received your application",
    r"your application to",
]

# Very rough company/role extraction heuristics -- good enough as a Phase 1
# signal; low-confidence extractions get the "low" tier and a human confirms.
ROLE_HINT = re.compile(r"for the (?:role of |position of )?([a-z0-9 /\-]{2,60}?)(?:\b(?:at|in|with)\b|\.|,|$)", re.IGNORECASE)
COMPANY_FROM_SENDER = re.compile(r"@([a-z0-9\-]+)\.", re.IGNORECASE)

KNOWN_ATS_VENDORS = {
    "greenhouse", "workday", "lever", "bamboohr", "ashbyhq", "icims",
    "smartrecruiters", "taleo", "brassring", "phenompeople", "eightfold",
    "myworkday", "myworkdayjobs", "successfactors"
}


@dataclass
class EmailSignal:
    matched: bool
    company: str | None
    role: str | None
    weight: float


def parse_email(subject: str, sender: str, body: str) -> EmailSignal:
    subject_l = (subject or "").lower()
    body_l = (body or "").lower()
    text = subject_l + " " + body_l

    matched = any(re.search(p, text) for p in CONFIRMATION_SUBJECT_PATTERNS)
    if not matched:
        return EmailSignal(matched=False, company=None, role=None, weight=0)

    role = None
    role_hit = ROLE_HINT.search(subject or "") or ROLE_HINT.search(body or "")
    if role_hit:
        role = role_hit.group(1).strip()

    company = None
    sender_hit = COMPANY_FROM_SENDER.search(sender or "")
    if sender_hit:
        extracted = sender_hit.group(1).lower()
        if extracted not in KNOWN_ATS_VENDORS:
            company = extracted.replace("-", " ").title()

    # Email confirmation is historically the strongest single signal.
    # Full weight only if we could extract both company and role;
    # partial weight (still meaningfully high) if the confirmation
    # pattern matched but extraction was incomplete -- we still don't
    # want to silently drop a likely-real application (false-negative
    # avoidance is the stated priority).
    weight = 55 if (company and role) else 40

    return EmailSignal(matched=True, company=company, role=role, weight=weight)

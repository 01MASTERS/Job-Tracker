"""
SQLite storage layer.

Tables:
  applications   - one row per detected job application (post-dedup)
  signal_log     - append-only raw log of every signal received, for audit
                    ("Storage Confidence Rules" -> keep raw evidence even if
                    we don't act on it, so nothing is silently lost)
"""
import sqlite3
import json
import os
from contextlib import contextmanager
from datetime import datetime, timezone

DB_PATH = os.path.join(os.path.dirname(__file__), "tracker.db")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


@contextmanager
def get_conn():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db():
    with get_conn() as conn:
        conn.execute("""
        CREATE TABLE IF NOT EXISTS applications (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            company TEXT NOT NULL,
            role TEXT NOT NULL,
            url TEXT,
            ats_source TEXT,
            confidence_score REAL NOT NULL,
            confidence_tier TEXT NOT NULL,      -- confirmed | reasonable | low | ignored
            status TEXT NOT NULL DEFAULT 'pending',  -- pending | confirmed | edited | ignored | auto_confirmed
            signals_json TEXT NOT NULL,         -- list of contributing signal dicts
            jd TEXT,
            salary TEXT,
            experience TEXT,
            location TEXT,
            job_type TEXT,
            qualification TEXT,
            first_detected_at TEXT NOT NULL,
            last_updated_at TEXT NOT NULL
        )
        """)
        try:
            conn.execute("ALTER TABLE applications ADD COLUMN qualification TEXT")
        except sqlite3.OperationalError:
            pass
        
        conn.execute("""
        CREATE TABLE IF NOT EXISTS signal_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            source TEXT NOT NULL,               -- email | browser_url | browser_form | ats_dom
            raw_payload TEXT NOT NULL,
            application_id INTEGER,
            created_at TEXT NOT NULL,
            FOREIGN KEY (application_id) REFERENCES applications(id)
        )
        """)


def log_signal(source: str, raw_payload: dict, application_id: int | None):
    with get_conn() as conn:
        conn.execute(
            "INSERT INTO signal_log (source, raw_payload, application_id, created_at) VALUES (?, ?, ?, ?)",
            (source, json.dumps(raw_payload), application_id, _now()),
        )


def find_candidate_duplicate(company: str, role: str, window_days: int = 30):
    """Fuzzy-ish dedup: exact-normalized company match + role token overlap,
    within a recency window. Returns the existing row or None."""
    from rapid_similarity import company_match, role_match  # local helper module

    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM applications WHERE first_detected_at >= datetime('now', ?)",
            (f"-{window_days} days",),
        ).fetchall()
    for row in rows:
        if company_match(row["company"], company) and role_match(row["role"], role):
            return row
    return None


def insert_application(company, role, ats_source, score, tier, status, signals, url=None, jd=None, salary=None, experience=None, location=None, job_type=None, qualification=None):
    now = _now()
    with get_conn() as conn:
        cur = conn.execute(
            """INSERT INTO applications
               (company, role, url, ats_source, confidence_score, confidence_tier, status,
                signals_json, jd, salary, experience, location, job_type, qualification, first_detected_at, last_updated_at)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (company, role, url, ats_source, score, tier, status, json.dumps(signals), jd, salary, experience, location, job_type, qualification, now, now),
        )
        return cur.lastrowid


def merge_into_application(app_id: int, new_signals: list, jd=None, salary=None, experience=None, location=None, job_type=None, qualification=None):
    """Duplicate found: fold new evidence into the existing row instead of
    creating a new entry (per duplicate-detection requirement).

    Recombines the FULL signal set (old + new) through the same
    combine_signals() function used for fresh applications, rather than
    comparing two independently-computed scores -- two genuinely
    independent signals (e.g. an ATS confirmation page AND a confirmation
    email) should legitimately stack to a higher combined confidence than
    either alone.
    """
    from confidence import Signal, combine_signals, score_to_tier, status_for_tier

    with get_conn() as conn:
        row = conn.execute("SELECT signals_json, status, jd, salary, experience, location, job_type, qualification FROM applications WHERE id=?", (app_id,)).fetchone()
        existing_signals = json.loads(row["signals_json"])
        merged_signal_dicts = existing_signals + new_signals

        # Deduplicate identical signals to prevent score inflation
        unique_signals = {}
        for s in merged_signal_dicts:
            sig_key = f"{s['source']}_{json.dumps(s.get('detail', {}), sort_keys=True)}"
            if sig_key not in unique_signals or s['weight'] > unique_signals[sig_key]['weight']:
                unique_signals[sig_key] = s
        
        deduped_signals = list(unique_signals.values())
        merged_score = combine_signals([Signal(s["source"], s["weight"]) for s in deduped_signals])
        merged_tier = score_to_tier(merged_score)

        # Don't downgrade a status the user already actively set
        # (confirmed/edited/ignored) just because a new low-value signal
        # arrived -- only move status forward if it's still in an
        # auto-managed state.
        new_status = row["status"]
        
        has_manual_trigger = any(s.get("detail", {}).get("event_type") == "manual_trigger" for s in new_signals)
        
        if row["status"] in ("pending", "auto_confirmed") or (has_manual_trigger and row["status"] == "ignored"):
            new_status = status_for_tier(merged_tier)
            
        new_jd = jd or row["jd"]
        new_salary = salary or row["salary"]
        new_experience = experience or row["experience"]
        new_location = location or row["location"]
        new_job_type = job_type or row["job_type"]
        new_qualification = qualification or row["qualification"]

        conn.execute(
            """UPDATE applications 
               SET signals_json=?, confidence_score=?, confidence_tier=?, status=?, jd=?, salary=?, experience=?, location=?, job_type=?, qualification=?, last_updated_at=? 
               WHERE id=?""",
            (json.dumps(deduped_signals), merged_score, merged_tier, new_status, new_jd, new_salary, new_experience, new_location, new_job_type, new_qualification, _now(), app_id),
        )
        return merged_score, merged_tier


def get_applications(status: str | None = None):
    with get_conn() as conn:
        if status:
            rows = conn.execute("SELECT * FROM applications WHERE status=? ORDER BY first_detected_at DESC", (status,)).fetchall()
        else:
            rows = conn.execute("SELECT * FROM applications ORDER BY first_detected_at DESC").fetchall()
        return [dict(r) for r in rows]


def get_application(app_id: int):
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM applications WHERE id=?", (app_id,)).fetchone()
        return dict(row) if row else None


def update_application_status(app_id: int, status: str, company: str | None = None, role: str | None = None, jd: str | None = None, salary: str | None = None, experience: str | None = None, location: str | None = None, job_type: str | None = None, qualification: str | None = None):
    with get_conn() as conn:
        if company or role or jd or salary or experience or location or job_type or qualification:
            existing = conn.execute("SELECT company, role, jd, salary, experience, location, job_type, qualification FROM applications WHERE id=?", (app_id,)).fetchone()
            company = company or existing["company"]
            role = role or existing["role"]
            jd = jd if jd is not None else existing["jd"]
            salary = salary if salary is not None else existing["salary"]
            experience = experience if experience is not None else existing["experience"]
            location = location if location is not None else existing["location"]
            job_type = job_type if job_type is not None else existing["job_type"]
            qualification = qualification if qualification is not None else existing.get("qualification")
            conn.execute(
                "UPDATE applications SET status=?, company=?, role=?, jd=?, salary=?, experience=?, location=?, job_type=?, qualification=?, last_updated_at=? WHERE id=?",
                (status, company, role, jd, salary, experience, location, job_type, qualification, _now(), app_id),
            )
        else:
            conn.execute(
                "UPDATE applications SET status=?, last_updated_at=? WHERE id=?",
                (status, _now(), app_id),
            )

def delete_application(app_id: int):
    with get_conn() as conn:
        conn.execute("DELETE FROM signal_log WHERE application_id=?", (app_id,))
        conn.execute("DELETE FROM applications WHERE id=?", (app_id,))

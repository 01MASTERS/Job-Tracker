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


def update_application_status(app_id: int, status: str, company: str | None = None, role: str | None = None, url: str | None = None, jd: str | None = None, salary: str | None = None, experience: str | None = None, location: str | None = None, job_type: str | None = None, qualification: str | None = None):
    with get_conn() as conn:
        if company or role or url or jd or salary or experience or location or job_type or qualification:
            existing = conn.execute("SELECT company, role, url, jd, salary, experience, location, job_type, qualification FROM applications WHERE id=?", (app_id,)).fetchone()
            company = company or existing["company"]
            role = role or existing["role"]
            url = url if url is not None else existing["url"]
            jd = jd if jd is not None else existing["jd"]
            salary = salary if salary is not None else existing["salary"]
            experience = experience if experience is not None else existing["experience"]
            location = location if location is not None else existing["location"]
            job_type = job_type if job_type is not None else existing["job_type"]
            qualification = qualification if qualification is not None else existing.get("qualification")
            conn.execute(
                "UPDATE applications SET status=?, company=?, role=?, url=?, jd=?, salary=?, experience=?, location=?, job_type=?, qualification=?, last_updated_at=? WHERE id=?",
                (status, company, role, url, jd, salary, experience, location, job_type, qualification, _now(), app_id),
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

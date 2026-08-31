import os
import json
import logging
import requests

from dotenv import load_dotenv

load_dotenv()
logger = logging.getLogger("uvicorn.error")

LLM_PROVIDER = os.getenv("LLM_PROVIDER", "none").lower()
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-2.5-flash")
OLLAMA_URL = os.getenv("OLLAMA_URL", "http://localhost:11434/api/generate")
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "gemma3:4b")
OPENAI_COMPATIBLE_URL = os.getenv("OPENAI_COMPATIBLE_URL", "http://localhost:8000/v1/chat/completions")
OPENAI_API_KEY = os.getenv("OPENAI_API_KEY", "")
OPENAI_MODEL = os.getenv("OPENAI_MODEL", "gpt-3.5-turbo")

PROMPT_TEMPLATE = """
You are an expert information extraction system for a Job Application Tracker.
Your task is to extract structured information from the text of a webpage representing a job posting or a recently submitted job application.
Return ONLY a valid JSON object with exactly the following keys:

{{
  "company": string | null,
  "role": string | null,
  "source": string | null,
  "url": string | null,
  "jd": string | null,
  "salary": string | null,
  "experience": string | null,
  "location": string | null,
  "job_type": string | null,
  "qualification": string | null
}}

Extraction Rules:

1. company
- Extract the employer/company name only.

2. role
- Extract the exact job title.

3. source
- Extract the application platform,ATS,Email or Whatsapp number if identifiable.
Examples:
- LinkedIn (Easy Apply)
- Company Careers Page
- Unstop
- Workday
- Greenhouse
- Lever
- Ashby
- SmartRecruiters
- iCIMS
- Jobvite
- SAP SuccessFactors
- Oracle HCM
- BambooHR
- Teamtailor
- Recruitee
- Personio
- Breezy HR
- JazzHR
- Rippling
- Pinpoint
- Comeet
- Fountain
- Avature
- UKG Pro Recruiting
- Dayforce
- Eightfold AI
- Gem
- Paradox
- Zoho Recruit
- Keka
- Google Forms
- Email
- Whatsapp
- Other / Unknown

4. jd
- Summarize the primary responsibilities into 2–5 concise sentences.
- Remove repetitive marketing language.
- Ignore benefits, company introductions, privacy policies, equal opportunity statements, navigation text, cookies, footers, and unrelated UI elements.

5. salary
- Extract the compensation exactly as written.
Examples:
"$120k–150k"
"₹18–24 LPA"
"$40/hour"
If absent, return null.

6. experience
- Extract only the required years of experience.
Examples:
"0-2 years"
"3+ years"
"Freshers"
If no experience requirement exists, return null.

7. location
- Extract the work location exactly.
Examples:
"Remote"
"Hybrid - Bangalore"
"New York, NY"

8. job_type
Extract values such as:
- Full-time
- Internship
- Contract
- Part-time
- Temporary
- Apprenticeship
- Freelance

If multiple apply, return a comma-separated string.

9. qualification
Extract educational or eligibility requirements.
Examples:
"Bachelor's degree"
"B.Tech/M.Tech"
"Computer Science or related field"
"2026 graduates"
"Authorized to work in the US"

10. url
- Extract any URLs, email addresses, or phone numbers if present in the text (especially useful for manual text extraction).
- If multiple apply, return the most relevant application URL or email.
- If absent, return null.

General Rules:

- Only extract information explicitly present.
- Never infer or hallucinate.
- Ignore login prompts, headers, menus, advertisements, cookie banners, navigation links, and unrelated page content.
- If multiple values exist for a field, return the most relevant one or join them with commas when appropriate.
- Preserve original wording whenever possible.
- Use null instead of empty strings.
- Output ONLY the JSON object.
- Do not wrap the JSON in markdown.
- Do not include explanations.

Webpage Text:
{text}
"""

def extract(page_text: str) -> tuple[str | None, str | None, str | None, str | None, str | None, str | None, str | None, str | None, str | None, str | None]:
    if not page_text or LLM_PROVIDER == "none":
        return None, None, None, None, None, None, None, None, None, None
        
    # Truncate text to avoid context window limits and timeouts for local LLMs
    page_text = page_text[:15000]
        
    prompt = PROMPT_TEMPLATE.format(text=page_text)
    
    logger.info(f"--- Sending text to LLM ({LLM_PROVIDER}) ---")
    logger.info(f"Text length: {len(page_text)} chars")
    
    try:
        if LLM_PROVIDER == "gemini":
            from google import genai
            from google.genai import types
            client = genai.Client(api_key=GEMINI_API_KEY)
            response = client.models.generate_content(
                model=GEMINI_MODEL,
                contents=prompt,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                ),
            )
            data = json.loads(response.text)
            logger.info(f"--- LLM Response ---")
            logger.info(json.dumps(data))
            return data.get("company"), data.get("role"), data.get("source"), data.get("jd"), data.get("salary"), data.get("experience"), data.get("location"), data.get("job_type"), data.get("qualification"), data.get("url")
            
        elif LLM_PROVIDER == "ollama":
            res = requests.post(OLLAMA_URL, json={
                "model": OLLAMA_MODEL,
                "prompt": prompt,
                "stream": False,
                "format": "json"
            }, timeout=120)
            res.raise_for_status()
            data = json.loads(res.json()["response"])
            logger.info(f"--- LLM Response ---")
            logger.info(json.dumps(data))
            return data.get("company"), data.get("role"), data.get("source"), data.get("jd"), data.get("salary"), data.get("experience"), data.get("location"), data.get("job_type"), data.get("qualification"), data.get("url")
            
        elif LLM_PROVIDER == "openai":
            headers = {"Content-Type": "application/json"}
            if OPENAI_API_KEY:
                headers["Authorization"] = f"Bearer {OPENAI_API_KEY}"
            res = requests.post(OPENAI_COMPATIBLE_URL, headers=headers, json={
                "model": OPENAI_MODEL,
                "messages": [{"role": "user", "content": prompt}],
                "response_format": {"type": "json_object"}
            }, timeout=120)
            res.raise_for_status()
            data = json.loads(res.json()["choices"][0]["message"]["content"])
            logger.info(f"--- LLM Response ---")
            logger.info(json.dumps(data))
            return data.get("company"), data.get("role"), data.get("source"), data.get("jd"), data.get("salary"), data.get("experience"), data.get("location"), data.get("job_type"), data.get("qualification"), data.get("url")
            
        else:
            logger.warning(f"Unknown LLM provider configured: {LLM_PROVIDER}")
            return None, None, None, None, None, None, None, None, None, None
            
    except Exception as e:
        logger.error(f"LLM extraction failed ({LLM_PROVIDER}): {e}")
        return None, None, None, None, None, None, None, None, None, None

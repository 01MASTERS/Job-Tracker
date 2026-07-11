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

PROMPT_TEMPLATE = """You are an AI assistant for a job application tracker.
Extract the following information from the provided webpage text of a recently submitted job application:
- "company": The company name
- "role": The job role or title
- "source": The job board, ATS, or platform name (e.g., "Workday", "LinkedIn", "Greenhouse", "Company Careers Page")
- "jd": The job description or responsibilities (keep it concise if it's very long)
- "salary": The salary range or compensation if mentioned
- "experience": The required experience or qualifications if mentioned
- "location": The job location (e.g., "Remote", "New York, NY", "London")
- "job_type": The type of job (e.g., "Full-time", "Part-time", "Contract", "Internship")
- "qualification": The qualification or eligibility criteria if explicitly mentioned (e.g., "Bachelor's degree in CS", "US Citizen").
- "page_type": Classify the text as "jd" (looks like a job description page), "form" (looks like an application form with mostly fields like Name, Email, Resume, etc.), or "both" (contains both a full job description and an application form).

Respond ONLY with a valid JSON object containing these keys.
Be extremely accurate and concise. Only extract explicit requirements present in the text, do not guess or hallucinate.
If a value cannot be found, set it to null. Do not include markdown formatting or any other text.

Text to extract from:
{text}
"""

def extract(page_text: str) -> tuple[str | None, str | None, str | None, str | None, str | None, str | None, str | None, str | None, str | None, str | None]:
    if not page_text or LLM_PROVIDER == "none":
        return None, None, None, None, None, None, None, None, None, None
        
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
            return data.get("company"), data.get("role"), data.get("source"), data.get("jd"), data.get("salary"), data.get("experience"), data.get("location"), data.get("job_type"), data.get("qualification"), data.get("page_type")
            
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
            return data.get("company"), data.get("role"), data.get("source"), data.get("jd"), data.get("salary"), data.get("experience"), data.get("location"), data.get("job_type"), data.get("qualification"), data.get("page_type")
            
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
            return data.get("company"), data.get("role"), data.get("source"), data.get("jd"), data.get("salary"), data.get("experience"), data.get("location"), data.get("job_type"), data.get("qualification"), data.get("page_type")
            
        else:
            logger.warning(f"Unknown LLM provider configured: {LLM_PROVIDER}")
            return None, None, None, None, None, None, None, None, None, None
            
    except Exception as e:
        logger.error(f"LLM extraction failed ({LLM_PROVIDER}): {e}")
        return None, None, None, None, None, None, None, None, None, None

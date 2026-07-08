"""
Small dependency-free fuzzy matchers used for duplicate detection.
Not a general NLP library -- just enough to catch:
  "Acme Corp" == "Acme Corporation"
  "Senior Software Engineer" == "Senior Software Engineer II"
"""
import re

_SUFFIXES = {"inc", "inc.", "corp", "corp.", "corporation", "llc", "ltd", "co", "co."}
_ROLE_NOISE = {"the", "a", "an"}


def _normalize_company(name: str) -> str:
    tokens = re.findall(r"[a-z0-9]+", name.lower())
    tokens = [t for t in tokens if t not in _SUFFIXES]
    return " ".join(tokens)


def _normalize_role(name: str) -> set:
    tokens = re.findall(r"[a-z0-9]+", name.lower())
    return {t for t in tokens if t not in _ROLE_NOISE}


def company_match(a: str, b: str) -> bool:
    na, nb = _normalize_company(a), _normalize_company(b)
    if not na or not nb:
        return False
    if na == nb:
        return True
    
    # Token subset matching (e.g. "acme" vs "acme labs") 
    # Prevents substring collision like "apple" in "pineapple"
    ta, tb = set(na.split()), set(nb.split())
    if ta and tb and (ta.issubset(tb) or tb.issubset(ta)):
        return True
    return False


def role_match(a: str, b: str, min_overlap: float = 0.75) -> bool:
    ta, tb = _normalize_role(a), _normalize_role(b)
    if not ta or not tb:
        return False
    overlap = len(ta & tb) / max(len(ta), len(tb))
    return overlap >= min_overlap

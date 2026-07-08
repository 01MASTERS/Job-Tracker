"""
ATS-specific signal parsers.

Each ATS gets:
  - url_patterns: regexes that match a confirmation/"thank you" URL for that ATS
  - dom_hint_patterns: substrings/regexes the content script looks for in page
    text/DOM (sent up as `dom_hints` strings from the extension) that indicate
    a successful submission banner
  - weight: base confidence contribution (0-100) when this ATS's own
    confirmation is matched -- ATS-specific confirmation pages are very
    reliable, so they carry a high weight on their own.
"""
import re
from dataclasses import dataclass


@dataclass
class ATSDefinition:
    name: str
    url_patterns: list
    dom_hint_patterns: list
    weight: float


ATS_DEFINITIONS = [
    ATSDefinition(
        name="Workday",
        url_patterns=[
            r"myworkdayjobs\.com.*(thankYou|confirmation)",
            r"\.wd\d*\.myworkdayjobs\.com.*(thankYou|confirmation)",
        ],
        dom_hint_patterns=[
            r"application (has been|was) submitted",
            r"thank you for applying",
        ],
        weight=45,
    ),
    ATSDefinition(
        name="Greenhouse",
        url_patterns=[
            r"job-boards\.greenhouse\.io.*confirmation",
            r"boards\.greenhouse\.io.*(thank_you|confirmation)",
            r"\.greenhouse\.io",
        ],
        dom_hint_patterns=[
            r"your application was submitted",
            r"we('ve| have) received your application",
            r"thank(s| you) for applying",
        ],
        weight=45,
    ),
    ATSDefinition(
        name="Lever",
        url_patterns=[
            r"jobs\.lever\.co.*(thanks|apply/confirmation)",
        ],
        dom_hint_patterns=[
            r"thanks for applying",
            r"application (received|submitted)",
        ],
        weight=45,
    ),
    ATSDefinition(
        name="LinkedIn Easy Apply",
        url_patterns=[
            r"linkedin\.com/jobs/.*(submitted|applied|confirmation)",
        ],
        dom_hint_patterns=[
            r"your application was sent to",
            r"application submitted",
        ],
        weight=40,  # slightly lower: LinkedIn URL pattern alone is weak, DOM hint does the real work
    ),
    ATSDefinition(
        name="SuccessFactors",
        url_patterns=[
            r"successfactors\.(com|eu|ca).*",
        ],
        dom_hint_patterns=[
            r"your application (has been |was )?(sent|received)",
            r"thank you for applying",
        ],
        weight=45,
    ),
]


# Vendor-agnostic fallback phrases -- mirrors content.js's own generic
# CONFIRMATION_PHRASES list. Used when a confirmation banner is detected on
# a career site that isn't one of the named ATS's above (the common case:
# most companies run a bespoke or less-common ATS -- Oracle Cloud
# Recruiting, Taleo, iCIMS, SuccessFactors, SmartRecruiters, or a fully
# custom in-house portal).
#
# IMPORTANT: not knowing *which* ATS vendor this is is a labeling problem,
# not an evidence-strength problem. An explicit "we've received your
# application" banner is just as strong a piece of submission evidence on
# an unlisted vendor as it is on Greenhouse -- so this weight is set in the
# same range as a named ATS's DOM-confirmed weight, not discounted for
# vendor-uncertainty. (An earlier version of this file used a much lower
# weight here on the mistaken assumption that "unverified vendor" meant
# "weaker evidence" -- that caused real, confirmed applications on
# uncommon ATS platforms to score below the storage floor and never get
# tracked at all.)
GENERIC_CONFIRMATION_PATTERNS = [
    r"application (has been |was )?submitted",
    r"thank(s| you) for applying",
    r"we('ve| have) received your application",
    r"your application (has been |was )?(sent|received)",
]
GENERIC_ATS_WEIGHT = 55


def match_ats(url: str, dom_hints: list[str]) -> tuple[str | None, float]:
    """Return (ats_name, weight) for the matching ATS, else (None, 0).

    Attribution to a *named* vendor (Workday, Greenhouse, Lever, LinkedIn)
    only happens on a URL match -- URL domains are unambiguous. DOM
    confirmation phrasing ("thank you for applying", "application
    submitted") is realistically generic across ATS's; plenty of vendors
    and bespoke career portals use near-identical wording. So DOM text
    alone, without a matching URL, is treated as vendor-*unknown* evidence
    rather than guessed at -- claiming "Workday" for a confirmation banner
    that just happens to share generic phrasing with Workday's would be
    false precision, and was actually causing real mislabeling (a Quest
    Global confirmation page was misattributed to Workday in testing).
    """
    dom_text = " ".join(dom_hints or []).lower()

    # Pass 1: URL match decides which ATS it is (unambiguous). A DOM hint
    # that also matches this same ATS's phrasing adds a confidence bonus --
    # safe here because identity is already established by the URL.
    for ats in ATS_DEFINITIONS:
        if any(re.search(p, url or "", re.IGNORECASE) for p in ats.url_patterns):
            dom_hit = any(re.search(p, dom_text, re.IGNORECASE) for p in ats.dom_hint_patterns)
            bonus = 30 if dom_hit else 0
            return ats.name, min(ats.weight + bonus, 75)

    # Pass 2: no URL matched any known ATS. Check DOM text against every
    # known confirmation phrase (each named ATS's own hints, plus the fully
    # generic list) -- but attribute the result to "Unknown ATS" rather
    # than a specific named vendor, since we have no unambiguous evidence
    # of which platform this actually is. This is exactly the case that
    # previously fell through to (None, 0) and got silently dropped as
    # "ignore" for any site outside the four named ATS's.
    all_confirmation_patterns = GENERIC_CONFIRMATION_PATTERNS + [
        p for ats in ATS_DEFINITIONS for p in ats.dom_hint_patterns
    ]
    if any(re.search(p, dom_text, re.IGNORECASE) for p in all_confirmation_patterns):
        return "Unknown ATS", GENERIC_ATS_WEIGHT

    return None, 0

"""
Confidence scoring engine.

Core tradeoff (per spec): accuracy beats feature-completeness, and a missed
real application (false negative) is worse than a false positive that gets
reviewed and dismissed. So:
  - Tiers are intentionally generous at the bottom (Low, not Ignore) whenever
    there's *any* real signal, rather than discarding ambiguous evidence.
  - Nothing is ever thrown away silently -- every signal is written to
    signal_log even if it doesn't clear the "Ignore" floor.

Tiers:
  confirmed  (score >= 97)  -> auto-store, no user interruption
  reasonable (85-96)        -> store + surface in the confirm/edit/ignore queue
  low        (50-84)        -> store silently (flagged), reviewable later,
                                not pushed into the user's face immediately
  ignore     (< 50)         -> not stored as an application, but the raw
                                signal is still kept in signal_log for audit
"""
from dataclasses import dataclass, field

TIER_CONFIRMED = "confirmed"
TIER_REASONABLE = "reasonable"
TIER_LOW = "low"
TIER_IGNORE = "ignore"


def score_to_tier(score: float) -> str:
    if score >= 97:
        return TIER_CONFIRMED
    if score >= 85:
        return TIER_REASONABLE
    if score >= 25:
        return TIER_LOW
    return TIER_IGNORE


@dataclass
class Signal:
    source: str      # email | browser_url | browser_form | ats_dom
    weight: float
    detail: dict = field(default_factory=dict)


def combine_signals(signals: list[Signal]) -> float:
    """
    Combine independent signals with diminishing returns rather than a flat
    sum, so three weak/overlapping hints don't fake their way to "confirmed",
    but two genuinely independent strong signals (e.g. ATS confirmation page
    + confirmation email) legitimately stack close to 100.

    Treats each weight as a probability-like value in [0,1] (weight/100) and
    combines via 1 - product(1 - w_i), then scales back to 0-100.
    """
    if not signals:
        return 0.0
    remaining = 1.0
    for s in signals:
        w = max(0.0, min(s.weight, 100.0)) / 100.0
        remaining *= (1.0 - w)
    return round((1.0 - remaining) * 100, 1)


def status_for_tier(tier: str) -> str:
    return {
        TIER_CONFIRMED: "auto_confirmed",
        TIER_REASONABLE: "pending",
        TIER_LOW: "pending",  # stored, but UI only surfaces it in a secondary "low confidence" view
        TIER_IGNORE: "ignored",
    }[tier]

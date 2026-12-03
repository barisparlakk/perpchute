"""Every shared fixture must round-trip through the pydantic mirror unchanged (camelCase wire)."""

import json

import pytest

from ripcord_risk import fixtures
from ripcord_risk.schemas import ReplaySummary, RescueEvent, RescuePlan, RiskSnapshot

CASES = [
    ("risk-snapshot.json", RiskSnapshot),
    ("rescue-plan.json", RescuePlan),
    ("replay-summary.json", ReplaySummary),
]


@pytest.mark.parametrize("name,model", CASES)
def test_fixture_roundtrip(name, model):
    raw = json.loads((fixtures.fixtures_dir() / name).read_text())
    obj = model.model_validate(raw)
    assert obj.model_dump(by_alias=True, mode="json") == raw


def test_rescue_events_roundtrip():
    raw = json.loads((fixtures.fixtures_dir() / "rescue-events.json").read_text())
    for e in raw:
        assert RescueEvent.model_validate(e).model_dump(by_alias=True, mode="json") == e


def test_unknown_field_rejected():
    raw = json.loads((fixtures.fixtures_dir() / "risk-snapshot.json").read_text())
    raw["surprise"] = 1
    with pytest.raises(ValueError):
        RiskSnapshot.model_validate(raw)


def test_window_uses_from_key():
    s = fixtures.replay_summary().model_dump(by_alias=True)
    assert set(s["window"]) == {"from", "to"}

"""Synthetic weekly posting counts that exercise calendar and evaluation rules."""

from datetime import date, timedelta

import pytest
from pydantic import ValidationError

from app.demand_forecasting import DemandHistory, WeeklyDemand, evaluate_demand, forecast_demand

START = date(2026, 1, 5)


def synthetic_history(counts):
    return DemandHistory(
        category_id="synthetic-category",
        location_id="synthetic-location",
        forecast_week=START + timedelta(weeks=len(counts)),
        weeks=[
            WeeklyDemand(week_start=START + timedelta(weeks=index), new_postings=count)
            for index, count in enumerate(counts) if count is not None
        ][::-1],
    )


def test_next_week_forecast_uses_only_latest_four_closed_weeks():
    history = synthetic_history([900, 2, 0, 4, 8])
    result = forecast_demand(history)
    assert (result.category_id, result.location_id) == ("synthetic-category", "synthetic-location")
    assert result.week_start == date(2026, 2, 9)
    assert result.status == "forecast"
    assert result.expected_postings == 3.5


def test_known_zero_is_a_forecast():
    result = forecast_demand(synthetic_history([0, 0, 0, 0]))
    assert result.status == "forecast"
    assert result.expected_postings == 0


@pytest.mark.parametrize("counts", [[], [1, 2, 3]])
def test_insufficient_history_abstains(counts):
    result = forecast_demand(synthetic_history(counts))
    assert result.status == "insufficient_history"
    assert result.expected_postings is None


def test_missing_periods_are_reported_without_imputation():
    result = forecast_demand(synthetic_history([5, 0, None, None]))
    assert result.status == "missing_periods"
    assert result.missing_weeks == (date(2026, 1, 19), date(2026, 1, 26))
    assert result.expected_postings is None


def test_walk_forward_uses_only_past_weeks_and_identical_targets():
    report = evaluate_demand(synthetic_history([1, 2, 3, 4, 8, 10]))
    assert report.status == "evaluated"
    assert report.evaluated_weeks == (date(2026, 2, 2), date(2026, 2, 9))
    assert report.trailing_mean_mae == 5.625
    assert report.last_week_mae == 3


def test_walk_forward_skips_missing_targets_and_lookbacks():
    report = evaluate_demand(synthetic_history([1, 2, 3, 4, None, 0, 0, 0, 0, 0]))
    assert report.skipped_missing_target_weeks == 1
    assert report.skipped_missing_lookback_weeks == 4
    assert report.evaluated_weeks == (date(2026, 3, 9),)
    assert report.trailing_mean_mae == report.last_week_mae == 0


def test_no_evaluable_holdout_omits_both_metrics():
    report = evaluate_demand(synthetic_history([1, 2, 3, 4]))
    assert report.status == "insufficient_evaluation_history"
    assert report.evaluated_weeks == ()
    assert report.trailing_mean_mae is None
    assert report.last_week_mae is None


@pytest.mark.parametrize("week_offset", [1, 7, 14])
def test_non_monday_current_or_future_buckets_are_rejected(week_offset):
    with pytest.raises(ValidationError):
        DemandHistory(
            category_id="synthetic-category",
            location_id="synthetic-location",
            forecast_week=START + timedelta(weeks=1),
            weeks=[WeeklyDemand(week_start=START + timedelta(days=week_offset), new_postings=1)],
        )


def test_duplicate_observations_are_rejected():
    history = synthetic_history([1])
    with pytest.raises(ValidationError, match="unique"):
        DemandHistory.model_validate(history.model_dump() | {"weeks": [history.weeks[0]] * 2})


@pytest.mark.parametrize("count", [-1, True, "0"])
def test_count_requires_nonnegative_integer(count):
    with pytest.raises(ValidationError):
        WeeklyDemand(week_start=START, new_postings=count)

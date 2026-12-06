"""Offline forecasts of newly published jobs per category and location."""

from datetime import date, timedelta
from statistics import mean
from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.matching_schemas import NonEmptyString

LOOKBACK_WEEKS = 4
WEEK = timedelta(weeks=1)


class ForecastModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class WeeklyDemand(ForecastModel):
    week_start: Annotated[date, Field(strict=True)]
    new_postings: Annotated[int, Field(strict=True, ge=0, le=2**31 - 1)]


class DemandHistory(ForecastModel):
    category_id: NonEmptyString
    location_id: NonEmptyString
    forecast_week: Annotated[date, Field(strict=True)]
    weeks: Annotated[list[WeeklyDemand], Field(max_length=520)]

    @model_validator(mode="after")
    def validate_calendar(self) -> Self:
        if self.forecast_week.weekday() != 0:
            raise ValueError("Forecast week must start on Monday.")
        seen = set()
        for week in self.weeks:
            if week.week_start.weekday() != 0 or week.week_start >= self.forecast_week:
                raise ValueError("Observations must be completed Monday-start weeks.")
            if week.week_start in seen:
                raise ValueError("Each observation week must be unique.")
            seen.add(week.week_start)
        return self


class DemandForecast(ForecastModel):
    category_id: str
    location_id: str
    week_start: date
    status: Literal["forecast", "insufficient_history", "missing_periods"]
    expected_postings: float | None = None
    missing_weeks: tuple[date, ...] = ()
    trend: Literal["rising", "falling", "stable", "unknown"] = "unknown"
    previous_window_mean: float | None = None
    change_postings_per_week: float | None = None


def _previous_weeks(target: date) -> tuple[date, ...]:
    return tuple(target - offset * WEEK for offset in range(LOOKBACK_WEEKS, 0, -1))


def forecast_demand(history: DemandHistory) -> DemandForecast:
    """Forecast one complete week from the four immediately preceding weeks."""
    result = {
        "category_id": history.category_id,
        "location_id": history.location_id,
        "week_start": history.forecast_week,
    }
    counts = {week.week_start: week.new_postings for week in history.weeks}
    if not counts or (history.forecast_week - min(counts)) < LOOKBACK_WEEKS * WEEK:
        return DemandForecast(**result, status="insufficient_history")
    required = _previous_weeks(history.forecast_week)
    missing = tuple(week for week in required if week not in counts)
    if missing:
        return DemandForecast(**result, status="missing_periods", missing_weeks=missing)
    current_mean = mean(counts[week] for week in required)
    previous_mean = None
    change = None
    trend = "unknown"
    previous_window = ()
    if history.forecast_week - min(counts) >= 2 * LOOKBACK_WEEKS * WEEK:
        previous_window = tuple(week - LOOKBACK_WEEKS * WEEK for week in required)
    if previous_window and all(week in counts for week in previous_window):
        previous_mean = mean(counts[week] for week in previous_window)
        change = current_mean - previous_mean
        trend = "stable"
        if change > 0:
            trend = "rising"
        elif change < 0:
            trend = "falling"
    return DemandForecast(
        **result, status="forecast",
        expected_postings=current_mean,
        trend=trend,
        previous_window_mean=previous_mean,
        change_postings_per_week=change,
    )


class DemandEvaluation(ForecastModel):
    status: Literal["evaluated", "insufficient_evaluation_history"]
    evaluated_weeks: tuple[date, ...]
    skipped_missing_target_weeks: int
    skipped_missing_lookback_weeks: int
    trailing_mean_mae: float | None = None
    last_week_mae: float | None = None


def evaluate_demand(history: DemandHistory) -> DemandEvaluation:
    """Compare one-week-ahead predictions at successive historical origins."""
    counts = {week.week_start: week.new_postings for week in history.weeks}
    evaluated = []
    missing_lookback = 0
    expected_targets = 0
    observed_targets = 0
    mean_errors = []
    naive_errors = []
    if counts and history.forecast_week - min(counts) > LOOKBACK_WEEKS * WEEK:
        first_target = min(counts) + LOOKBACK_WEEKS * WEEK
        expected_targets = (history.forecast_week - first_target) // WEEK
        for target in sorted(week for week in counts if week >= first_target):
            observed_targets += 1
            required = _previous_weeks(target)
            if any(week not in counts for week in required):
                missing_lookback += 1
            else:
                actual = counts[target]
                previous = [counts[week] for week in required]
                evaluated.append(target)
                mean_errors.append(abs(actual - mean(previous)))
                naive_errors.append(abs(actual - previous[-1]))

    return DemandEvaluation(
        status="evaluated" if evaluated else "insufficient_evaluation_history",
        evaluated_weeks=tuple(evaluated),
        skipped_missing_target_weeks=expected_targets - observed_targets,
        skipped_missing_lookback_weeks=missing_lookback,
        trailing_mean_mae=mean(mean_errors) if evaluated else None,
        last_week_mae=mean(naive_errors) if evaluated else None,
    )

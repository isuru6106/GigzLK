-- Support global scans for upcoming schedules without scanning cancelled rows.
CREATE INDEX work_schedule_upcoming_idx
    ON work_schedule (starts_at, id)
    WHERE status = 'SCHEDULED';
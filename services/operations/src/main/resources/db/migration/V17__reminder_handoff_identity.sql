-- Internal preparation only; not a ratified Notification wire contract.
CREATE TABLE schedule_reminder_handoff (
 operation_id uuid PRIMARY KEY,
 schedule_id uuid NOT NULL REFERENCES work_schedule(id),
 schedule_version bigint NOT NULL CHECK(schedule_version>=0),
 lead_seconds integer NOT NULL CHECK(lead_seconds BETWEEN 1 AND 604800),
 recipient_id uuid NOT NULL,
 channel varchar(16) NOT NULL CHECK(channel IN('EMAIL','INBOX')),
 starts_at timestamptz(6) NOT NULL,
 time_zone varchar(100) NOT NULL,
 created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(schedule_id,schedule_version,lead_seconds,recipient_id,channel)
);
CREATE FUNCTION protect_reminder_handoff_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Reminder operation binding is immutable'; END $$;
CREATE TRIGGER reminder_handoff_identity BEFORE UPDATE ON schedule_reminder_handoff
 EXECUTE FUNCTION protect_reminder_handoff_identity();

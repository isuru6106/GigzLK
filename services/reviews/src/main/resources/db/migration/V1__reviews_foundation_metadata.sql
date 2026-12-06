-- Technical metadata only. Not an eligible, authored, moderated or published review.
-- No rating/participant/duplicate/visibility assumptions are encoded in this migration.
CREATE TABLE review_foundation_record (
    id UUID PRIMARY KEY,
    created_at TIMESTAMPTZ(6) NOT NULL,
    version BIGINT NOT NULL DEFAULT 0 CHECK (version >= 0),
    CONSTRAINT review_record_timestamp_range CHECK (
        created_at >= TIMESTAMPTZ '0001-01-01 00:00:00+00'
        AND created_at < TIMESTAMPTZ '10000-01-01 00:00:00+00'
    )
);

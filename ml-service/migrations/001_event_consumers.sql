-- Owner-applied, additive ML-only migration. No peer tables or synthetic IDs reused.
CREATE SCHEMA ml_consumer;
CREATE TABLE ml_consumer.control (
 id boolean PRIMARY KEY CHECK(id), lock_token boolean NOT NULL DEFAULT false, enabled boolean NOT NULL DEFAULT false,
 retained_limit integer CHECK(retained_limit BETWEEN 1 AND 1000000),
 CHECK(NOT enabled OR retained_limit IS NOT NULL)
);
INSERT INTO ml_consumer.control(id) VALUES(true);
CREATE TABLE ml_consumer.sources (
 domain text NOT NULL, kind text NOT NULL, source_id uuid NOT NULL, owner_id uuid NOT NULL,
 revision bigint NOT NULL CHECK(revision>0), deleted boolean NOT NULL DEFAULT false, PRIMARY KEY(domain,kind,source_id)
);
CREATE TABLE ml_consumer.inbox (
 producer text NOT NULL, event_type text NOT NULL, event_id uuid NOT NULL, fingerprint char(64) NOT NULL CHECK(fingerprint~'^[0-9a-f]{64}$'),
 topic text NOT NULL, partition integer NOT NULL CHECK(partition>=0), kafka_offset bigint NOT NULL CHECK(kafka_offset>=0),
 domain text NOT NULL, kind text NOT NULL, source_id uuid NOT NULL, owner_id uuid NOT NULL,
 revision bigint NOT NULL CHECK(revision>0), purposes jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(producer,event_id)
);
CREATE TABLE ml_consumer.work (
 id uuid PRIMARY KEY, producer text NOT NULL, event_id uuid NOT NULL, purpose text NOT NULL,
 state text NOT NULL DEFAULT 'PENDING' CHECK(state IN ('PENDING','CLAIMED','DONE','STALE')),
 claim_id uuid, lease_until timestamptz, attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
 next_attempt timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(producer,event_id,purpose), FOREIGN KEY(producer,event_id) REFERENCES ml_consumer.inbox(producer,event_id),
 CHECK((claim_id IS NULL)=(lease_until IS NULL)),CHECK((state='CLAIMED')=(claim_id IS NOT NULL))
);
CREATE INDEX ml_consumer_pending ON ml_consumer.work(next_attempt,id) WHERE state IN ('PENDING','CLAIMED');
CREATE TABLE ml_consumer.results (
 domain text NOT NULL,kind text NOT NULL,source_id uuid NOT NULL,purpose text NOT NULL,
 owner_id uuid NOT NULL,revision bigint NOT NULL CHECK(revision>0), policy_revision text NOT NULL,
 source_fingerprint char(64) NOT NULL, result jsonb NOT NULL,
 embedding public.vector(384), updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(domain,kind,source_id,purpose),
 CHECK((purpose='embedding')=(embedding IS NOT NULL)),
 CHECK(embedding IS NULL OR abs(public.vector_norm(embedding)-1)<0.00001)
);
CREATE FUNCTION ml_consumer.retain_inbox() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Consumer identity/history is retained'; END; $$;
CREATE TRIGGER ml_consumer_inbox_history BEFORE UPDATE OR DELETE OR TRUNCATE ON ml_consumer.inbox
 EXECUTE FUNCTION ml_consumer.retain_inbox();
REVOKE ALL ON SCHEMA ml_consumer FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA ml_consumer FROM PUBLIC;

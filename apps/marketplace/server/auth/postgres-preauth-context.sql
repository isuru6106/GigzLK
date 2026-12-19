-- Fresh dedicated BFF schema only. Existing UUID schemas need an explicit reviewed
-- migration: never cast/relabel an old UUID as an opaque ID. No startup DDL.
CREATE TABLE bff_preauth_control(id integer PRIMARY KEY CHECK(id=1),enabled boolean NOT NULL DEFAULT false,protocol text NOT NULL DEFAULT 'OPAQUE_PREAUTH_V1' CHECK(protocol='OPAQUE_PREAUTH_V1'),restore_epoch uuid,retained_limit integer CHECK(retained_limit>0),CHECK(NOT enabled OR(restore_epoch IS NOT NULL AND retained_limit IS NOT NULL)));
INSERT INTO bff_preauth_control(id) VALUES(1);
CREATE TABLE bff_preauth_context(
 id varchar(43) PRIMARY KEY CHECK(id ~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'),
 selector_digest char(64) NOT NULL UNIQUE CHECK(selector_digest ~ '^[0-9a-f]{64}$'),
 epoch varchar(43) NOT NULL CHECK(epoch ~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'),
 restore_epoch uuid NOT NULL,origin text NOT NULL,application text NOT NULL CHECK(application='MARKETPLACE'),
 created_at timestamptz(3) NOT NULL,expires_at timestamptz(3) NOT NULL,disabled_at timestamptz(3),confirmed_at timestamptz(3),
 UNIQUE(id,epoch),CHECK(expires_at=created_at+interval '15 minutes'));
CREATE TABLE bff_preauth_csrf(digest char(64) PRIMARY KEY CHECK(digest ~ '^[0-9a-f]{64}$'),context_id varchar(43) NOT NULL,epoch varchar(43) NOT NULL,created_at timestamptz(3) NOT NULL,expires_at timestamptz(3) NOT NULL,FOREIGN KEY(context_id,epoch) REFERENCES bff_preauth_context(id,epoch) ON DELETE RESTRICT,CHECK(expires_at>created_at AND expires_at<=created_at+interval '5 minutes'));
CREATE INDEX bff_preauth_csrf_context ON bff_preauth_csrf(context_id,epoch);
CREATE FUNCTION retain_preauth_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'Preauth history retained'; END IF;
 IF (NEW.id,NEW.selector_digest,NEW.epoch,NEW.restore_epoch,NEW.origin,NEW.application,NEW.created_at,NEW.expires_at) IS DISTINCT FROM (OLD.id,OLD.selector_digest,OLD.epoch,OLD.restore_epoch,OLD.origin,OLD.application,OLD.created_at,OLD.expires_at) THEN RAISE EXCEPTION 'Preauth identity immutable'; END IF;
 IF OLD.disabled_at IS NOT NULL AND NEW.disabled_at IS DISTINCT FROM OLD.disabled_at THEN RAISE EXCEPTION 'Preauth context cannot reactivate'; END IF;
 IF OLD.confirmed_at IS NOT NULL AND NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at THEN RAISE EXCEPTION 'Confirmation immutable'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER retain_preauth_context BEFORE UPDATE OR DELETE ON bff_preauth_context FOR EACH ROW EXECUTE FUNCTION retain_preauth_identity();
CREATE TRIGGER retain_preauth_context_all BEFORE TRUNCATE ON bff_preauth_context FOR EACH STATEMENT EXECUTE FUNCTION retain_preauth_identity();
CREATE FUNCTION retain_preauth_csrf() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Preauth token history immutable'; END $$;
CREATE TRIGGER retain_preauth_csrf BEFORE UPDATE OR DELETE ON bff_preauth_csrf FOR EACH ROW EXECUTE FUNCTION retain_preauth_csrf();
CREATE TRIGGER retain_preauth_csrf_all BEFORE TRUNCATE ON bff_preauth_csrf FOR EACH STATEMENT EXECUTE FUNCTION retain_preauth_csrf();

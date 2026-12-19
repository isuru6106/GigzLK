-- No runtime registration/provisioning. Owner-approved grants only.
CREATE TABLE "AuthPhase3Control"(id text PRIMARY KEY CHECK(id='phase3'),enabled boolean NOT NULL DEFAULT false,"restoreEpoch" uuid,"origin" text,"retainedLimit" integer CHECK("retainedLimit">0),CHECK(NOT enabled OR("restoreEpoch" IS NOT NULL AND origin='https://localhost:18444' AND "retainedLimit" IS NOT NULL)));
INSERT INTO "AuthPhase3Control"(id) VALUES('phase3');
CREATE TABLE "AuthPhase3PayloadGrant"(id uuid PRIMARY KEY,version integer NOT NULL CHECK(version>0),issuer text NOT NULL,subject text NOT NULL,audience text NOT NULL,"keyId" text NOT NULL,"restoreEpoch" uuid NOT NULL,proof jsonb NOT NULL,"expiresAt" timestamptz(3) NOT NULL,"revokedAt" timestamptz(3),UNIQUE(issuer,subject,audience,"keyId",proof));
CREATE TABLE "AuthPhase3ProofReplay"(issuer text NOT NULL,nonce char(32) NOT NULL CHECK(nonce ~ '^[0-9a-f]{32}$'),"grantId" uuid NOT NULL REFERENCES "AuthPhase3PayloadGrant"(id) ON DELETE RESTRICT,"expiresAt" timestamptz(3) NOT NULL,PRIMARY KEY(issuer,nonce));
CREATE FUNCTION retain_phase3_payload_grant() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'Payload grant retained'; END IF;
 IF (NEW.id,NEW.version,NEW.issuer,NEW.subject,NEW.audience,NEW."keyId",NEW."restoreEpoch",NEW.proof,NEW."expiresAt") IS DISTINCT FROM (OLD.id,OLD.version,OLD.issuer,OLD.subject,OLD.audience,OLD."keyId",OLD."restoreEpoch",OLD.proof,OLD."expiresAt") OR OLD."revokedAt" IS NOT NULL THEN RAISE EXCEPTION 'Payload grant immutable'; END IF;
 RETURN NEW;END $$;
CREATE TRIGGER retain_phase3_payload_grant BEFORE UPDATE OR DELETE ON "AuthPhase3PayloadGrant" FOR EACH ROW EXECUTE FUNCTION retain_phase3_payload_grant();
CREATE TRIGGER retain_phase3_payload_grants BEFORE TRUNCATE ON "AuthPhase3PayloadGrant" FOR EACH STATEMENT EXECUTE FUNCTION retain_phase3_payload_grant();
CREATE FUNCTION retain_phase3_replay() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Payload replay identity retained';END $$;
CREATE TRIGGER retain_phase3_replay BEFORE UPDATE OR DELETE ON "AuthPhase3ProofReplay" FOR EACH ROW EXECUTE FUNCTION retain_phase3_replay();
CREATE TRIGGER retain_phase3_replays BEFORE TRUNCATE ON "AuthPhase3ProofReplay" FOR EACH STATEMENT EXECUTE FUNCTION retain_phase3_replay();

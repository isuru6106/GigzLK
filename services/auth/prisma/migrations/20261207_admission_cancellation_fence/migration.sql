-- Retained denial evidence. No live worker registration or deletion enabled.
CREATE UNIQUE INDEX "AuthAdmissionNamespace_id_epoch_key" ON "AuthAdmissionNamespace"("id", "epoch");
CREATE TABLE "AuthAdmissionCancellationFence" (
  "namespaceId" UUID NOT NULL,
  "epoch" UUID NOT NULL,
  "attemptComponent" UUID NOT NULL,
  "callerIssuer" VARCHAR(255) NOT NULL CHECK (length(btrim("callerIssuer")) > 0),
  "audience" "SessionAudience" NOT NULL CHECK ("audience" = 'MARKETPLACE'),
  "contextBinding" VARCHAR(255) NOT NULL CHECK (length(btrim("contextBinding")) > 0),
  "createdAt" TIMESTAMPTZ(3) NOT NULL,
  PRIMARY KEY ("namespaceId", "attemptComponent"),
  FOREIGN KEY ("namespaceId", "epoch") REFERENCES "AuthAdmissionNamespace"("id", "epoch") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE INDEX "AuthAdmissionCancellationFence_callerIssuer_idx" ON "AuthAdmissionCancellationFence"("callerIssuer");

CREATE FUNCTION auth_admission_fence_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Admission cancellation evidence is retained' USING ERRCODE = '23514';
  END IF;
  -- Same first lock as all identified admission writers. Prevent an unchecked
  -- insert racing a cancellation even when neither reservation nor fence exists.
  PERFORM 1 FROM "AuthAdmissionControl" WHERE id='admission' AND enabled=true FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Admission control unavailable' USING ERRCODE = '23514';
  END IF;
  IF TG_TABLE_NAME = 'AuthAdmissionReservation' AND EXISTS (
    SELECT 1 FROM "AuthAdmissionCancellationFence" f
    WHERE f."namespaceId"=NEW."namespaceId" AND f."attemptComponent"=NEW."attemptComponent"
  ) THEN
    RAISE EXCEPTION 'Admission is fenced' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER auth_admission_fence_retained BEFORE INSERT OR UPDATE OR DELETE
  ON "AuthAdmissionCancellationFence" FOR EACH ROW EXECUTE FUNCTION auth_admission_fence_guard();
CREATE TRIGGER auth_admission_fence_no_truncate BEFORE TRUNCATE
  ON "AuthAdmissionCancellationFence" FOR EACH STATEMENT EXECUTE FUNCTION auth_admission_fence_guard();
CREATE TRIGGER auth_admission_reservation_fenced BEFORE INSERT
  ON "AuthAdmissionReservation" FOR EACH ROW EXECUTE FUNCTION auth_admission_fence_guard();

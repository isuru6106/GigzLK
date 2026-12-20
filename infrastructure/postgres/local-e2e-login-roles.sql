\set ON_ERROR_STOP on
-- LOCAL ISOLATED CLUSTER ONLY. No passwords; an operator supplies credentials later.
-- psql -v local_only=YES_ISOLATED_CLUSTER -v kind=... -v schema_name=... -f this-file
BEGIN;
SELECT set_config('gigzlk.packet.local', :'local_only', true),
       set_config('gigzlk.packet.kind', :'kind', true),
       set_config('gigzlk.packet.schema', :'schema_name', true);
CREATE TEMP TABLE local_role_plan(object_name text, privilege text, column_name text) ON COMMIT DROP;
DO $$
DECLARE
 k text:=current_setting('gigzlk.packet.kind');
 s text:=current_setting('gigzlk.packet.schema');
 r text; expected_db text; g text; item record;
BEGIN
 IF current_setting('gigzlk.packet.local')<>'YES_ISOLATED_CLUSTER' THEN RAISE EXCEPTION 'Explicit isolated local acknowledgement required'; END IF;
 IF k NOT IN ('chat_runtime','chat_relay','chat_moderator','auth_runtime','auth_revoker','notification_api','notification_worker','bff_preauth','bff_runtime') THEN RAISE EXCEPTION 'Unknown role kind'; END IF;
 r:='local_e2e_'||k;
 expected_db:=CASE WHEN k LIKE 'chat_%' THEN 'gigzlk_chat' WHEN k LIKE 'auth_%' THEN 'gigzlk_auth_local' WHEN k LIKE 'notification_%' THEN 'gigzlk_notification_test' ELSE 'gigzlk_bff_local' END;
 IF current_database()<>expected_db THEN RAISE EXCEPTION 'Wrong dedicated local database'; END IF;
 IF (k LIKE 'notification_%' AND s !~ '^mailpit_[0-9a-f]{32}$') OR
    (k IN ('bff_preauth','bff_runtime') AND s<>'bff_phase3') OR
    (k NOT LIKE 'notification_%' AND k NOT IN ('bff_preauth','bff_runtime') AND s<>'public') THEN RAISE EXCEPTION 'Wrong isolated schema'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_namespace WHERE nspname=s) THEN RAISE EXCEPTION 'Apply migrations before provisioning'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
   EXECUTE format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD NULL',r);
 END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r AND (NOT rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)) THEN RAISE EXCEPTION 'Unsafe existing role attributes'; END IF;
 g:=CASE WHEN k LIKE 'chat_%' THEN 'gigzlk_'||k ELSE NULL END;
 IF EXISTS(SELECT 1 FROM pg_auth_members m WHERE m.member=(SELECT oid FROM pg_roles WHERE rolname=r) AND (g IS NULL OR m.roleid<>to_regrole(g) OR m.admin_option)) OR
    EXISTS(SELECT 1 FROM pg_auth_members WHERE roleid=(SELECT oid FROM pg_roles WHERE rolname=r)) THEN RAISE EXCEPTION 'Unexpected membership/admin delegation'; END IF;
 IF g IS NOT NULL THEN
   IF to_regrole(g) IS NULL OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname=g AND (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)) OR
      EXISTS(SELECT 1 FROM pg_auth_members WHERE member=to_regrole(g)) THEN RAISE EXCEPTION 'Chat group missing or unsafe'; END IF;
   EXECUTE format('GRANT %I TO %I',g,r);
 END IF;
 EXECUTE format('GRANT CONNECT ON DATABASE %I TO %I',current_database(),r);
 EXECUTE format('GRANT USAGE ON SCHEMA %I TO %I',s,r);
 IF k='bff_runtime' THEN
   EXECUTE format('ALTER ROLE %I IN DATABASE %I SET search_path TO pg_catalog,%I',r,current_database(),s);
 ELSE EXECUTE format('ALTER ROLE %I IN DATABASE %I SET search_path TO %I',r,current_database(),s); END IF;
 IF k='auth_runtime' THEN
   INSERT INTO local_role_plan VALUES ('AuthAdmissionControl','SELECT',NULL),('AuthAdmissionControl','UPDATE','id'),('AuthPhase3Control','SELECT',NULL),('AuthPhase3Control','UPDATE','id'),('AuthPhase3PayloadGrant','SELECT',NULL),('AuthPhase3PayloadGrant','UPDATE','id'),('AuthPhase3ProofReplay','SELECT',NULL),('AuthPhase3ProofReplay','INSERT',NULL);
   -- Native registration/verification, admission issuance, session validation,
   -- v1 reset/rate/queue and once-only worker issuance; no cleanup/provisioning.
   INSERT INTO local_role_plan SELECT x,'SELECT',NULL FROM unnest(ARRAY['Account','EmailVerificationToken','ServiceAssertionReplay','AuthAdmissionNamespace','AuthAdmissionCallerQuota','AuthAdmissionReservation','AuthLoginAttempt','AuthSession','AuthAdmissionCancellationFence','PasswordResetProof','PasswordResetRateControl','PasswordResetRateAttempt','PasswordResetRequestControl','PasswordResetRequest','AuthPhase3ResetIssue']) x;
   -- Prisma supplies schema defaults explicitly during native registration.
   INSERT INTO local_role_plan SELECT 'Account','INSERT',x FROM unnest(ARRAY['id','email','emailNormalized','passwordHash','status','credentialVersion','marketplaceAuthGeneration','createdAt','updatedAt']) x;
   INSERT INTO local_role_plan SELECT 'Account','UPDATE',x FROM unnest(ARRAY['passwordHash','credentialVersion','marketplaceAuthGeneration','status','emailVerifiedAt','updatedAt']) x;
   INSERT INTO local_role_plan SELECT 'AuthAdmissionControl','UPDATE',x FROM unnest(ARRAY['activeHour','closedThroughHour','updatedAt']) x;
   INSERT INTO local_role_plan SELECT 'AuthAdmissionNamespace','INSERT',x FROM unnest(ARRAY['id','epoch','hour','openedAt']) x;
   INSERT INTO local_role_plan VALUES ('AuthAdmissionNamespace','UPDATE','closedAt');
   INSERT INTO local_role_plan SELECT 'AuthAdmissionCallerQuota','INSERT',x FROM unnest(ARRAY['callerIssuer','tokens','refilledAt']) x;
   INSERT INTO local_role_plan SELECT 'AuthAdmissionCallerQuota','UPDATE',x FROM unnest(ARRAY['tokens','refilledAt']) x;
   INSERT INTO local_role_plan SELECT 'AuthAdmissionReservation','INSERT',x FROM unnest(ARRAY['id','namespaceId','attemptComponent','callerIssuer','audience','operation','contextBinding','authorizationHash','state','createdAt','authorizationExpiresAt','issuanceExpiresAt','recoveryExpiresAt','reconciliationPending']) x;
   INSERT INTO local_role_plan SELECT 'AuthAdmissionReservation','UPDATE',x FROM unnest(ARRAY['state','consumedAt']) x;
   INSERT INTO local_role_plan SELECT 'AuthLoginAttempt','INSERT',x FROM unnest(ARRAY['id','reservationId','callerIssuer','audience','contextBinding','state','admittedAt','issuanceExpiresAt','recoveryExpiresAt','verificationClaimHash','verificationClaimedAt']) x;
   INSERT INTO local_role_plan SELECT 'AuthLoginAttempt','UPDATE',x FROM unnest(ARRAY['state','verificationStartedAt']) x;
   INSERT INTO local_role_plan SELECT 'AuthSession','INSERT',x FROM unnest(ARRAY['id','accountId','audience','loginAttemptId','authenticatedAt','createdAt','expiresAt']) x;
   INSERT INTO local_role_plan VALUES ('AuthSession','UPDATE','revokedAt');
   INSERT INTO local_role_plan SELECT 'EmailVerificationToken','INSERT',x FROM unnest(ARRAY['id','accountId','emailNormalized','tokenHash','expiresAt','createdAt']) x;
   INSERT INTO local_role_plan VALUES ('EmailVerificationToken','UPDATE','consumedAt');
   INSERT INTO local_role_plan SELECT 'ServiceAssertionReplay','INSERT',x FROM unnest(ARRAY['issuer','jti','expiresAt','consumedAt']) x;
   INSERT INTO local_role_plan SELECT 'PasswordResetProof','INSERT',x FROM unnest(ARRAY['id','accountId','callerIssuer','emailNormalized','digestVersion','digest','issuedCredentialVersion','issuedMarketplaceGeneration','createdAt','expiresAt']) x;
   INSERT INTO local_role_plan SELECT 'PasswordResetProof','UPDATE',x FROM unnest(ARRAY['consumedAt','supersededAt']) x;
   INSERT INTO local_role_plan VALUES ('PasswordResetRateControl','UPDATE','id'),('PasswordResetRequestControl','UPDATE','id');
   INSERT INTO local_role_plan SELECT 'PasswordResetRateAttempt','INSERT',x FROM unnest(ARRAY['callerIssuer','operationId','keyId','emailDigest','ipDigest','decision','createdAt']) x;
   INSERT INTO local_role_plan SELECT 'PasswordResetRequest','INSERT',x FROM unnest(ARRAY['callerIssuer','operationId','keyId','requestDigest','encryptedEmail','state','createdAt','updatedAt']) x;
   INSERT INTO local_role_plan SELECT 'PasswordResetRequest','UPDATE',x FROM unnest(ARRAY['state','updatedAt']) x;
   INSERT INTO local_role_plan SELECT 'AuthPhase3ResetIssue','INSERT',x FROM unnest(ARRAY['callerIssuer','operationId','accountId','grantId','grantVersion','workerIssuer','restoreEpoch']) x;
 ELSIF k='auth_revoker' THEN
   INSERT INTO local_role_plan VALUES ('AuthAdmissionControl','SELECT',NULL),('AuthAdmissionControl','UPDATE','id'),('AuthPhase3Control','SELECT',NULL),('AuthPhase3Control','UPDATE','id'),('AuthPhase3PayloadGrant','SELECT',NULL),('AuthPhase3PayloadGrant','UPDATE','revokedAt');
 ELSIF k='notification_api' THEN
   -- Only initial safe columns. State/claim/provider/attempt fields use DB defaults.
   INSERT INTO local_role_plan VALUES ('VerificationNotification','SELECT',NULL),('VerificationNotification','UPDATE','cancellationRequested'),('VerificationNotification','UPDATE','updatedAt'),('VerificationPayload','INSERT',NULL),('VerificationPayload','SELECT',NULL),('VerificationPayload','DELETE',NULL);
   INSERT INTO local_role_plan SELECT 'VerificationNotification','INSERT',x FROM unnest(ARRAY['id','callerId','requestId','fingerprint','fingerprintKeyId','templateId','expiresAt','sendBefore','metadataDeleteAfter','nextAttemptAt','createdAt','updatedAt']) x;
 ELSIF k='notification_worker' THEN
   INSERT INTO local_role_plan VALUES ('VerificationNotification','SELECT',NULL),('VerificationNotification','DELETE',NULL),('VerificationPayload','SELECT',NULL),('VerificationPayload','DELETE',NULL);
   INSERT INTO local_role_plan SELECT 'VerificationNotification','UPDATE',x FROM unnest(ARRAY['status','deliveryOutcome','attempts','nextAttemptAt','cancellationRequested','claimId','claimExpiresAt','providerReference','updatedAt']) x;
 ELSIF k='bff_runtime' THEN
   -- Exact #355 localBffPrivileges contract; test compares every effective column.
   INSERT INTO local_role_plan SELECT x,'SELECT',NULL FROM unnest(ARRAY['bff_preauth_control','bff_preauth_context','bff_preauth_csrf','bff_local_control','bff_local_operation','bff_local_receipt','bff_local_csrf']) x;
   INSERT INTO local_role_plan VALUES ('bff_preauth_control','UPDATE','id'),('bff_preauth_context','UPDATE','confirmed_at'),('bff_preauth_csrf','UPDATE','digest'),('bff_local_control','UPDATE','id'),('bff_local_receipt','UPDATE','confirmed_at'),('bff_local_receipt','UPDATE','disabled_at'),('bff_local_csrf','UPDATE','digest');
   INSERT INTO local_role_plan SELECT 'bff_preauth_context','INSERT',x FROM unnest(ARRAY['id','selector_digest','epoch','restore_epoch','origin','application','created_at','expires_at']) x;
   INSERT INTO local_role_plan SELECT 'bff_preauth_csrf','INSERT',x FROM unnest(ARRAY['digest','context_id','epoch','created_at','expires_at']) x;
   INSERT INTO local_role_plan SELECT 'bff_local_operation','INSERT',x FROM unnest(ARRAY['operation_id','context_id','context_epoch','action','parent_operation_id','restore_epoch','binding']) x;
   INSERT INTO local_role_plan SELECT 'bff_local_operation','UPDATE',x FROM unnest(ARRAY['state','admission','commitment','proof_deadline','auth_context_id','auth_epoch','key_id','ciphertext','expires_at']) x;
   INSERT INTO local_role_plan SELECT 'bff_local_receipt','INSERT',x FROM unnest(ARRAY['operation_id','session_digest','recovery_digest','expires_at']) x;
   INSERT INTO local_role_plan SELECT 'bff_local_csrf','INSERT',x FROM unnest(ARRAY['digest','operation_id','context_id','context_epoch','expires_at']) x;
 ELSIF k='bff_preauth' THEN
   INSERT INTO local_role_plan VALUES ('bff_preauth_control','SELECT',NULL),('bff_preauth_control','UPDATE','id'),('bff_preauth_context','SELECT',NULL),('bff_preauth_context','INSERT',NULL),('bff_preauth_context','UPDATE','confirmed_at'),('bff_preauth_csrf','SELECT',NULL),('bff_preauth_csrf','INSERT',NULL),('bff_preauth_csrf','UPDATE','digest');
 ELSE
   INSERT INTO local_role_plan SELECT x,'SELECT',NULL FROM unnest(CASE WHEN k='chat_moderator' THEN ARRAY['chat_conversation','chat_message','chat_message_deletion','chat_redaction_handoff'] ELSE ARRAY['chat_conversation','chat_message','chat_read_receipt','chat_message_deletion','chat_redaction_handoff'] END) x;
   IF k='chat_runtime' THEN
     INSERT INTO local_role_plan SELECT x,'INSERT',NULL FROM unnest(ARRAY['chat_conversation','chat_message','chat_read_receipt']) x;
     INSERT INTO local_role_plan VALUES ('chat_conversation','UPDATE','id'),('chat_read_receipt','UPDATE','sequence');
   ELSIF k='chat_moderator' THEN
     INSERT INTO local_role_plan VALUES ('chat_conversation','UPDATE','id'),('chat_message_deletion','INSERT',NULL),('chat_redaction_handoff','INSERT',NULL);
   ELSE INSERT INTO local_role_plan VALUES ('chat_redaction_handoff','UPDATE','published_at'); END IF;
 END IF;
 -- Chat privileges come only from the existing reviewed NOLOGIN group.
 IF g IS NULL THEN
   FOR item IN SELECT * FROM local_role_plan LOOP
     EXECUTE format('GRANT %s%s ON TABLE %I.%I TO %I',item.privilege,CASE WHEN item.column_name IS NULL THEN '' ELSE format('(%I)',item.column_name) END,s,item.object_name,r);
   END LOOP;
 END IF;
 -- Audit effective privileges, including PUBLIC/inherited access, not just direct ACLs.
 IF EXISTS(SELECT 1 FROM pg_database d WHERE (d.datname<>current_database() AND has_database_privilege(r,d.oid,'CONNECT')) OR has_database_privilege(r,d.oid,'CREATE') OR has_database_privilege(r,d.oid,'TEMP')) THEN RAISE EXCEPTION 'Cross-database/CREATE/TEMP access: isolate cluster ACLs first'; END IF;
 IF EXISTS(SELECT 1 FROM pg_database WHERE pg_has_role(r,datdba,'USAGE')) OR
    EXISTS(SELECT 1 FROM pg_namespace WHERE pg_has_role(r,nspowner,'USAGE')) OR
    EXISTS(SELECT 1 FROM pg_class WHERE pg_has_role(r,relowner,'USAGE')) OR
    EXISTS(SELECT 1 FROM pg_proc WHERE pg_has_role(r,proowner,'USAGE')) OR
    EXISTS(SELECT 1 FROM pg_type WHERE pg_has_role(r,typowner,'USAGE')) THEN RAISE EXCEPTION 'Non-owner identity required'; END IF;
 IF EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname !~ '^pg_' AND n.nspname<>'information_schema' AND (has_schema_privilege(r,n.oid,'CREATE') OR (n.nspname<>s AND has_schema_privilege(r,n.oid,'USAGE')))) THEN RAISE EXCEPTION 'Unexpected schema/DDL access'; END IF;
 FOR item IN SELECT c.oid,c.relname,n.nspname,p.priv FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p(priv) WHERE c.relkind IN ('r','p','v','m','f') AND n.nspname !~ '^pg_' AND n.nspname<>'information_schema' LOOP
   IF has_table_privilege(r,item.oid,item.priv) AND NOT EXISTS(SELECT 1 FROM local_role_plan WHERE s=item.nspname AND object_name=item.relname AND privilege=item.priv AND column_name IS NULL) THEN RAISE EXCEPTION 'Unexpected table privilege %.% %',item.nspname,item.relname,item.priv; END IF;
 END LOOP;
 FOR item IN SELECT c.oid,c.relname,n.nspname,a.attnum,a.attname,p.priv FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES']) p(priv) WHERE c.relkind IN ('r','p','v','m','f') AND n.nspname !~ '^pg_' AND n.nspname<>'information_schema' LOOP
   IF has_column_privilege(r,item.oid,item.attnum,item.priv) AND NOT EXISTS(SELECT 1 FROM local_role_plan WHERE s=item.nspname AND object_name=item.relname AND privilege=item.priv AND (column_name IS NULL OR column_name=item.attname)) THEN RAISE EXCEPTION 'Unexpected column privilege %.%.% %',item.nspname,item.relname,item.attname,item.priv; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE p.prosecdef AND n.nspname !~ '^pg_' AND has_function_privilege(r,p.oid,'EXECUTE')) THEN RAISE EXCEPTION 'Executable SECURITY DEFINER requires independent review'; END IF;
 IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind='S' AND n.nspname !~ '^pg_' AND (
   has_sequence_privilege(r,c.oid,'SELECT') OR has_sequence_privilege(r,c.oid,'UPDATE') OR
   (has_sequence_privilege(r,c.oid,'USAGE') AND NOT(k='chat_runtime' AND n.nspname='public' AND c.relname='chat_message_sequence_seq')))) THEN RAISE EXCEPTION 'Unexpected sequence authority'; END IF;
 -- Future objects are not covered by today's table ACL scan. Reject every
 -- explicit effective default privilege, including ordinary non-delegable grants.
 IF EXISTS(SELECT 1 FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) x
   WHERE CASE WHEN x.grantee=0 THEN true ELSE pg_has_role(r,x.grantee,'USAGE') END)
 THEN RAISE EXCEPTION 'Unapproved effective default privileges'; END IF;
 IF EXISTS(SELECT 1 FROM (
   SELECT datacl acl FROM pg_database UNION ALL SELECT nspacl FROM pg_namespace
   UNION ALL SELECT relacl FROM pg_class UNION ALL SELECT attacl FROM pg_attribute
   UNION ALL SELECT proacl FROM pg_proc UNION ALL SELECT typacl FROM pg_type
   UNION ALL SELECT defaclacl FROM pg_default_acl
 ) a CROSS JOIN LATERAL aclexplode(a.acl) x WHERE x.is_grantable AND
 CASE WHEN x.grantee=0 THEN true ELSE pg_has_role(r,x.grantee,'USAGE') END) THEN RAISE EXCEPTION 'Grant-option delegation is forbidden'; END IF;
 RAISE NOTICE 'Verified local template %, database %, schema %; no credentials or activation supplied',r,current_database(),s;
END $$;
COMMIT;

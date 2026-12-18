-- Preserve existing jobs and uniqueness/retention/claim fences. Only extend the
-- closed template vocabulary; this does not install sender or caller authority.
ALTER TABLE "VerificationNotification"
 DROP CONSTRAINT "VerificationNotification_template_valid",
 ADD CONSTRAINT "VerificationNotification_template_valid"
 CHECK ("templateId" IN ('email-verification-v1','password-reset-v1'));

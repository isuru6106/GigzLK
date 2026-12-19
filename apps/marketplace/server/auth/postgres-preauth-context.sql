-- Apply explicitly to a dedicated BFF schema; never from application startup.
CREATE TABLE bff_preauth_control(id integer PRIMARY KEY CHECK(id=1),enabled boolean NOT NULL DEFAULT false,epoch uuid,retained_limit integer CHECK(retained_limit>0),CHECK(NOT enabled OR(epoch IS NOT NULL AND retained_limit IS NOT NULL)));
INSERT INTO bff_preauth_control(id) VALUES(1);
CREATE TABLE bff_preauth_context(id uuid PRIMARY KEY,selector_digest char(64) NOT NULL UNIQUE,epoch uuid NOT NULL,origin text NOT NULL,audience text NOT NULL CHECK(audience='MARKETPLACE'),created_at timestamptz(3) NOT NULL,expires_at timestamptz(3) NOT NULL,disabled_at timestamptz(3),UNIQUE(id,epoch),CHECK(expires_at=created_at+interval '15 minutes'));
CREATE TABLE bff_preauth_csrf(digest char(64) PRIMARY KEY,context_id uuid NOT NULL,epoch uuid NOT NULL,created_at timestamptz(3) NOT NULL,expires_at timestamptz(3) NOT NULL,FOREIGN KEY(context_id,epoch) REFERENCES bff_preauth_context(id,epoch) ON DELETE RESTRICT,CHECK(expires_at>created_at AND expires_at<=created_at+interval '5 minutes'));
CREATE INDEX bff_preauth_csrf_context ON bff_preauth_csrf(context_id,epoch);

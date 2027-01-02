-- Read-only operator probes; run separately in EACH scoped database.
-- psql --set=runtime_role=<approved-role> --file=audit.sql
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls,
       rolcanlogin, rolinherit FROM pg_roles WHERE rolname = :'runtime_role';
SELECT parent.rolname AS inherited_role, m.admin_option
FROM pg_auth_members m JOIN pg_roles parent ON parent.oid=m.roleid
JOIN pg_roles child ON child.oid=m.member WHERE child.rolname=:'runtime_role';
SELECT n.nspname, c.relname, p.privilege,
       has_table_privilege(:'runtime_role', c.oid, p.privilege) AS table_grant,
       has_any_column_privilege(:'runtime_role', c.oid, p.privilege) AS column_grant
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
CROSS JOIN (VALUES ('SELECT'),('INSERT'),('UPDATE'),('REFERENCES')) p(privilege)
WHERE c.relkind IN ('r','p','v','m') AND n.nspname NOT IN ('pg_catalog','information_schema');
SELECT n.nspname,c.relname,has_table_privilege(:'runtime_role',c.oid,'DELETE,TRUNCATE,TRIGGER') AS mutation,
       pg_get_userbyid(c.relowner)=:'runtime_role' AS runtime_owner
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE c.relkind IN ('r','p','v','m') AND n.nspname NOT IN ('pg_catalog','information_schema');
SELECT nspname, has_schema_privilege(:'runtime_role', oid, 'CREATE') AS can_create
FROM pg_namespace WHERE nspname NOT LIKE 'pg_%' AND nspname <> 'information_schema';
SELECT has_database_privilege(:'runtime_role',current_database(),'CREATE') AS database_create,
       has_database_privilege(:'runtime_role',current_database(),'TEMP') AS temporary_ddl;
SELECT n.nspname,p.proname,p.prosecdef,pg_get_userbyid(p.proowner) AS owner,
       has_function_privilege(:'runtime_role',p.oid,'EXECUTE') AS executable,p.proacl
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname NOT IN ('pg_catalog','information_schema');
SELECT pg_get_userbyid(defaclrole) AS owner,defaclnamespace::regnamespace,
       defaclobjtype,defaclacl FROM pg_default_acl;
COMMIT;

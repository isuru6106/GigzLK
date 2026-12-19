import "server-only";
import type { Pool } from "pg";
export const localBffPrivileges = Object.freeze({
  bff_preauth_control: { insert: [], update: ["id"] },
  bff_preauth_context: {
    insert: [
      "id",
      "selector_digest",
      "epoch",
      "restore_epoch",
      "origin",
      "application",
      "created_at",
      "expires_at",
    ],
    update: ["confirmed_at"],
  },
  bff_preauth_csrf: {
    insert: ["digest", "context_id", "epoch", "created_at", "expires_at"],
    update: ["digest"],
  },
  bff_local_control: { insert: [], update: ["id"] },
  bff_local_operation: {
    insert: [
      "operation_id",
      "context_id",
      "context_epoch",
      "action",
      "parent_operation_id",
      "restore_epoch",
      "binding",
    ],
    update: [
      "state",
      "admission",
      "commitment",
      "proof_deadline",
      "auth_context_id",
      "auth_epoch",
      "key_id",
      "ciphertext",
      "expires_at",
    ],
  },
  bff_local_receipt: {
    insert: ["operation_id", "session_digest", "recovery_digest", "expires_at"],
    update: ["confirmed_at", "disabled_at"],
  },
  bff_local_csrf: {
    insert: [
      "digest",
      "operation_id",
      "context_id",
      "context_epoch",
      "expires_at",
    ],
    update: ["digest"],
  },
} satisfies Record<
  string,
  { insert: readonly string[]; update: readonly string[] }
>);
export async function requireLocalBffRoles(
  pool: Pool,
  role: string,
  schema: string,
) {
  if (
    schema !== "bff_phase3" ||
    !/^[a-z][a-z0-9_]{0,62}$/.test(role) ||
    !Number.isInteger(pool.options.max) ||
    pool.options.max! > 5 ||
    pool.options.max! < 1 ||
    !pool.options.connectionTimeoutMillis ||
    pool.options.connectionTimeoutMillis > 2000 ||
    !pool.options.query_timeout ||
    pool.options.query_timeout > 2000
  )
    throw Error("Restricted local pool configuration required");
  const c = await pool.connect();
  try {
    const user = (
      await c.query(`SELECT current_user AS runtime,session_user AS login,current_database() AS db,current_schemas(false)::text[] AS path,r.rolsuper,r.rolcreaterole,r.rolcreatedb,r.rolreplication,r.rolbypassrls,r.rolcanlogin,
      EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member=r.oid) AS memberships,
      has_database_privilege(current_database(),'CREATE') OR has_database_privilege(current_database(),'TEMP') AS db_write,
      EXISTS(SELECT 1 FROM pg_catalog.pg_database d WHERE d.datname<>current_database() AND d.datallowconn AND has_database_privilege(d.oid,'CONNECT')) AS foreign_db,
      EXISTS(SELECT 1 FROM pg_catalog.pg_default_acl d CROSS JOIN LATERAL pg_catalog.aclexplode(d.defaclacl) a WHERE a.grantee IN(0,r.oid)) AS future_acl
      FROM pg_catalog.pg_roles r WHERE r.rolname=current_user`)
    ).rows[0];
    if (
      !user ||
      user.runtime !== role ||
      user.login !== role ||
      user.db !== "gigzlk_bff_local" ||
      JSON.stringify(user.path) !== JSON.stringify(["pg_catalog", schema]) ||
      !user.rolcanlogin ||
      [
        "rolsuper",
        "rolcreaterole",
        "rolcreatedb",
        "rolreplication",
        "rolbypassrls",
        "memberships",
        "db_write",
        "foreign_db",
        "future_acl",
      ].some((key) => user[key] !== false)
    )
      throw Error("Restricted LOGIN evidence denied");
    const namespaces = (
      await c.query(
        `SELECT n.nspname,n.nspowner=(SELECT oid FROM pg_catalog.pg_roles WHERE rolname=current_user) AS owner,has_schema_privilege(n.oid,'CREATE') AS create,has_schema_privilege(n.oid,'USAGE') AS usage FROM pg_catalog.pg_namespace n WHERE n.nspname !~ '^pg_' AND n.nspname<>'information_schema'`,
      )
    ).rows;
    if (
      !namespaces.some(
        (n) => n.nspname === schema && n.usage && !n.owner && !n.create,
      ) ||
      namespaces.some(
        (n) => n.nspname !== schema && (n.usage || n.create || n.owner),
      )
    )
      throw Error("Schema isolation denied");
    // Inspect the catalogs, not just the custody allowlist: object ownership
    // permits ALTER/DROP even without schema CREATE or a table grant option.
    // has_function_privilege includes effective ACLs (PUBLIC/inherited grants).
    const objects = (
      await c.query(
        `SELECT
          EXISTS(SELECT 1 FROM pg_catalog.pg_proc p
            JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
            WHERE p.proowner=(SELECT oid FROM pg_catalog.pg_roles WHERE rolname=current_user)
              AND n.nspname !~ '^pg_' AND n.nspname<>'information_schema') AS owns_function,
          EXISTS(SELECT 1 FROM pg_catalog.pg_class s
            JOIN pg_catalog.pg_namespace n ON n.oid=s.relnamespace
            WHERE s.relkind='S' AND s.relowner=(SELECT oid FROM pg_catalog.pg_roles WHERE rolname=current_user)
              AND n.nspname !~ '^pg_' AND n.nspname<>'information_schema') AS owns_sequence,
          EXISTS(SELECT 1 FROM pg_catalog.pg_proc p
            JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
            WHERE n.nspname=$1 AND p.prosecdef
              AND pg_catalog.has_function_privilege(p.oid,'EXECUTE')) AS definer_execute`,
        [schema],
      )
    ).rows[0];
    if (
      !objects ||
      objects.owns_function !== false ||
      objects.owns_sequence !== false
    )
      throw Error("Runtime function/sequence ownership forbidden");
    if (objects.definer_execute !== false)
      throw Error("Runtime SECURITY DEFINER execution forbidden");
    for (const [table, plan] of Object.entries(localBffPrivileges)) {
      const ref = `${schema}.${table}`,
        metadata = (
          await c.query(
            `SELECT c.relowner=(SELECT oid FROM pg_catalog.pg_roles WHERE rolname=current_user) AS owner,c.relrowsecurity,has_table_privilege(c.oid,'SELECT') AS readable,has_table_privilege(c.oid,'DELETE') OR has_table_privilege(c.oid,'TRUNCATE') OR has_table_privilege(c.oid,'TRIGGER') OR has_table_privilege(c.oid,'REFERENCES') AS excess FROM pg_catalog.pg_class c WHERE c.oid=$1::regclass`,
            [ref],
          )
        ).rows[0];
      if (
        !metadata ||
        metadata.owner ||
        metadata.relrowsecurity ||
        !metadata.readable ||
        metadata.excess
      )
        throw Error("Custody table privileges denied");
      const columns = (
        await c.query(
          `SELECT a.attname,has_column_privilege($1::regclass,a.attnum,'INSERT') AS ins,has_column_privilege($1::regclass,a.attnum,'UPDATE') AS upd FROM pg_catalog.pg_attribute a WHERE a.attrelid=$1::regclass AND a.attnum>0 AND NOT a.attisdropped`,
          [ref],
        )
      ).rows;
      for (const column of columns)
        if (
          column.ins !==
            (plan.insert as readonly string[]).includes(column.attname) ||
          column.upd !==
            (plan.update as readonly string[]).includes(column.attname)
        )
          throw Error("Unexpected column privileges");
    }
    const extras = (
      await c.query(
        `SELECT 1 FROM information_schema.role_table_grants WHERE grantee=current_user AND is_grantable='YES' UNION ALL SELECT 1 FROM information_schema.role_column_grants WHERE grantee=current_user AND is_grantable='YES' LIMIT 1`,
      )
    ).rowCount;
    if (extras) throw Error("Grant option forbidden");
  } finally {
    c.release();
  }
}

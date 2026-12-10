// Disposable fault process: deliberately exits after real COMMIT and before any
// fence settlement. No credentials/errors are printed and no external URL is read.
import { Client } from 'pg';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
const config = JSON.parse(process.env.JNP_DISPOSABLE_CONFIG ?? 'null');
const t = JSON.parse(process.env.JNP_CRASH_TICKET ?? 'null');
if (!config?.persistence || !t || config.auth.host !== '127.0.0.1' || config.auth.database !== 'jnp_auth_' + config.nonce ||
    JSON.parse(readFileSync(join(config.directory,'experiment.json'),'utf8')).nonce !== config.nonce) throw Error('Not an owned fault fixture');
const client = new Client(config.auth); await client.connect();
await client.query('BEGIN');
await client.query('INSERT INTO jnp_fixture_operations VALUES($1,1)',[t.ticketId]);
await client.query(`INSERT INTO jnp_domain_receipt(ticket_id,operation_key,scope_hash,evidence_id,domain,stage,auth_reference)
  VALUES($1,$2,$3,$4,'AUTH_ADMISSION_CANCEL','AUTH_CANCEL',$5)`,[t.ticketId,t.operationKey,t.scopeHash,'receipt:' + t.ticketId,JSON.stringify(t.scope)]);
if ((await client.query('COMMIT')).command !== 'COMMIT') throw Error('No real acknowledgement');
process.exit(0); // Intentional abrupt process loss. OS closes connection; never treated as rollback.

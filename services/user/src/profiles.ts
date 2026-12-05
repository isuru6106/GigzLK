import 'reflect-metadata';
import {
  BadRequestException, ConflictException, NotFoundException,
  ServiceUnavailableException, UnauthorizedException,
} from '@nestjs/common';
import { Pool } from 'pg';

export type ProfileKind = 'PUBLISHER' | 'WORKER';
export type UserPrincipal = Readonly<{ accountId: string; audience: 'MARKETPLACE' }>;
export interface Profile {
  accountId: string;
  kind: ProfileKind;
  displayName: string;
  biography: string;
  state: 'ACTIVE' | 'WITHDRAWN';
  discoverable: boolean;
  revision: number;
  updatedAt: Date;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const columns = `account_id AS "accountId", kind, display_name AS "displayName",
  biography, state, discoverable, revision, updated_at AS "updatedAt"`;

export function profileKind(value: unknown): ProfileKind {
  if (value !== 'PUBLISHER' && value !== 'WORKER') {
    throw new BadRequestException('Invalid profile kind');
  }
  return value;
}

export function profileAccount(value: unknown): string {
  if (typeof value !== 'string' || !uuid.test(value)) {
    throw new BadRequestException('Invalid account reference');
  }
  return value.toLowerCase();
}

function owner(principal: UserPrincipal): string {
  if (principal?.audience !== 'MARKETPLACE' ||
      typeof principal.accountId !== 'string' || !uuid.test(principal.accountId)) {
    throw new UnauthorizedException('Verified Marketplace identity required');
  }
  return principal.accountId.toLowerCase();
}

function text(value: unknown, maximum: number, empty: boolean): string {
  if (typeof value !== 'string' || !value.isWellFormed() || value.includes('\0') ||
      value.length > maximum || (!empty && !value.trim())) {
    throw new BadRequestException('Invalid profile text');
  }
  return value.trim();
}

export class Profiles {
  constructor(private readonly pool: Pool) {}

  private async query<T extends import('pg').QueryResultRow>(sql: string, values: unknown[]) {
    try {
      return await this.pool.query<T>(sql, values);
    } catch {
      throw new ServiceUnavailableException({
        code: 'USER_UNAVAILABLE', message: 'Profile storage is unavailable',
      });
    }
  }

  async readOwn(principal: UserPrincipal, kind: ProfileKind): Promise<Profile> {
    const account = owner(principal);
    const result = await this.query<Profile>(
      `SELECT ${columns} FROM user_profile WHERE account_id = $1 AND kind = $2`,
      [account, profileKind(kind)],
    );
    if (!result.rows[0]) throw new NotFoundException('Profile not found');
    return result.rows[0];
  }

  async save(principal: UserPrincipal, kind: ProfileKind, input: unknown): Promise<Profile> {
    const account = owner(principal);
    const selectedKind = profileKind(kind);
    const keys = ['expectedRevision', 'displayName', 'biography', 'state', 'discoverable'];
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        Object.keys(input).length !== keys.length || !keys.every(key => Object.hasOwn(input, key))) {
      throw new BadRequestException('Invalid profile update');
    }
    const command = input as Record<string, unknown>;
    const { expectedRevision, state, discoverable } = command;
    const displayName = text(command.displayName, 100, false);
    const biography = text(command.biography, 2000, true);
    if (typeof expectedRevision !== 'number' || !Number.isInteger(expectedRevision) ||
        expectedRevision < 0 || expectedRevision >= 2_147_483_647 ||
        (state !== 'ACTIVE' && state !== 'WITHDRAWN') ||
        typeof discoverable !== 'boolean' || (state === 'WITHDRAWN' && discoverable)) {
      throw new BadRequestException('Invalid profile revision or state');
    }

    const result = expectedRevision === 0
      ? await this.query<Profile>(
        `INSERT INTO user_profile
          (account_id, kind, display_name, biography, state, discoverable, revision)
         VALUES ($1, $2, $3, $4, $5, $6, 1)
         ON CONFLICT (account_id, kind) DO NOTHING RETURNING ${columns}`,
        [account, selectedKind, displayName, biography, state, discoverable],
      )
      : await this.query<Profile>(
        `UPDATE user_profile SET display_name = $3, biography = $4, state = $5,
          discoverable = $6, revision = revision + 1, updated_at = clock_timestamp()
         WHERE account_id = $1 AND kind = $2 AND revision = $7 RETURNING ${columns}`,
        [account, selectedKind, displayName, biography, state, discoverable, expectedRevision],
      );
    if (!result.rows[0]) throw new ConflictException('Profile revision changed');
    return result.rows[0];
  }

  async readDiscoverable(accountId: string, kind: ProfileKind) {
    const result = await this.query<Profile>(
      `SELECT ${columns} FROM user_profile WHERE account_id = $1 AND kind = $2
       AND state = 'ACTIVE' AND discoverable = true`,
      [profileAccount(accountId), profileKind(kind)],
    );
    const profile = result.rows[0];
    if (!profile) throw new NotFoundException('Profile not found');
    return {
      displayName: profile.displayName, biography: profile.biography,
      kind: profile.kind, revision: profile.revision,
    };
  }

  // The host must authorize the service caller before invoking this internal lookup.
  async eligibility(accountId: string, kind: ProfileKind) {
    const result = await this.query<Pick<Profile, 'revision' | 'state'>>(
      'SELECT revision, state FROM user_profile WHERE account_id = $1 AND kind = $2',
      [profileAccount(accountId), profileKind(kind)],
    );
    const profile = result.rows[0];
    return {
      accountId: accountId.toLowerCase(), kind,
      eligible: profile?.state === 'ACTIVE',
      revision: profile?.revision ?? null,
    };
  }
}

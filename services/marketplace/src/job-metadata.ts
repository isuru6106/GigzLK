import { BadRequestException } from '@nestjs/common';
import type { Pool } from 'pg';
import { bindJobCatalogue, unavailable, type JobCatalogueContract } from './job-catalogue-validation';

export const metadataVersion = 'GIGZLK_JOB_FILTERS_V1';
export const metadataFields = ['category', 'location', 'shiftType'] as const;
export type JobMetadataField = typeof metadataFields[number];
export type JobMetadata = Readonly<Record<JobMetadataField, string>>;

// Publisher-declared catalogue IDs only. DTO validation is never publisher authority.
export function validateJobMetadata(catalogue: JobCatalogueContract | undefined, value: unknown): JobMetadata {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== 3 || metadataFields.some(field => !Object.hasOwn(value, field))) {
    throw new BadRequestException({ code: 'INVALID_REQUEST' });
  }
  const validate = bindJobCatalogue(catalogue);
  if (!validate) throw unavailable();
  const input = value as Record<JobMetadataField, unknown>;
  for (const field of metadataFields) validate(field, input[field]);
  return Object.freeze({ category: input.category as string, location: input.location as string, shiftType: input.shiftType as string });
}

// Owner-applied readiness is independent of runtime flags, claims and request data.
// Every requested field must be ready; combined queries never drop an unavailable field.
export async function requireJobMetadataReady(pool: Pool, fields: readonly JobMetadataField[]) {
  if (!fields.length) return;
  try {
    const row = (await pool.query<{ catalogue_version: string; category_ready: boolean; location_ready: boolean; shift_type_ready: boolean }>(
      'SELECT catalogue_version, category_ready, location_ready, shift_type_ready FROM marketplace_job_metadata_control WHERE id=true',
    )).rows[0];
    if (!row || row.catalogue_version !== metadataVersion || fields.some(field =>
      row[field === 'shiftType' ? 'shift_type_ready' : field === 'category' ? 'category_ready' : 'location_ready'] !== true)) throw unavailable();
  } catch { throw unavailable(); }
}

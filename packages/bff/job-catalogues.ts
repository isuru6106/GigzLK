// Member 1-owned catalogue v1. IDs are wire values, labels are presentation only.
// Additions/removals or semantic changes require a new reviewed catalogue version.
export const jobCatalogueVersion = 'GIGZLK_JOB_FILTERS_V1' as const;
export const jobCatalogues = Object.freeze({
  category: Object.freeze(([
    { value: 'EVENTS', label: 'Events' },
    { value: 'HOSPITALITY', label: 'Hospitality' },
    { value: 'RETAIL', label: 'Retail' },
    { value: 'OFFICE_SUPPORT', label: 'Office support' },
    { value: 'DESIGN_CREATIVE', label: 'Design and creative' },
    { value: 'TECHNICAL_SERVICES', label: 'Technical services' },
  ] as const).map(entry => Object.freeze(entry))),
  // Sri Lanka administrative districts, never inferred from free-text addresses.
  location: Object.freeze(([
    ['LK-11','Colombo'],['LK-12','Gampaha'],['LK-13','Kalutara'],
    ['LK-21','Kandy'],['LK-22','Matale'],['LK-23','Nuwara Eliya'],
    ['LK-31','Galle'],['LK-32','Matara'],['LK-33','Hambantota'],
    ['LK-41','Jaffna'],['LK-42','Kilinochchi'],['LK-43','Mannar'],['LK-44','Vavuniya'],['LK-45','Mullaitivu'],
    ['LK-51','Batticaloa'],['LK-52','Ampara'],['LK-53','Trincomalee'],
    ['LK-61','Kurunegala'],['LK-62','Puttalam'],['LK-71','Anuradhapura'],['LK-72','Polonnaruwa'],
    ['LK-81','Badulla'],['LK-82','Monaragala'],['LK-91','Ratnapura'],['LK-92','Kegalle'],
  ] as const).map(([value,label]) => Object.freeze({value,label}))),
  // Publisher-declared scheduling labels; no inferred time/overnight semantics.
  shiftType: Object.freeze(([
    { value: 'DAY', label: 'Day' }, { value: 'EVENING', label: 'Evening' },
    { value: 'NIGHT', label: 'Night' }, { value: 'FLEXIBLE', label: 'Flexible' },
  ] as const).map(entry => Object.freeze(entry))),
});
export type JobCatalogueField = keyof typeof jobCatalogues;
export type JobCategory = typeof jobCatalogues.category[number]['value'];
export type JobLocation = typeof jobCatalogues.location[number]['value'];
export type JobShiftType = typeof jobCatalogues.shiftType[number]['value'];
export function isJobCatalogueValue(field: JobCatalogueField, value: unknown): value is string {
  return typeof value === 'string' && jobCatalogues[field].some(entry => entry.value === value);
}
export function requireJobCatalogueValue(field: JobCatalogueField, value: unknown): void {
  if (!isJobCatalogueValue(field,value)) throw Error('Unknown '+field+' value for '+jobCatalogueVersion);
}

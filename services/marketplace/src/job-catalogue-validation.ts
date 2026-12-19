import {
  BadRequestException,
  ServiceUnavailableException,
} from "@nestjs/common";
// Structural port for the exact pure exports in packages/bff/job-catalogues.ts.
// Composition supplies that module; no vocabulary copy, env loader or accepting
// metadata population is installed in the normal runtime.
export type JobCatalogueContract = Readonly<{
  jobCatalogueVersion: "GIGZLK_JOB_FILTERS_V1";
  isJobCatalogueValue(
    field: "category" | "location" | "shiftType",
    value: unknown,
  ): value is string;
}>;
export function bindJobCatalogue(contract?: JobCatalogueContract) {
  if (
    !contract ||
    contract.jobCatalogueVersion !== "GIGZLK_JOB_FILTERS_V1" ||
    typeof contract.isJobCatalogueValue !== "function"
  )
    return undefined;
  const validate = contract.isJobCatalogueValue.bind(contract);
  return (field: "category" | "location" | "shiftType", value: unknown) => {
    let valid: unknown;
    try {
      valid = validate(field, value);
    } catch {
      throw unavailable();
    }
    // A Promise is not a synchronous catalogue decision.
    if (valid !== true && valid !== false) {
      if (valid && typeof (valid as { then?: unknown }).then === "function")
        void Promise.resolve(valid).catch(() => {});
      throw unavailable();
    }
    if (!valid)
      throw new BadRequestException({
        code: "INVALID_REQUEST",
        message: "Unknown job catalogue value",
      });
  };
}
export function unavailable() {
  return new ServiceUnavailableException({
    code: "JOB_FILTER_NOT_AVAILABLE",
    message: "Requested metadata filter is pending",
  });
}

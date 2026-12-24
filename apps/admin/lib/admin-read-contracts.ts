// Existing generic BFF read shapes, NOT proof of Admin activation or authority.
export const adminReadContracts = Object.freeze({
  "contracts.assignment": Object.freeze({
    label: "Assignment",
    path: "/api/v1/contracts/assignments/:id",
    fields: "Accepted contract revision and assignment revision only.",
  }),
  "disputes.read": Object.freeze({
    label: "Dispute summary",
    path: "/api/v1/disputes/:id",
    fields:
      "Case reference, state and decimal revision summary; no private notes or execution evidence.",
  }),
  "disputes.history": Object.freeze({
    label: "Dispute history",
    path: "/api/v1/disputes/:id/history",
    fields:
      "Version, action and timestamp entries only; no evidence attachments.",
  }),
});
export type AdminReadOperation = keyof typeof adminReadContracts;

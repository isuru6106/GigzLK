"use client";
import { useState } from "react";
import { useAdminSession } from "./admin-session";
import { adminPanelsLocked } from "../lib/admin-session";
import {
  adminReadContracts,
  type AdminReadOperation,
} from "../lib/admin-read-contracts";
export function ServiceLookup() {
  const { state } = useAdminSession(),
    [operation, setOperation] = useState<AdminReadOperation>(
      "contracts.assignment",
    );
  const contract = adminReadContracts[operation],
    locked = adminPanelsLocked(state);
  return (
    <section className="card stack" aria-label="Admin read contracts">
      <h2>Authorised service lookup</h2>
      <p>
        Existing read contracts require separate current Admin audience, MFA,
        resource permission and final disclosure. No accepting Admin host is
        attached.
      </p>
      <label className="field">
        Record type
        <select
          value={operation}
          onChange={(e) => {
            if (Object.hasOwn(adminReadContracts, e.target.value))
              setOperation(e.target.value as AdminReadOperation);
          }}
        >
          {Object.entries(adminReadContracts).map(([key, value]) => (
            <option key={key} value={key}>
              {value.label}
            </option>
          ))}
        </select>
      </label>
      <p>
        <code>GET {contract.path}</code>
      </p>
      <p>{contract.fields}</p>
      <form className="stack" onSubmit={(e) => e.preventDefault()}>
        <label className="field">
          {operation === "contracts.assignment" ? "Assignment ID" : "Case ID"}
          <input disabled={locked} autoComplete="off" />
        </label>
        <button className="button" disabled={locked}>
          {operation === "contracts.assignment"
            ? "Look up assignment"
            : "Look up dispute"}
        </button>
      </form>
      <p role="status">
        Admin role/MFA unverified: lookup locked. No authorised records loaded.
        This is not an empty-result confirmation.
      </p>
      <p>
        Case decisions, Payment execution and Notification delivery remain
        separate.
      </p>
    </section>
  );
}

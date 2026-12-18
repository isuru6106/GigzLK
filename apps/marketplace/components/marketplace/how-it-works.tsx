"use client";
import { useState, useRef, type KeyboardEvent } from "react";
const content = {
  WORKER: [
    [
      "Build your profile",
      "Make your skills and experience easier to understand.",
    ],
    [
      "Find work and apply",
      "Read the details and choose opportunities that suit you.",
    ],
    ["Complete assignments", "Follow confirmed work and payment outcomes."],
  ],
  PUBLISHER: [
    ["Describe the work", "Set out the task, expectations and schedule."],
    ["Review and confirm", "Consider applicants and agree on assignments."],
    ["Track completion", "Review work and keep payment stages distinct."],
  ],
} as const;
export function HowItWorks() {
  const [role, setRole] = useState<"WORKER" | "PUBLISHER">("WORKER");
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  function keys(e: KeyboardEvent, index: number) {
    if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const next = e.key === "Home" ? 0 : e.key === "End" ? 1 : 1 - index;
    setRole(next === 0 ? "WORKER" : "PUBLISHER");
    refs.current[next]?.focus();
  }
  return (
    <>
      <div role="tablist" aria-label="How it works" className="role-tabs">
        {(["WORKER", "PUBLISHER"] as const).map((r, i) => (
          <button
            ref={(n) => {
              refs.current[i] = n;
            }}
            key={r}
            id={"tab-" + r}
            role="tab"
            aria-selected={role === r}
            aria-controls={"panel-" + r}
            tabIndex={role === r ? 0 : -1}
            onClick={() => setRole(r)}
            onKeyDown={(e) => keys(e, i)}
          >
            {r === "WORKER" ? "For workers" : "For publishers"}
          </button>
        ))}
      </div>
      {(["WORKER", "PUBLISHER"] as const).map((r) => (
        <div
          key={r}
          id={"panel-" + r}
          role="tabpanel"
          aria-labelledby={"tab-" + r}
          hidden={r !== role}
          tabIndex={0}
        >
          <ol className="how-grid">
            {content[r].map(([name, copy], i) => (
              <li key={name}>
                <span>0{i + 1}</span>
                <h3>{name}</h3>
                <p>{copy}</p>
              </li>
            ))}
          </ol>
        </div>
      ))}
      <p className="fineprint">
        The intended journey. Live account actions are currently unavailable.
      </p>
    </>
  );
}

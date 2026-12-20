import type { LocalRestoreSource } from "./local-host-contract.ts";
export function signedControlFixture(options?: {
  epoch?: string;
  root?: string;
}): {
  control: LocalRestoreSource;
  epoch: string;
  audience: string;
  publish(overrides?: Record<string, unknown>): void;
  remove(): void;
  dispose(): void;
};

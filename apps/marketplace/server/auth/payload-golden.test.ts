import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  canonicalPayloadBytes,
  canonicalProofBytes,
  createPayloadProof,
  type PayloadProofV1,
} from "./payload-proof.ts";
const data = JSON.parse(
  await readFile(
    new URL(
      "../../../../services/auth/test-fixtures/payload-proof-v1-golden.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as {
  testKeyHex: string;
  vectors: Array<{
    action: PayloadProofV1["action"];
    input: Record<string, string>;
    payloadHex: string;
    proofHex: string;
    proof: PayloadProofV1;
  }>;
};
for (const v of data.vectors)
  test(
    "BFF generator uses shared Auth golden vector: " +
      v.action +
      "/" +
      v.proof.stage,
    () => {
      assert.equal(
        canonicalPayloadBytes(v.action, v.input).toString("hex"),
        v.payloadHex,
      );
      assert.equal(canonicalProofBytes(v.proof).toString("hex"), v.proofHex);
      const { payloadCommitment, ...base } = v.proof;
      assert.deepEqual(
        createPayloadProof(
          base,
          payloadCommitment.keyId,
          Buffer.from(data.testKeyHex, "hex"),
          v.input,
        ),
        v.proof,
      );
    },
  );

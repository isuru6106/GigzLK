// Execute #354's real signed-control parser without loading unrelated Nest/Prisma
// modules. Only its Nest error factory is substituted; no verifier is duplicated.
import ts from "typescript";
import vm from "node:vm";
import { createRequire } from "node:module";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join, resolve, relative, isAbsolute } from "node:path";
import { tmpdir } from "node:os";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
export function signedControlFixture(options = {}) {
  const require = createRequire(import.meta.url),
    compiled = { exports: {} };
  const source = readFileSync(
    new URL(
      "../../../../services/auth/src/phase3/local-control.ts",
      import.meta.url,
    ),
    "utf8",
  );
  const code = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  vm.runInNewContext(code, {
    module: compiled,
    exports: compiled.exports,
    require(name) {
      return name === "../sessions/auth-admission-lock"
        ? { admissionUnavailable: () => Error("AUTH_UNAVAILABLE") }
        : require(name);
    },
    Buffer,
    process,
    Date,
    Set,
    Error,
    Object,
    JSON,
    Number,
    Array,
  });
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
    }),
    epoch = options.epoch ?? randomUUID(),
    directory = mkdtempSync(
      join(options.root ?? tmpdir(), "gigzlk-bff-control-"),
    ),
    path = join(directory, "control.json"),
    audience = "gigzlk-local-bff-control";
  const control = new compiled.exports.LocalRestoreControl({
    path,
    publicKey,
    issuer: "test-only-restore-owner",
    audience,
    epoch,
    revision: 1,
  });
  function publish(overrides = {}) {
    const now = Date.now(),
      payload = Buffer.from(
        JSON.stringify({
          version: "GIGZLK_LOCAL_AUTH_CONTROL_V1",
          issuer: "test-only-restore-owner",
          audience,
          epoch,
          revision: 1,
          enabled: true,
          issuedAt: now - 10,
          expiresAt: now + 29000,
          grants: [],
          ...overrides,
        }),
      );
    writeFileSync(
      path,
      JSON.stringify({
        payload: payload.toString("base64url"),
        signature: sign("RSA-SHA256", payload, privateKey).toString(
          "base64url",
        ),
      }),
    );
  }
  publish();
  return {
    control,
    epoch,
    audience,
    publish,
    remove() {
      rmSync(path, { force: true });
    },
    dispose() {
      const rel = relative(resolve(tmpdir()), resolve(directory));
      if (
        !rel ||
        isAbsolute(rel) ||
        rel.startsWith("..") ||
        !rel.startsWith("gigzlk-bff-control-")
      )
        throw Error("Fixture cleanup scope denied");
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

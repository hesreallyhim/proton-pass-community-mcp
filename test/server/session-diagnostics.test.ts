import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import {
  checkSessionHandler,
  checkCliVersionHandler,
  createRunPassCli,
  createServer,
  PassCliAuthError,
  viewUserInfoHandler,
} from "../../src/server.js";
import { makeRunner, restoreProcessEnvAndMocks } from "./test-support.js";

afterEach(restoreProcessEnvAndMocks);

const session = {
  id: "synthetic-user",
  release_track: "beta",
  session_has_lock: false,
  email: "synthetic@example.com",
  username: "synthetic",
  unexpected_secret: "must-not-escape",
};
const profile = {
  email: "synthetic@example.com",
  plan: "Free",
  subscription_end: null,
  vault_limit: 2,
  alias_limit: 10,
  totp_limit: null,
  storage_used: 0,
  storage_quota: 1000,
  session_lock_after_seconds: null,
};

function expectMirrored(result: { content: Array<{ text: string }>; structuredContent: unknown }) {
  expect(result.content).toEqual([
    { type: "text", text: JSON.stringify(result.structuredContent, null, 2) },
  ]);
}

describe("session diagnostics", () => {
  it.each([
    session,
    { ...session, session_has_lock: true },
    {
      id: "N/A",
      release_track: "stable",
      session_has_lock: false,
      personal_access_token_name: "PAT",
    },
    {
      id: "N/A",
      release_track: "stable",
      session_has_lock: false,
      personal_access_token_name: "[Agent] fixture",
    },
  ])("returns only session status for valid info %j", async (info) => {
    const runner = makeRunner({ stdout: JSON.stringify(info), stderr: "must-not-escape" });
    const result = await checkSessionHandler(runner);
    expect(result.structuredContent).toEqual({ status: "authenticated" });
    expect(result.isError).toBeUndefined();
    expectMirrored(result);
    expect(runner).toHaveBeenCalledExactlyOnceWith(["info", "--output", "json"]);
  });

  it.each(["", "must-not-escape", "null", "[]", "{}", '{"session_has_lock":"true"}'])(
    "rejects invalid info without exposing it: %s",
    async (stdout) => {
      const result = await checkSessionHandler(makeRunner({ stdout, stderr: "" }));
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toEqual({
        status: "error",
        error: {
          code: "INVALID_RESPONSE",
          message: "The Proton Pass CLI returned an invalid response.",
        },
      });
      expect(JSON.stringify(result)).not.toContain("must-not-escape");
      expectMirrored(result);
    },
  );

  it.each([
    ["AUTH_REQUIRED", "unauthenticated"],
    ["AUTH_EXPIRED", "unauthenticated"],
    ["AUTH_LOCKED", "locked"],
  ] as const)("normalizes %s", async (code, status) => {
    const runner = makeRunner(async () => {
      throw new PassCliAuthError(code, "must-not-escape");
    });
    const result = await checkSessionHandler(runner);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ status, error: { code } });
    expect(result.structuredContent.error?.user_action).toContain(
      code === "AUTH_LOCKED" ? '"pass-cli session unlock"' : '"pass-cli login"',
    );
    expect(JSON.stringify(result)).not.toContain("must-not-escape");
    expectMirrored(result);
  });

  it.each(["Forbidden", "connection refused", "ENOENT"])(
    "does not prescribe login for %s",
    async (message) => {
      const runner = makeRunner(async () => {
        throw new Error(message + " must-not-escape");
      });
      for (const result of [await checkSessionHandler(runner), await viewUserInfoHandler(runner)]) {
        expect(result.isError).toBe(true);
        expect(result.structuredContent.error?.code).toBe("CLI_ERROR");
        expect(result.structuredContent.error?.user_action).toBeUndefined();
        expect(JSON.stringify(result)).not.toContain("must-not-escape");
        expectMirrored(result);
      }
    },
  );

  it.each([
    ["No active session", "AUTH_REQUIRED", "unauthenticated"],
    ["Session is locked. Please unlock your session and try again.", "AUTH_LOCKED", "locked"],
    ["session expired", "AUTH_EXPIRED", "unauthenticated"],
  ])("normalizes actual CLI failures through the runner: %s", async (stderr, code, status) => {
    const runner = createRunPassCli(async () => {
      throw Object.assign(new Error("CLI failure"), { stderr });
    });
    const result = await checkSessionHandler(runner);
    expect(result.structuredContent).toMatchObject({ status, error: { code } });
    expectMirrored(result);
  });

  it("returns an allowlisted JSON profile", async () => {
    const runner = makeRunner({
      stdout: JSON.stringify({ ...profile, password: "must-not-escape" }),
      stderr: "must-not-escape",
    });
    const result = await viewUserInfoHandler(runner);
    expect(result.structuredContent).toEqual({ profile });
    expect(result.isError).toBeUndefined();
    expectMirrored(result);
    expect(runner).toHaveBeenCalledExactlyOnceWith(["user", "info", "--output", "json"]);
  });

  it.each([
    "must-not-escape",
    "null",
    "[]",
    "{}",
    JSON.stringify({ ...profile, storage_used: -1 }),
    JSON.stringify({ ...profile, vault_limit: 0.5 }),
    JSON.stringify({ ...profile, storage_quota: Number.MAX_SAFE_INTEGER + 1 }),
    JSON.stringify({ ...profile, plan: null }),
  ])("rejects invalid profiles without raw fallback: %s", async (stdout) => {
    const result = await viewUserInfoHandler(makeRunner({ stdout, stderr: "" }));
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      profile: null,
      error: { code: "INVALID_RESPONSE" },
    });
    expect(JSON.stringify(result)).not.toContain("must-not-escape");
    expectMirrored(result);
  });

  it("returns normalized profile auth errors", async () => {
    const result = await viewUserInfoHandler(
      makeRunner(async () => {
        throw new PassCliAuthError("AUTH_REQUIRED");
      }),
    );
    expect(result.structuredContent).toMatchObject({
      profile: null,
      error: { code: "AUTH_REQUIRED" },
    });
    expect(result.isError).toBe(true);
    expectMirrored(result);
  });

  it.each([
    ["2.8.2", false, "equal"],
    ["2.9.0", false, "compatible"],
    ["3.0.0", false, "possibly_incompatible"],
    ["3.0.0", true, "compatible"],
  ])("checks version %s with drift %s", async (version, allowVersionDrift, assessment) => {
    const runner = makeRunner({
      stdout: `Proton Pass CLI ${version} (281af0b)`,
      stderr: "",
    });
    const result = await checkCliVersionHandler(runner, { allowVersionDrift });
    expect(result.structuredContent).toEqual({
      detected_version: version,
      baseline_version: "2.8.2",
      assessment,
      allow_version_drift: allowVersionDrift,
    });
    expect(result.isError).toBeUndefined();
    expectMirrored(result);
    expect(runner).toHaveBeenCalledExactlyOnceWith(["--version"]);
  });

  it.each([false, true])(
    "reports version failures even with drift %s",
    async (allowVersionDrift) => {
      for (const [runner, code] of [
        [makeRunner({ stdout: "must-not-escape", stderr: "" }), "INVALID_RESPONSE"],
        [
          makeRunner(async () => {
            throw new Error("must-not-escape");
          }),
          "CLI_ERROR",
        ],
        [
          makeRunner(async () => {
            throw new PassCliAuthError("AUTH_REQUIRED", "must-not-escape");
          }),
          "CLI_ERROR",
        ],
      ] as const) {
        const result = await checkCliVersionHandler(runner, { allowVersionDrift });
        expect(result.isError).toBe(true);
        expect(result.structuredContent).toMatchObject({
          detected_version: null,
          assessment: null,
          error: { code },
        });
        expect(result.structuredContent.error?.user_action).toBeUndefined();
        expect(JSON.stringify(result)).not.toContain("must-not-escape");
        expectMirrored(result);
      }
    },
  );

  it("publishes strict empty inputs, output schemas, and removes old tools over MCP", async () => {
    const runner = makeRunner(async (args) => ({
      stdout:
        args[0] === "--version"
          ? "Proton Pass CLI 2.8.2 (unknown)"
          : JSON.stringify(args[0] === "info" ? session : profile),
      stderr: "",
    }));
    const server = createServer({ runPassCli: runner });
    const client = new Client({ name: "diagnostic-contract-test", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const listed = await client.listTools();
      for (const name of ["check_session", "view_user_info", "check_cli_version"]) {
        const tool = listed.tools.find((entry) => entry.name === name);
        expect(tool?.inputSchema.properties).toEqual({});
        expect(tool?.inputSchema.additionalProperties).toBe(false);
        expect(tool?.outputSchema?.type).toBe("object");
        expect(tool?.outputSchema?.properties).toHaveProperty("error");
        const result = await client.callTool({ name, arguments: {} });
        expect(result.isError).not.toBe(true);
        expect(JSON.parse((result.content as Array<{ text: string }>)[0].text)).toEqual(
          result.structuredContent,
        );
        runner.mockClear();
        const invalid = await client.callTool({ name, arguments: { output: "human" } });
        expect(invalid.isError).toBe(true);
        expect(runner).not.toHaveBeenCalled();
      }
      for (const name of ["check_status", "view_session_info", "check_login"]) {
        expect(listed.tools.some((entry) => entry.name === name)).toBe(false);
        expect((await client.callTool({ name, arguments: {} })).isError).toBe(true);
      }
      runner.mockRejectedValue(new PassCliAuthError("AUTH_REQUIRED", "must-not-escape"));
      const failure = await client.callTool({ name: "check_session", arguments: {} });
      expect(failure.isError).toBe(true);
      expect(failure.structuredContent).toMatchObject({
        status: "unauthenticated",
        error: { code: "AUTH_REQUIRED" },
      });
      expect(JSON.stringify(failure)).not.toContain("must-not-escape");
    } finally {
      await client.close();
      await server.close();
    }
  });
});

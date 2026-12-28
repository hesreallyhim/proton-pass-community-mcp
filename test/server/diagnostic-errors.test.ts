import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import {
  checkSessionHandler,
  checkCliVersionHandler,
  createRunPassCli,
  createServer,
  viewUserInfoHandler,
} from "../../src/server.js";
import { restoreProcessEnvAndMocks } from "./test-support.js";

afterEach(restoreProcessEnvAndMocks);

const SECRET = "must-not-escape";
const failures = [
  [{ stderr: `Error finding vault [SessionLocked]: vault not found ${SECRET}` }, "CLI_ERROR"],
  [{ stderr: `Error finding vault [No active session]: vault not found ${SECRET}` }, "CLI_ERROR"],
  [{ stderr: `Error opening cache file: /tmp/session is locked/${SECRET}` }, "CLI_ERROR"],
  [{ stderr: `Error reading template file: /tmp/token has expired/${SECRET}` }, "CLI_ERROR"],
  [{ stderr: `Error reading template file: /tmp/not logged in/${SECRET}` }, "CLI_ERROR"],
  [
    {
      stderr: `Error: Error getting base dir\nCaused by:\nSession directory is accessible by group or others: /tmp/error accessing key provider/${SECRET}/.session`,
    },
    "SESSION_STORAGE_ERROR",
  ],
  [
    { stderr: `Error reading session file: /tmp/error getting local key/${SECRET}` },
    "SESSION_STORAGE_ERROR",
  ],
  [
    { stderr: `Error loading local session: /tmp/error accessing key provider/${SECRET}` },
    "SESSION_STORAGE_ERROR",
  ],
  [{ stderr: `Unrecognized failure at /tmp/error getting base dir/${SECRET}` }, "CLI_ERROR"],
  [{ stderr: `Unrecognized failure at /tmp/error accessing key provider/${SECRET}` }, "CLI_ERROR"],
  [{ stderr: `Unrecognized failure at /tmp/invalid status code: 403/${SECRET}` }, "CLI_ERROR"],
  [{ stderr: `Failed to initialize macOS keychain store: ${SECRET}` }, "KEY_PROVIDER_ERROR"],
  [
    { stderr: `Linux keyring: D-Bus secret service is unavailable or locked. ${SECRET}` },
    "KEY_PROVIDER_ERROR",
  ],
  [{ code: "ENOENT" }, "CLI_NOT_FOUND"],
  [{ code: "EACCES" }, "CLI_NOT_EXECUTABLE"],
  [{ code: "EPERM" }, "CLI_NOT_EXECUTABLE"],
  [{ code: "ENOEXEC" }, "CLI_NOT_EXECUTABLE"],
  [{ code: "ECONNREFUSED" }, "NETWORK_ERROR"],
  [{ code: "ECONNRESET" }, "NETWORK_ERROR"],
  [{ code: "ENOTFOUND" }, "NETWORK_ERROR"],
  [{ code: "ETIMEDOUT" }, "NETWORK_ERROR"],
  [
    {
      stderr: `Error: Error getting base dir\nCaused by:\nSession directory is accessible by group or others: /${SECRET}`,
    },
    "SESSION_STORAGE_ERROR",
  ],
  [
    { stderr: `Session directory is a symlink, refusing to use it: /${SECRET}` },
    "SESSION_STORAGE_ERROR",
  ],
  [{ stderr: `Error reading session file: /${SECRET}` }, "SESSION_STORAGE_ERROR"],
  [{ stderr: `Error loading local session: ${SECRET}` }, "SESSION_STORAGE_ERROR"],
  [{ stderr: `Error decrypting local session(${SECRET})` }, "SESSION_STORAGE_ERROR"],
  [
    { stderr: `Error loading local session: Error accessing key provider: ${SECRET}` },
    "KEY_PROVIDER_ERROR",
  ],
  [{ stderr: `Invalid PROTON_PASS_KEY_PROVIDER value: ${SECRET}` }, "KEY_PROVIDER_ERROR"],
  [
    {
      stderr: `PROTON_PASS_ENCRYPTION_KEY environment variable must be set and non-empty when using env key provider: ${SECRET}`,
    },
    "KEY_PROVIDER_ERROR",
  ],
  [{ stderr: `Could not get local key from keyring: ${SECRET}` }, "KEY_PROVIDER_ERROR"],
  [{ stderr: `Local key file is a symlink: /${SECRET}` }, "KEY_PROVIDER_ERROR"],
  [{ stderr: `Local key file has an invalid length: ${SECRET}` }, "KEY_PROVIDER_ERROR"],
  [
    { stderr: `Could not perform operation. Reason: PermissionDenied\n${SECRET}` },
    "PERMISSION_DENIED",
  ],
  [
    { stderr: `Could not perform operation. Reason: InsufficientScope\n${SECRET}` },
    "PERMISSION_DENIED",
  ],
  [
    { stderr: `Could not perform operation. Reason: AdminPermissionMissing\n${SECRET}` },
    "PERMISSION_DENIED",
  ],
  [{ stderr: `Invalid status code: 403 Forbidden\n${SECRET}` }, "PERMISSION_DENIED"],
  [{ stderr: `Error: Connection refused (os error 61)\n${SECRET}` }, "NETWORK_ERROR"],
  [
    { stderr: `Caused by:\n  1: Network is unreachable (os error 101)\n${SECRET}` },
    "NETWORK_ERROR",
  ],
  [{ stderr: `Authentication timed out after 300 seconds\n${SECRET}` }, "CLI_ERROR"],
  [{ stderr: `Unknown failure: ${SECRET}` }, "CLI_ERROR"],
  [{ stderr: `unknown error mentions Forbidden and ENOENT: ${SECRET}` }, "CLI_ERROR"],
] as const;

function failingRunner(failure: { code?: unknown; stderr?: unknown }) {
  return createRunPassCli(async () => {
    throw {
      code: 1,
      message: `Command failed: pass-cli --secret ${SECRET}`,
      stdout: SECRET,
      ...failure,
    };
  });
}

describe("sanitized operational diagnostics", () => {
  it.each(failures)("classifies %j as %s without leaking CLI data", async (failure, code) => {
    const runner = failingRunner(failure);
    for (const result of [await checkSessionHandler(runner), await viewUserInfoHandler(runner)]) {
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({ error: { code } });
      expect(result.structuredContent.error?.user_action ?? "").not.toContain("pass-cli login");
      expect(JSON.stringify(result)).not.toContain(SECRET);
      expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
    }
  });

  it.each([
    ["ENOENT", "CLI_NOT_FOUND"],
    ["EACCES", "CLI_NOT_EXECUTABLE"],
    ["EPERM", "CLI_NOT_EXECUTABLE"],
  ])("retains actionable launch failure %s in version checks", async (code, expected) => {
    const result = await checkCliVersionHandler(failingRunner({ code }), {
      allowVersionDrift: true,
    });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      detected_version: null,
      assessment: null,
      error: { code: expected },
    });
    expect(result.structuredContent.error?.user_action).toBeDefined();
    expect(JSON.stringify(result)).not.toContain(SECRET);
  });

  it("does not interpret authentication or unrelated operational errors as a version login requirement", async () => {
    for (const stderr of ["No active session", "Error getting base dir", "Connection refused"]) {
      const result = await checkCliVersionHandler(failingRunner({ stderr }));
      expect(result.structuredContent.error).toEqual({
        code: "CLI_ERROR",
        message: "The Proton Pass CLI operation failed.",
      });
    }
  });

  it("does not classify command arguments or stdout as failure diagnostics", async () => {
    const runner = createRunPassCli(async () => {
      throw {
        code: 1,
        message: "Command failed: pass-cli password score 'session expired'",
        stdout: "not logged in; error getting base dir; error accessing key provider",
        stderr: SECRET,
      };
    });
    const result = await checkSessionHandler(runner);
    expect(result.structuredContent).toEqual({
      status: "error",
      error: { code: "CLI_ERROR", message: "The Proton Pass CLI operation failed." },
    });
  });

  it("does not retain raw data in normalized authentication failures", async () => {
    const runner = failingRunner({ stderr: `No active session\n${SECRET}` });
    const failure = await runner(["info"]).catch((error: unknown) => error);
    expect(String(failure)).not.toContain(SECRET);
    expect(JSON.stringify(failure)).not.toContain(SECRET);
  });

  it("sanitizes failures from secret-bearing tools over MCP and publishes narrower version errors", async () => {
    const server = createServer({ runPassCli: failingRunner({ stderr: SECRET }) });
    const client = new Client({ name: "diagnostic-privacy-test", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      for (const [name, args] of [
        ["score_password", { password: SECRET }],
        ["generate_totp", { secretOrUri: SECRET }],
        ["check_session", {}],
        ["view_user_info", {}],
        ["check_cli_version", {}],
      ] as const) {
        const result = await client.callTool({ name, arguments: args });
        expect(result.isError).toBe(true);
        expect(JSON.stringify(result)).not.toContain(SECRET);
      }
      const listed = await client.listTools();
      const tool = listed.tools.find((entry) => entry.name === "check_cli_version");
      const errorSchema = tool?.outputSchema?.properties?.error as {
        properties: { code: { enum: string[] } };
      };
      expect(errorSchema.properties.code.enum).toEqual([
        "CLI_NOT_FOUND",
        "CLI_NOT_EXECUTABLE",
        "CLI_ERROR",
        "INVALID_RESPONSE",
      ]);
    } finally {
      await client.close();
      await server.close();
    }
  });
});

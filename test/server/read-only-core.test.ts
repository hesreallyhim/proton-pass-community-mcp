import { afterEach, describe, expect, it } from "vitest";

import {
  listInvitesHandler,
  listSharesHandler,
  listVaultMembersHandler,
  listVaultsHandler,
  viewSettingsHandler,
} from "../../src/server.js";

import { makeRunner, restoreProcessEnvAndMocks } from "./test-support.js";

afterEach(restoreProcessEnvAndMocks);

describe("read-only handlers", () => {
  it("listVaultsHandler requests output format", async () => {
    const runner = makeRunner({ stdout: '{"vaults":1}', stderr: "" });
    const result = await listVaultsHandler(runner, { output: "json" });

    expect(runner).toHaveBeenCalledWith(["vault", "list", "--output", "json"]);
    expect(result.content[0].text).toContain('"vaults": 1');
  });

  it.each([
    { filter: { onlyVaults: true }, args: ["--only-vaults", "true"] },
    { filter: { onlyItems: true }, args: ["--only-items", "true"] },
    { filter: { onlyItems: false, onlyVaults: false }, args: [] },
  ])("listSharesHandler forwards boolean filter values ($args)", async ({ filter, args }) => {
    const runner = makeRunner({ stdout: '{"shares":[]}', stderr: "" });
    const result = await listSharesHandler(runner, { ...filter, output: "json" });

    expect(runner).toHaveBeenCalledWith(["share", "list", "--output", "json", ...args]);
    expect(result.content[0].text).toContain('"shares"');
  });

  it("listSharesHandler preserves folder shares in JSON output", async () => {
    const payload = {
      shares: [
        {
          id: "synthetic-folder-share",
          name: "Synthetic folder",
          share_type: "Folder",
          share_role: "Viewer",
        },
      ],
    };
    const runner = makeRunner({ stdout: JSON.stringify(payload), stderr: "" });

    const result = await listSharesHandler(runner, { output: "json" });
    expect(JSON.parse(result.content[0].text)).toEqual(payload);
    expect(runner).toHaveBeenCalledWith(["share", "list", "--output", "json"]);
  });

  it("listSharesHandler rejects conflicting selectors", async () => {
    const runner = makeRunner({ stdout: "", stderr: "" });

    await expect(
      listSharesHandler(runner, {
        onlyItems: true,
        onlyVaults: true,
        output: "json",
      }),
    ).rejects.toThrow("onlyItems and onlyVaults are mutually exclusive");
  });

  it("viewSettingsHandler returns parsed structuredContent from JSON output", async () => {
    const runner = makeRunner({
      stdout: '{"default_vault":"shr_123","default_format":"json"}',
      stderr: "",
    });

    const result = (await viewSettingsHandler(runner)) as any;

    expect(runner).toHaveBeenCalledWith(["settings", "view"]);
    expect(result.structuredContent).toEqual({
      settings: { default_vault: "shr_123", default_format: "json" },
    });
  });

  it("viewSettingsHandler parses key-value text output", async () => {
    const runner = makeRunner({
      stdout: "Default vault: shr_abc\nDefault format: human\n",
      stderr: "",
    });

    const result = (await viewSettingsHandler(runner)) as any;

    expect(result.structuredContent).toEqual({
      settings: {
        default_vault: "shr_abc",
        default_format: "human",
      },
      rawText: "Default vault: shr_abc\nDefault format: human",
    });
  });

  it("viewSettingsHandler normalizes the CLI's annotated default settings", async () => {
    const stdout =
      "Current settings:\n  default_share_id: (none) (default)\n  default_format: human (default)\n";
    const runner = makeRunner({ stdout, stderr: "" });

    const result = (await viewSettingsHandler(runner)) as any;

    expect(result.structuredContent).toEqual({
      settings: { default_share_id: null, default_format: "human" },
      rawText: stdout.trim(),
    });
  });

  it("listInvitesHandler paginates and normalizes invite refs", async () => {
    const payload = {
      invites: [
        {
          invite_id: "inv-1",
          invite_type: "vault",
          resource_name: "Team Vault",
          inviter_email: "owner@example.com",
          role: "viewer",
          status: "pending",
          create_time: "2026-03-01T00:00:00Z",
          token: "sensitive-token-value",
        },
        {
          id: "inv-2",
          type: "item",
          name: "GitHub",
        },
      ],
    };

    const runner = makeRunner({ stdout: JSON.stringify(payload), stderr: "" });
    const result = (await listInvitesHandler(runner, {
      pageSize: 1,
      cursor: "1",
    })) as any;
    const structured = result.structuredContent;

    expect(runner).toHaveBeenCalledWith(["invite", "list", "--output", "json"]);
    expect(structured.cursor).toBe("1");
    expect(structured.pageSize).toBe(1);
    expect(structured.total).toBe(2);
    expect(structured.returned).toBe(1);
    expect(structured.nextCursor).toBeNull();
    expect(structured.items[0]).toEqual({
      id: "inv-2",
      type: "item",
      target_name: "GitHub",
      inviter: null,
      role: null,
      state: null,
      create_time: null,
    });
    expect(structured.items[0].token).toBeUndefined();
  });

  it("listInvitesHandler rejects invalid cursor", async () => {
    const runner = makeRunner({ stdout: '{"invites":[]}', stderr: "" });

    await expect(
      listInvitesHandler(runner, {
        cursor: "abc",
      }),
    ).rejects.toThrow("Invalid cursor");
  });

  it("listInvitesHandler falls back to text for non-json output", async () => {
    const runner = makeRunner({ stdout: "not-json", stderr: "" });

    const result = await listInvitesHandler(runner, {});
    expect(result).toEqual({ content: [{ type: "text", text: "not-json" }] });
  });

  it("listInvitesHandler uses the CLI token as the actionable invitation ID", async () => {
    const runner = makeRunner({
      stdout: JSON.stringify({
        invites: [
          {
            token: "invite-token-1",
            invite_type: "vault",
            inviter: "owner@example.com",
            name: "Team Vault",
          },
        ],
      }),
      stderr: "",
    });

    const result = (await listInvitesHandler(runner, {})) as any;
    expect(result.structuredContent.items[0]).toEqual({
      id: "invite-token-1",
      type: "vault",
      target_name: "Team Vault",
      inviter: "owner@example.com",
      role: null,
      state: null,
      create_time: null,
    });
  });

  it("listVaultMembersHandler validates selector exclusivity and paginates refs", async () => {
    const payload = {
      members: [
        {
          member_share_id: "mem-1",
          username: "alice",
          email: "alice@example.com",
          role: "manager",
          state: "active",
          create_time: "2026-03-01T00:00:00Z",
        },
        {
          id: "mem-2",
          name: "bob",
          user_email: "bob@example.com",
          share_role: "viewer",
        },
        {
          member_share_id: "mem-3",
          name: "charlie",
          email: "charlie@example.com",
          role: { Custom: { name: "Audit only", permission: 2 } },
        },
      ],
    };

    const runner = makeRunner({ stdout: JSON.stringify(payload), stderr: "" });

    await expect(
      listVaultMembersHandler(runner, {
        shareId: "s1",
        vaultName: "Work",
      }),
    ).rejects.toThrow("Provide exactly one of shareId or vaultName");

    const result = (await listVaultMembersHandler(runner, {
      shareId: "s1",
      pageSize: 2,
      cursor: "1",
    })) as any;
    const structured = result.structuredContent;

    expect(runner).toHaveBeenCalledWith([
      "vault",
      "member",
      "list",
      "--share-id",
      "s1",
      "--output",
      "json",
    ]);
    expect(structured.scope).toEqual({ shareId: "s1" });
    expect(structured.pageSize).toBe(2);
    expect(structured.total).toBe(3);
    expect(structured.returned).toBe(2);
    expect(structured.nextCursor).toBeNull();
    expect(structured.items[0]).toEqual({
      id: "mem-2",
      username: "bob",
      email: "bob@example.com",
      role: "viewer",
      state: null,
      create_time: null,
    });
    expect(structured.items[1]).toMatchObject({
      id: "mem-3",
      username: "charlie",
      email: "charlie@example.com",
      role: "Audit only",
    });
  });

  it("listVaultMembersHandler falls back to text for non-json output", async () => {
    const runner = makeRunner({ stdout: "not-json", stderr: "" });

    const result = await listVaultMembersHandler(runner, {
      shareId: "s1",
    });
    expect(result).toEqual({ content: [{ type: "text", text: "not-json" }] });
  });
});

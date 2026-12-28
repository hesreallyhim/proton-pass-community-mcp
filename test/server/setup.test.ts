import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { createServer, PassCliAuthError, startServer } from "../../src/server.js";
import { createCoreToolDefinitions } from "../../src/server/tool-definitions-core.js";
import { createItemToolDefinitions } from "../../src/server/tool-definitions-item.js";

import { makeRunner, restoreProcessEnvAndMocks } from "./test-support.js";

afterEach(restoreProcessEnvAndMocks);

describe("server setup", () => {
  it("creates MCP server with all tool registrations", () => {
    const runner = makeRunner({ stdout: "", stderr: "" });
    const server = createServer({ runPassCli: runner });
    expect(server).toBeTruthy();
  });

  it("publishes input fields through MCP and accepts an empty invite argument object", async () => {
    const runner = makeRunner({ stdout: "[]", stderr: "" });
    const server = createServer({ runPassCli: runner });
    const client = new Client({ name: "schema-contract-test", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const listed = await client.listTools();
      const definitions = [
        ...createCoreToolDefinitions(runner),
        ...createItemToolDefinitions(runner),
      ];
      for (const definition of definitions) {
        if (definition.kind !== "input") continue;
        const published = listed.tools.find((tool) => tool.name === definition.name);
        expect(
          Object.keys(published?.inputSchema.properties ?? {}).sort(),
          definition.name,
        ).toEqual(Object.keys(definition.inputSchema.shape).sort());
      }
      const invites = listed.tools.find((tool) => tool.name === "list_invites");
      expect(invites?.inputSchema.properties).toMatchObject({
        pageSize: { type: "integer" },
        cursor: { type: "string" },
      });
      const result = await client.callTool({ name: "list_invites", arguments: {} });
      expect(result.isError).not.toBe(true);
      expect(runner).toHaveBeenCalledWith(["invite", "list", "--output", "json"]);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("publishes JSON-only tool inputs and rejects removed format selectors", async () => {
    const runner = makeRunner(async (args) => ({
      stdout: args[0] === "item" ? "[]" : "{}",
      stderr: "",
    }));
    const server = createServer({ runPassCli: runner });
    const client = new Client({ name: "json-only-input-test", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const listed = await client.listTools();
      for (const [name, args, expected] of [
        [
          "list_items",
          { shareId: "s1", pageSize: 10, cursor: "0" },
          ["item", "list", "--share-id", "s1", "--output", "json"],
        ],
        [
          "score_password",
          { password: "synthetic-password" },
          ["password", "score", "--output", "json", "--", "synthetic-password"],
        ],
        [
          "generate_totp",
          { secretOrUri: "synthetic-secret" },
          ["totp", "generate", "--output", "json", "--", "synthetic-secret"],
        ],
      ] as const) {
        const tool = listed.tools.find((entry) => entry.name === name);
        expect(tool?.inputSchema.properties).not.toHaveProperty("output");
        expect(tool?.inputSchema.additionalProperties).toBe(false);
        runner.mockClear();
        expect((await client.callTool({ name, arguments: args })).isError).not.toBe(true);
        expect(runner).toHaveBeenCalledExactlyOnceWith(expected);
        for (const output of ["json", "human"]) {
          runner.mockClear();
          const result = await client.callTool({ name, arguments: { ...args, output } });
          expect(result.isError).toBe(true);
          expect(runner).not.toHaveBeenCalled();
        }
      }
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("publishes extra-field schemas and rejects incompatible inputs before dispatch", async () => {
    process.env.ALLOW_WRITE = "1";
    const runner = makeRunner({ stdout: "created", stderr: "" });
    const server = createServer({ runPassCli: runner });
    const client = new Client({ name: "template-contract-test", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const listed = await client.listTools();
      for (const name of [
        "create_login_item_from_template",
        "create_custom_item",
        "create_identity_item",
      ]) {
        const tool = listed.tools.find((entry) => entry.name === name);
        const template = tool?.inputSchema.properties?.template as any;
        const fields = template.properties.extra_fields;
        expect(template.additionalProperties).toBe(false);
        expect(template.required).not.toContain("extra_fields");
        expect(fields.type).toBe("array");
        expect(fields.items.additionalProperties).toBe(false);
        expect(fields.items.properties.kind.enum).toEqual(["text", "hidden", "totp"]);
        expect(fields.items.required).toEqual(["kind", "title"]);
        expect(fields.items.properties.value.type).toBe("string");

        const result = await client.callTool({
          name,
          arguments: {
            template: {
              title: "Synthetic item",
              extra_fields: [{ kind: "timestamp", title: "Date", value: "1" }],
            },
            confirm: true,
          },
        });
        expect(result.isError).toBe(true);
      }
      const result = await client.callTool({
        name: "inject",
        arguments: {
          inFile: "synthetic.env",
          outFile: "synthetic-output.env",
          fileMode: "4755",
          confirm: true,
        },
      });
      expect(result.isError).toBe(true);
      expect(runner).not.toHaveBeenCalled();
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("registers item template resources and serves JSON payloads", async () => {
    const runner = makeRunner({ stdout: "", stderr: "" });
    const server = createServer({ runPassCli: runner });

    const resources = (server as any)._registeredResources as Record<
      string,
      {
        readCallback: (uri: URL, extra: unknown) => Promise<{ contents: Array<{ text: string }> }>;
      }
    >;

    expect(resources["pass://templates/item-create"]).toBeDefined();
    expect(resources["pass://templates/item-create/login"]).toBeDefined();
    expect(resources["pass://templates/item-create/note"]).toBeDefined();
    expect(resources["pass://templates/item-create/credit-card"]).toBeDefined();
    expect(resources["pass://templates/item-create/wifi"]).toBeDefined();
    expect(resources["pass://templates/item-create/custom"]).toBeDefined();
    expect(resources["pass://templates/item-create/identity"]).toBeDefined();

    const indexResult = await resources["pass://templates/item-create"].readCallback(
      new URL("pass://templates/item-create"),
      {},
    );
    const indexText = indexResult.contents[0]?.text ?? "";
    const indexPayload = JSON.parse(indexText) as {
      template_types: string[];
      pass_cli_version: string;
    };
    expect(indexPayload.template_types).toEqual(
      expect.arrayContaining(["login", "note", "credit-card", "wifi", "custom", "identity"]),
    );
    expect(indexPayload.pass_cli_version).toContain("2.8.2");

    const loginResult = await resources["pass://templates/item-create/login"].readCallback(
      new URL("pass://templates/item-create/login"),
      {},
    );
    const loginText = loginResult.contents[0]?.text ?? "";
    const loginPayload = JSON.parse(loginText) as {
      template?: { title?: string; urls?: unknown[] };
    };
    expect(loginPayload.template?.title).toBeDefined();
    expect(Array.isArray(loginPayload.template?.urls)).toBe(true);
  });

  it("registered tool handlers are invocable from internal tool registry", async () => {
    process.env.ALLOW_WRITE = "1";
    const runner = makeRunner(async (args) => {
      if (args[0] === "vault" && args[1] === "member") {
        return { stdout: '{"members":[]}', stderr: "" };
      }
      if (args[0] === "invite" && args[1] === "list") {
        return { stdout: '{"invites":[]}', stderr: "" };
      }
      if (args[0] === "settings" && args[1] === "view") {
        return { stdout: "Default vault: (none)\nDefault format: human", stderr: "" };
      }
      if (args[0] === "item" && args[1] === "list") {
        return { stdout: "[]", stderr: "" };
      }
      return { stdout: '{"ok":true}', stderr: "" };
    });
    const server = createServer({ runPassCli: runner });
    const tools = (server as any)._registeredTools as Record<
      string,
      { handler: (input?: any) => Promise<unknown> }
    >;

    await tools.check_session.handler({});
    await tools.check_cli_version.handler({});
    await tools.inject.handler({ inFile: "template.env", confirm: true });
    await tools.run.handler({ command: ["echo", "hello"], confirm: true });
    await tools.view_user_info.handler({});
    await tools.view_settings.handler();
    await tools.set_default_vault.handler({ vaultName: "Sandbox", confirm: true });
    await tools.unset_default_vault.handler({ confirm: true });
    await tools.generate_random_password.handler({ length: 16, uppercase: true });
    await tools.generate_passphrase.handler({ count: 5, separator: "hyphens" });
    await tools.score_password.handler({ password: "MySecureP@ssw0rd" });
    await tools.generate_totp.handler({
      secretOrUri: "otpauth://totp/Example?secret=JBSWY3DPEHPK3PXP",
    });
    await tools.list_vaults.handler({ output: "json" });
    await tools.list_vault_members.handler({ shareId: "s1" });
    await tools.update_vault_member.handler({
      shareId: "s1",
      memberShareId: "m1",
      role: "editor",
      confirm: true,
    });
    await tools.remove_vault_member.handler({
      shareId: "s1",
      memberShareId: "m1",
      confirm: true,
    });
    await tools.share_vault.handler({
      shareId: "s1",
      email: "user@example.com",
      role: "viewer",
      confirm: true,
    });
    await tools.transfer_vault.handler({
      shareId: "s1",
      memberShareId: "m1",
      confirm: true,
    });
    await tools.create_vault.handler({ name: "Sandbox", confirm: true });
    await tools.update_vault.handler({
      vaultName: "Sandbox",
      newName: "Sandbox 2",
      agentReason: "Rename test fixture vault",
      confirm: true,
    });
    await tools.delete_vault.handler({ vaultName: "Sandbox", confirm: true });
    await tools.list_shares.handler({ output: "json" });
    await tools.list_invites.handler({});
    await tools.accept_invite.handler({ inviteToken: "tok-accept", confirm: true });
    await tools.reject_invite.handler({ inviteToken: "tok-reject", confirm: true });
    await tools.list_items.handler({ shareId: "s1" });
    await tools.search_items.handler({
      query: "GitHub",
      field: "title",
      match: "contains",
      caseSensitive: false,
      shareId: "s1",
    });
    await tools.view_item.handler({ uri: "pass://Work/GitHub/password", output: "json" });
    await tools.generate_item_totp.handler({ uri: "pass://Work/GitHub/totp", output: "json" });
    await tools.create_login_item.handler({
      vaultName: "Sandbox",
      title: "GitHub",
      username: "octocat",
      password: "s3cr3t",
      confirm: true,
    });
    await tools.create_login_item_from_template.handler({
      vaultName: "Sandbox",
      template: {
        title: "Demo Note",
        urls: ["https://example.com"],
      },
      confirm: true,
    });
    await tools.create_note_item.handler({
      vaultName: "Sandbox",
      title: "Note 1",
      note: "demo",
      confirm: true,
    });
    await tools.create_credit_card_item.handler({
      shareId: "s1",
      title: "Card 1",
      number: "4111111111111111",
      expirationDate: "2027-12",
      confirm: true,
    });
    await tools.create_wifi_item.handler({
      shareId: "s1",
      title: "Wifi 1",
      ssid: "Guest",
      security: "open",
      confirm: true,
    });
    await tools.create_custom_item.handler({
      shareId: "s1",
      template: {
        title: "Custom 1",
        note: null,
      },
      confirm: true,
    });
    await tools.create_identity_item.handler({
      vaultName: "Sandbox",
      template: {
        title: "Identity 1",
        first_name: "Ada",
      },
      confirm: true,
    });
    await tools.move_item.handler({
      fromShareId: "s1",
      itemId: "i1",
      toVaultName: "Sandbox",
      confirm: true,
    });
    await tools.update_item.handler({
      agentReason: "Update test fixture item",
      shareId: "s1",
      itemId: "i1",
      fields: ["password=updated"],
      confirm: true,
    });
    await tools.trash_item.handler({
      agentReason: "Update test fixture item",
      shareId: "s1",
      itemId: "i1",
      confirm: true,
    });
    await tools.untrash_item.handler({
      agentReason: "Update test fixture item",
      shareId: "s1",
      itemId: "i1",
      confirm: true,
    });
    await tools.delete_item.handler({
      shareId: "s1",
      itemId: "i1",
      confirm: true,
    });
    await tools.download_item_attachment.handler({
      shareId: "s1",
      itemId: "i1",
      attachmentId: "a1",
      outputPath: "./tmp.bin",
      confirm: true,
    });
    await tools.share_item.handler({
      shareId: "s1",
      itemId: "i1",
      email: "user@example.com",
      role: "editor",
      confirm: true,
    });
    await tools.list_item_members.handler({
      shareId: "s1",
      itemId: "i1",
      output: "json",
    });
    await tools.update_item_member.handler({
      shareId: "s1",
      memberShareId: "m1",
      role: "editor",
      confirm: true,
    });
    await tools.remove_item_member.handler({
      shareId: "s1",
      memberShareId: "m1",
      confirm: true,
    });
    await tools.create_item_alias.handler({
      vaultName: "Sandbox",
      prefix: "demo",
      output: "json",
      confirm: true,
    });

    expect(tools.create_vault).toBeDefined();
    expect(tools.update_vault).toBeDefined();
    expect(tools.delete_vault).toBeDefined();
    expect(tools.accept_invite).toBeDefined();
    expect(tools.reject_invite).toBeDefined();
    expect(tools.set_default_vault).toBeDefined();
    expect(tools.unset_default_vault).toBeDefined();
    expect(tools.generate_random_password).toBeDefined();
    expect(tools.generate_passphrase).toBeDefined();
    expect(tools.score_password).toBeDefined();
    expect(tools.generate_totp).toBeDefined();
    expect(tools.inject).toBeDefined();
    expect(tools.run).toBeDefined();
    expect(tools.update_vault_member).toBeDefined();
    expect(tools.remove_vault_member).toBeDefined();
    expect(tools.share_vault).toBeDefined();
    expect(tools.transfer_vault).toBeDefined();
    expect(tools.generate_item_totp).toBeDefined();
    expect(tools.create_login_item).toBeDefined();
    expect(tools.create_login_item_from_template).toBeDefined();
    expect(tools.create_note_item).toBeDefined();
    expect(tools.create_credit_card_item).toBeDefined();
    expect(tools.create_wifi_item).toBeDefined();
    expect(tools.create_custom_item).toBeDefined();
    expect(tools.create_identity_item).toBeDefined();
    expect(tools.move_item).toBeDefined();
    expect(tools.update_item).toBeDefined();
    expect(tools.trash_item).toBeDefined();
    expect(tools.untrash_item).toBeDefined();
    expect(tools.delete_item).toBeDefined();
    expect(tools.download_item_attachment).toBeDefined();
    expect(tools.share_item).toBeDefined();
    expect(tools.list_item_members).toBeDefined();
    expect(tools.update_item_member).toBeDefined();
    expect(tools.remove_item_member).toBeDefined();
    expect(tools.create_item_alias).toBeDefined();

    expect(runner).toHaveBeenCalledTimes(47);
  });

  it("registered tool handlers return standardized auth error payloads", async () => {
    const runner = makeRunner(async () => {
      throw new PassCliAuthError("AUTH_REQUIRED");
    });
    const server = createServer({ runPassCli: runner });
    const tools = (server as any)._registeredTools as Record<
      string,
      { handler: (input?: any) => Promise<unknown> }
    >;

    const result = (await tools.check_session.handler({})) as any;

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      status: "unauthenticated",
      error: { code: "AUTH_REQUIRED" },
    });
    expect(result.structuredContent.error.user_action).toContain('Run "pass-cli login"');
  });

  it.each([
    ["AUTH_REQUIRED", "Proton Pass authentication is required.", "pass-cli login"],
    ["AUTH_EXPIRED", "Proton Pass session expired.", "pass-cli login"],
    ["AUTH_LOCKED", "Proton Pass session is locked.", "pass-cli session unlock"],
  ] as const)(
    "separates %s facts from user recovery guidance without retry advice",
    async (code, description, command) => {
      process.env.ALLOW_WRITE = "1";
      const runner = makeRunner(async () => {
        throw new PassCliAuthError(code);
      });
      const server = createServer({ runPassCli: runner });
      const client = new Client({ name: "auth-message-contract-test", version: "1.0.0" });
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      const action = `Run "${command}" outside the MCP server using the same session configuration as the server.`;
      try {
        await server.connect(serverTransport);
        await client.connect(clientTransport);
        const mutation = await client.callTool({
          name: "update_item",
          arguments: {
            shareId: "s1",
            itemId: "i1",
            fields: ["title=synthetic"],
            agentReason: "Update a synthetic test item",
            confirm: true,
          },
        });
        expect(mutation.isError).toBe(true);
        expect(mutation.content).toEqual([
          {
            type: "text",
            text: `[${code}] ${description} Authentication is managed outside the MCP server.`,
          },
        ]);
        expect(mutation.structuredContent).toEqual({
          error_code: code,
          user_action: action,
          auth_managed_by_user: true,
        });
        const diagnostic = await client.callTool({ name: "check_session", arguments: {} });
        expect(diagnostic.isError).toBe(true);
        expect(diagnostic.structuredContent).toMatchObject({
          error: { code, message: description, user_action: action },
        });
        expect(JSON.stringify([mutation, diagnostic])).not.toMatch(
          /retry|credentials|to the model/,
        );
        expect(runner).toHaveBeenCalledTimes(2);
      } finally {
        await client.close();
        await server.close();
      }
    },
  );

  it("startServer uses provided server, transport, and callback", async () => {
    const connect = vi.fn().mockResolvedValue(undefined);
    const onStarted = vi.fn();
    const fakeTransport = {} as any;

    await startServer({
      server: { connect },
      transport: fakeTransport,
      onStarted,
    });

    expect(connect).toHaveBeenCalledWith(fakeTransport);
    expect(onStarted).toHaveBeenCalledWith("started");
  });
});

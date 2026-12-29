import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { createServer, PassCliAuthError, type PassCliRunner } from "../../src/server.js";
import { makeRunner, restoreProcessEnvAndMocks } from "./test-support.js";

afterEach(restoreProcessEnvAndMocks);

async function withClient(runner: PassCliRunner, check: (client: Client) => Promise<void>) {
  const server = createServer({ runPassCli: runner });
  const client = new Client({ name: "attachment-contract-test", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    await check(client);
  } finally {
    await client.close();
    await server.close();
  }
}

describe("attachment and typed-field MCP contracts", () => {
  it("publishes both attachment tools and optional field types", async () => {
    await withClient(makeRunner(), async (client) => {
      const { tools } = await client.listTools();
      expect(tools).toHaveLength(49);
      const listing = tools.find((tool) => tool.name === "list_item_attachments");
      expect(listing?.inputSchema.properties).toHaveProperty("agentReason");
      const upload = tools.find((tool) => tool.name === "upload_item_attachment");
      expect(upload?.inputSchema.required).toContain("filePath");
      expect(upload?.inputSchema.properties?.concurrency).toMatchObject({
        type: "integer",
        minimum: 1,
        maximum: 4294967295,
      });
      const update = tools.find((tool) => tool.name === "update_item");
      expect(update?.inputSchema.properties?.fieldType).toMatchObject({
        enum: ["text", "hidden", "totp"],
      });
      expect(update?.inputSchema.required).not.toContain("fieldType");
    });
  });

  it("lists metadata and uploads through the registered tools", async () => {
    process.env.ALLOW_WRITE = "1";
    const attachments = [{ id: "synthetic-attachment", name: "Synthetic.txt", size: 0 }];
    const runner = makeRunner(async (args) => ({
      stdout:
        args[2] === "list"
          ? JSON.stringify({ attachments, unexpected: "must-not-escape" })
          : "Attachment uploaded: synthetic-attachment",
      stderr: "",
    }));
    await withClient(runner, async (client) => {
      const listed = await client.callTool({
        name: "list_item_attachments",
        arguments: {
          shareId: "synthetic-share",
          itemId: "synthetic-item",
          agentReason: "Find the requested synthetic attachment",
        },
      });
      expect(listed.isError).not.toBe(true);
      expect(listed.structuredContent).toEqual({ attachments });
      expect(listed.content).toEqual([
        { type: "text", text: JSON.stringify({ attachments }, null, 2) },
      ]);
      const uploaded = await client.callTool({
        name: "upload_item_attachment",
        arguments: {
          vaultName: "Synthetic vault",
          itemTitle: "Synthetic item",
          filePath: "synthetic local file.txt",
          confirm: true,
        },
      });
      expect(uploaded.isError).not.toBe(true);
      expect(uploaded.content).toEqual([
        { type: "text", text: "Attachment uploaded: synthetic-attachment" },
      ]);
    });
    expect(runner).toHaveBeenNthCalledWith(
      1,
      [
        "item",
        "attachment",
        "list",
        "--share-id",
        "synthetic-share",
        "--item-id",
        "synthetic-item",
        "--output",
        "json",
      ],
      undefined,
      { agentReason: "Find the requested synthetic attachment" },
    );
    expect(runner).toHaveBeenNthCalledWith(2, [
      "item",
      "attachment",
      "upload",
      "--vault-name",
      "Synthetic vault",
      "--item-title",
      "Synthetic item",
      "--file",
      "synthetic local file.txt",
    ]);
  });

  it("supports successive typed updates against a stable item", async () => {
    process.env.ALLOW_WRITE = "1";
    const runner = makeRunner({ stdout: "Updated field", stderr: "" });
    await withClient(runner, async (client) => {
      for (const [fieldType, field] of [
        ["hidden", "recoveryKey=synthetic-key"],
        ["totp", "backupTotp=synthetic-secret"],
      ]) {
        const result = await client.callTool({
          name: "update_item",
          arguments: {
            shareId: "synthetic-share",
            itemId: "synthetic-item",
            fields: [field],
            fieldType,
            agentReason: "Add the requested synthetic fields",
            confirm: true,
          },
        });
        expect(result.isError).not.toBe(true);
      }
    });
    expect(runner).toHaveBeenCalledTimes(2);
    expect(runner.mock.calls.map(([args]) => args)).toEqual([
      [
        "item",
        "update",
        "--share-id",
        "synthetic-share",
        "--item-id",
        "synthetic-item",
        "--field",
        "recoveryKey=synthetic-key",
        "--field-type",
        "hidden",
      ],
      [
        "item",
        "update",
        "--share-id",
        "synthetic-share",
        "--item-id",
        "synthetic-item",
        "--field",
        "backupTotp=synthetic-secret",
        "--field-type",
        "totp",
      ],
    ]);
  });

  it("rejects invalid selectors, upload options and field types before dispatch", async () => {
    process.env.ALLOW_WRITE = "1";
    const runner = makeRunner();
    await withClient(runner, async (client) => {
      const cases = [
        { name: "list_item_attachments", arguments: {} },
        { name: "list_item_attachments", arguments: { itemId: "i", itemTitle: "Title" } },
        {
          name: "list_item_attachments",
          arguments: { itemId: "i", shareId: "s", vaultName: "Vault" },
        },
        {
          name: "upload_item_attachment",
          arguments: { itemId: "i", filePath: "synthetic.txt", concurrency: 0, confirm: true },
        },
        {
          name: "upload_item_attachment",
          arguments: { itemId: "i", filePath: "synthetic.txt", confirm: false },
        },
        {
          name: "update_item",
          arguments: {
            itemId: "i",
            fields: ["key=value"],
            fieldType: "timestamp",
            agentReason: "Synthetic test",
            confirm: true,
          },
        },
      ];
      for (const input of cases) {
        expect((await client.callTool(input)).isError).toBe(true);
      }
    });
    expect(runner).not.toHaveBeenCalled();
  });

  it.each(["list_item_attachments", "upload_item_attachment"])(
    "normalizes authentication failures for %s",
    async (name) => {
      process.env.ALLOW_WRITE = "1";
      const runner = makeRunner(async () => {
        throw new PassCliAuthError("AUTH_REQUIRED");
      });
      await withClient(runner, async (client) => {
        const result = await client.callTool({
          name,
          arguments: { itemId: "synthetic-item", filePath: "synthetic.txt", confirm: true },
        });
        expect(result.isError).toBe(true);
        expect(result.structuredContent).toMatchObject({
          error_code: "AUTH_REQUIRED",
          auth_managed_by_user: true,
        });
      });
      expect(runner).toHaveBeenCalledTimes(1);
    },
  );
});

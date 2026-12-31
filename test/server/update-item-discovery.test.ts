import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { createServer, type PassCliRunner } from "../../src/server.js";
import { makeRunner, restoreProcessEnvAndMocks } from "./test-support.js";

afterEach(restoreProcessEnvAndMocks);

async function withClient(runner: PassCliRunner, check: (client: Client) => Promise<void>) {
  const server = createServer({ runPassCli: runner });
  const client = new Client({ name: "login-update-contract-test", version: "1.0.0" });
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

describe("login update discoverability", () => {
  it("publishes usable field names and executes its example through MCP", async () => {
    process.env.ALLOW_WRITE = "1";
    const reason = "Apply the published login-update example to a fixture";
    const runner = makeRunner(async (args) => {
      if (args[1] === "update") {
        expect(args).toEqual([
          "item",
          "update",
          "--vault-name",
          "synthetic-vault",
          "--item-title",
          "synthetic-login",
          "--field",
          "username=example-user",
          "--field",
          "urls=https://example.com",
        ]);
        return {
          stdout: "Updated field: username\nUpdated field: urls\n",
          stderr: "Item updated successfully: 2 field(s) updated, 0 custom field(s) created\n",
        };
      }
      throw new Error(`Unexpected CLI command: ${args[1]}`);
    });
    await withClient(runner, async (client) => {
      const listed = await client.listTools();
      expect(listed.tools.map((tool) => tool.name)).not.toContain("list_item_urls");
      const update = listed.tools.find((tool) => tool.name === "update_item");
      const fields = update?.inputSchema.properties?.fields as {
        description: string;
        examples: string[][];
        items: { description: string };
      };
      expect(fields.description).toContain("email, username, password, urls");
      expect(fields.description).toContain("plural urls, not url");
      expect(fields.description).toContain("added without removing existing URLs");
      expect(fields.description).toContain("urls= does not clear");
      expect(fields.description).toContain("unknown names create custom fields");
      expect(fields.description).toContain("custom fields with the same name take precedence");
      expect(fields.items.description).toContain("first '='");
      expect(fields.examples).toEqual([["username=example-user", "urls=https://example.com"]]);

      const selectors = { vaultName: "synthetic-vault", itemTitle: "synthetic-login" };
      const updated = await client.callTool({
        name: "update_item",
        arguments: {
          ...selectors,
          fields: fields.examples[0],
          agentReason: reason,
          confirm: true,
        },
      });
      expect(updated.isError).not.toBe(true);
      expect(updated.content).toEqual([
        {
          type: "text",
          text:
            "Updated field: username\nUpdated field: urls\n\n" +
            "Item updated successfully: 2 field(s) updated, 0 custom field(s) created",
        },
      ]);
      expect(runner).toHaveBeenNthCalledWith(1, expect.any(Array), undefined, {
        agentReason: reason,
      });
      expect(runner).toHaveBeenCalledTimes(1);
    });
  });

  it("preserves both CLI URL arrays, their order, duplicates and matching metadata", async () => {
    const item = {
      item: {
        id: "synthetic-item",
        share_id: "synthetic-share",
        content: {
          title: "synthetic-login",
          content: {
            Login: {
              username: "example-user",
              urls: ["https://second.example", "https://example.com", "https://example.com"],
              autofill_urls: [
                { url: "https://example.com", mode: "Never" },
                { url: "https://example.com", mode: "Exact" },
                { url: "https://example.com", mode: "Exact" },
                { url: "https://second.example", mode: "Default" },
                { url: "https://*.example.com/*", mode: "Pattern" },
                { url: "^https://example[.]com/", mode: "RegularExpression" },
              ],
              additional_metadata: { preserved: true },
            },
          },
          extra_fields: [{ name: "urls", content: { Text: "custom URL field" } }],
        },
      },
    };
    const runner = makeRunner({ stdout: JSON.stringify(item), stderr: "" });
    await withClient(runner, async (client) => {
      const result = await client.callTool({
        name: "view_item",
        arguments: {
          shareId: "synthetic-share",
          itemId: "synthetic-item",
        },
      });
      expect(result.isError).not.toBe(true);
      expect(result.content).toEqual([{ type: "text", text: JSON.stringify(item, null, 2) }]);
    });
    expect(runner).toHaveBeenCalledExactlyOnceWith([
      "item",
      "view",
      "--share-id",
      "synthetic-share",
      "--item-id",
      "synthetic-item",
      "--output",
      "json",
    ]);
  });
});

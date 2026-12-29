import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { createServer } from "../../src/server.js";
import { makeRunner, restoreProcessEnvAndMocks } from "./test-support.js";

afterEach(restoreProcessEnvAndMocks);

// CLI 2.8.2's updater can migrate legacy URLs into autofill_urls.
const readback = {
  item: {
    id: "synthetic-item",
    share_id: "synthetic-share",
    content: {
      title: "synthetic-login",
      content: {
        Login: {
          username: "example-user",
          urls: [],
          autofill_urls: [{ url: "https://example.com", mode: "Default" }],
        },
      },
      extra_fields: [],
    },
  },
};

describe("login update discoverability", () => {
  it("publishes usable field names and executes its example through MCP", async () => {
    process.env.ALLOW_WRITE = "1";
    const reason = "Verify the published login-update example with a fixture";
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
        return { stdout: "Updated field: username\nUpdated field: urls", stderr: "" };
      }
      if (args.includes("--field")) {
        expect(args).toContain("username");
        return { stdout: "example-user\n", stderr: "" };
      }
      expect(args).toEqual([
        "item",
        "view",
        "--vault-name",
        "synthetic-vault",
        "--item-title",
        "synthetic-login",
        "--output",
        "json",
      ]);
      return { stdout: JSON.stringify(readback), stderr: "" };
    });
    const server = createServer({ runPassCli: runner });
    const client = new Client({ name: "login-update-contract-test", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const listed = await client.listTools();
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
      expect(runner).toHaveBeenNthCalledWith(1, expect.any(Array), undefined, {
        agentReason: reason,
      });

      const view = listed.tools.find((tool) => tool.name === "view_item");
      const field = view?.inputSchema.properties?.field as { description: string };
      expect(field.description).toContain("list_item_urls");
      const username = await client.callTool({
        name: "view_item",
        arguments: {
          ...selectors,
          field: "username",
          output: "json",
          agentReason: reason,
        },
      });
      expect(username.isError).not.toBe(true);
      expect(username.content).toEqual([{ type: "text", text: "example-user" }]);
      const urls = await client.callTool({
        name: "list_item_urls",
        arguments: {
          ...selectors,
          agentReason: reason,
        },
      });
      expect(urls.isError).not.toBe(true);
      expect(urls.structuredContent).toEqual({ urls: ["https://example.com"] });
      expect(Object.keys(urls.structuredContent ?? {})).toEqual(["urls"]);
      expect(runner).toHaveBeenCalledTimes(3);
    } finally {
      await client.close();
      await server.close();
    }
  });
});

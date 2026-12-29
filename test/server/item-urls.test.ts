import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { createServer, listItemUrlsHandler } from "../../src/server.js";
import { makeRunner, restoreProcessEnvAndMocks } from "./test-support.js";

afterEach(restoreProcessEnvAndMocks);

const SECRET = "must-not-escape";
const selectors = { shareId: "synthetic-share", itemId: "synthetic-item" };
const fixture = (login: unknown) => ({
  item: {
    id: SECRET,
    content: {
      note: SECRET,
      extra_fields: [{ name: "urls", content: { Text: SECRET } }],
      content: { Login: login },
    },
  },
  attachments: [SECRET],
});

function assertOnlyUrls(result: Awaited<ReturnType<typeof listItemUrlsHandler>>, urls: string[]) {
  expect(result.structuredContent).toEqual({ urls });
  expect(result.content).toEqual([{ type: "text", text: JSON.stringify({ urls }, null, 2) }]);
  expect(JSON.stringify(result)).not.toContain(SECRET);
}

describe("URL-only login reads", () => {
  it.each([
    [{}, []],
    [{ urls: ["https://first.example"] }, ["https://first.example"]],
    [
      { autofill_urls: [{ url: "https://second.example", mode: SECRET }] },
      ["https://second.example"],
    ],
    [
      {
        urls: ["https://first.example", "https://first.example"],
        autofill_urls: [{ url: "https://second.example" }, { url: "https://first.example" }],
      },
      ["https://first.example", "https://second.example"],
    ],
    [
      { urls: ["https://example.com/?q=a=b", "https://example.com/A", "https://example.com/a"] },
      ["https://example.com/?q=a=b", "https://example.com/A", "https://example.com/a"],
    ],
  ])(
    "normalizes built-in URL storage without returning unrelated contents (%j)",
    async (login, expected) => {
      process.env.ALLOW_WRITE = "0";
      const runner = makeRunner({
        stdout: JSON.stringify(fixture({ ...login, password: SECRET, totp_uri: SECRET })),
        stderr: SECRET,
      });
      const result = await listItemUrlsHandler(runner, {
        ...selectors,
        agentReason: "Read synthetic URLs",
      });
      assertOnlyUrls(result, expected as string[]);
      expect(runner).toHaveBeenCalledExactlyOnceWith(
        [
          "item",
          "view",
          "--share-id",
          "synthetic-share",
          "--item-id",
          "synthetic-item",
          "--output",
          "json",
        ],
        undefined,
        { agentReason: "Read synthetic URLs" },
      );
    },
  );

  it.each([
    { uri: "pass://synthetic-share/synthetic-item" },
    { vaultName: "synthetic-vault", itemTitle: "synthetic-login" },
  ])("supports item URIs and named selectors (%j)", async (input) => {
    const runner = makeRunner({ stdout: JSON.stringify(fixture({})), stderr: "" });
    assertOnlyUrls(await listItemUrlsHandler(runner, input), []);
    const args = runner.mock.calls[0][0];
    expect(args).not.toContain("--field");
    if ("uri" in input) expect(args).toEqual(["item", "view", "--output", "json", "--", input.uri]);
    else
      expect(args).toEqual([
        "item",
        "view",
        "--vault-name",
        input.vaultName,
        "--item-title",
        input.itemTitle,
        "--output",
        "json",
      ]);
  });

  it.each([
    SECRET,
    "null",
    "[]",
    "{}",
    JSON.stringify({ Login: {} }),
    JSON.stringify({ item: { content: { content: { Note: {} } } } }),
    JSON.stringify({ item: { content: { content: { Login: {}, Note: {} } } } }),
    ...[
      null,
      { urls: null },
      { urls: SECRET },
      { urls: [null] },
      { autofill_urls: null },
      { autofill_urls: SECRET },
      { autofill_urls: [null] },
      { autofill_urls: [{}] },
      { autofill_urls: [{ url: null }] },
      { autofill_urls: [{ url: 1 }] },
    ].map((login) => JSON.stringify(fixture(login))),
  ])("fails closed for unsupported or malformed CLI data (%s)", async (stdout) => {
    const runner = makeRunner({ stdout, stderr: "" });
    await expect(listItemUrlsHandler(runner, selectors)).rejects.toThrow(
      "Expected a login item with valid URL lists from the Proton Pass CLI.",
    );
  });

  it.each([
    {},
    { shareId: "s" },
    { itemId: "i" },
    { ...selectors, vaultName: "v" },
    { ...selectors, itemTitle: "t" },
    { uri: "pass://s/i", shareId: "s" },
    { uri: "pass://s/i/password" },
    { uri: "pass://s/i/" },
    { uri: "pass://s/i?q=1" },
    { uri: "pass://s/i#password" },
    { uri: "pass://s/i%2Fpassword" },
    { uri: "http://s/i" },
    { ...selectors, field: "password" },
    { ...selectors, output: "human" },
    { ...selectors, agentReason: " " },
  ])("rejects invalid or broader selectors before dispatch (%j)", async (input) => {
    const runner = makeRunner();
    await expect(listItemUrlsHandler(runner, input as any)).rejects.toThrow();
    expect(runner).not.toHaveBeenCalled();
  });

  it("publishes a minimal MCP contract and filters the full item before returning it", async () => {
    process.env.ALLOW_WRITE = "0";
    const runner = makeRunner({
      stdout: JSON.stringify(
        fixture({ urls: ["https://example.com"], password: SECRET, totp_uri: SECRET }),
      ),
      stderr: "",
    });
    const server = createServer({ runPassCli: runner });
    const client = new Client({ name: "url-projection-test", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const tool = (await client.listTools()).tools.find(
        (entry) => entry.name === "list_item_urls",
      );
      expect(tool?.inputSchema.additionalProperties).toBe(false);
      expect(tool?.inputSchema.properties).not.toHaveProperty("field");
      expect(tool?.inputSchema.properties).not.toHaveProperty("output");
      expect(Object.keys(tool?.outputSchema?.properties ?? {})).toEqual(["urls"]);
      const result = await client.callTool({ name: "list_item_urls", arguments: selectors });
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toEqual({ urls: ["https://example.com"] });
      expect(JSON.stringify(result)).not.toContain(SECRET);
      runner.mockResolvedValue({ stdout: SECRET, stderr: "" });
      const bad = await client.callTool({ name: "list_item_urls", arguments: selectors });
      expect(bad.isError).toBe(true);
      expect(JSON.stringify(bad)).not.toContain(SECRET);
    } finally {
      await client.close();
      await server.close();
    }
  });
});

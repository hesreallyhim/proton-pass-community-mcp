import { afterEach, describe, expect, it } from "vitest";

import {
  createCustomItemHandler,
  createIdentityItemHandler,
  createLoginItemFromTemplateHandler,
} from "../../src/server.js";
import { getItemCreateTemplateSnapshot } from "../../src/resources/item-create-templates.js";
import {
  customItemTemplateSchema,
  identityItemTemplateSchema,
  loginItemTemplateSchema,
} from "../../src/tools/item/schemas-create.js";
import { injectHandler, injectInputSchema } from "../../src/tools/contents.js";
import { makeRunner, restoreProcessEnvAndMocks } from "./test-support.js";

afterEach(restoreProcessEnvAndMocks);

const templateTools = [
  { type: "login", schema: loginItemTemplateSchema, handler: createLoginItemFromTemplateHandler },
  { type: "custom", schema: customItemTemplateSchema, handler: createCustomItemHandler },
  { type: "identity", schema: identityItemTemplateSchema, handler: createIdentityItemHandler },
] as const;

describe("CLI creation template compatibility", () => {
  it.each(templateTools)("accepts current and minimal $type templates", ({ type, schema }) => {
    const snapshot = getItemCreateTemplateSnapshot();
    expect(snapshot.pass_cli_version).toContain("2.8.2");
    expect(schema.parse(snapshot.templates[type])).toEqual(snapshot.templates[type]);
    expect(schema.parse({ title: "Synthetic item" })).toEqual({ title: "Synthetic item" });
    expect(schema.parse({ title: "Synthetic item", extra_fields: [] }).extra_fields).toEqual([]);
  });

  it.each(templateTools)(
    "forwards $type extra fields through stdin unchanged",
    async ({ type, schema, handler }) => {
      process.env.ALLOW_WRITE = "1";
      const runner = makeRunner({ stdout: "created", stderr: "" });
      const template = schema.parse({
        title: "Synthetic item",
        extra_fields: [
          { kind: "text", title: "" },
          { kind: "hidden", title: "Synthetic recovery key", value: "synthetic-secret" },
          { kind: "totp", title: "Synthetic TOTP", value: "" },
        ],
      });

      await handler(runner, { template, confirm: true });

      expect(runner).toHaveBeenCalledExactlyOnceWith(
        ["item", "create", type, "--from-template", "-"],
        JSON.stringify(template),
      );
      expect(runner.mock.calls[0][0].join(" ")).not.toContain("synthetic-secret");
      expect(JSON.parse(runner.mock.calls[0][1]!).extra_fields[0]).not.toHaveProperty("value");
    },
  );

  it.each(templateTools)("rejects invalid $type extra fields and unknown keys", ({ schema }) => {
    const invalidTemplates = [
      { title: "Synthetic item", unknown: true },
      { title: "Synthetic item", extra_fields: null },
      ...[
        { kind: "timestamp", title: "Date", value: "1730000000" },
        { kind: "unknown", title: "Unknown" },
        { kind: "hidden" },
        { kind: "text", title: "Value", value: null },
        { kind: "text", title: "Unknown key", unknown: true },
        { kind: "text", title: "x".repeat(256) },
        { kind: "text", title: "Too long", value: "x".repeat(10001) },
      ].map((field) => ({ title: "Synthetic item", extra_fields: [field] })),
    ];
    for (const template of invalidTemplates) {
      expect(schema.safeParse(template).success).toBe(false);
    }
  });

  it("retains timestamps in custom sections alongside extra fields", () => {
    const template = {
      title: "Synthetic custom item",
      sections: [
        {
          section_name: "Dates",
          fields: [{ field_name: "Date", field_type: "timestamp", value: "1730000000" }],
        },
      ],
      extra_fields: [{ kind: "hidden", title: "Synthetic key" }],
    };
    expect(customItemTemplateSchema.parse(template)).toEqual(template);
  });

  it("includes extra fields in all six resource examples", () => {
    const templates = getItemCreateTemplateSnapshot().templates;
    expect(Object.keys(templates).sort()).toEqual([
      "credit-card",
      "custom",
      "identity",
      "login",
      "note",
      "wifi",
    ]);
    for (const template of Object.values(templates)) {
      expect(template).toHaveProperty("extra_fields", []);
    }
  });
});

describe("CLI inject mode compatibility", () => {
  it.each(["000", "600", "0600", "777", "0777"])("forwards supported mode %s", async (fileMode) => {
    process.env.ALLOW_WRITE = "1";
    const runner = makeRunner({ stdout: "written", stderr: "" });
    const input = injectInputSchema.parse({
      inFile: "synthetic.env",
      outFile: "synthetic-output.env",
      fileMode,
      confirm: true,
    });
    await injectHandler(runner, input);
    expect(runner).toHaveBeenCalledExactlyOnceWith([
      "inject",
      "--in-file",
      "synthetic.env",
      "--out-file",
      "synthetic-output.env",
      "--file-mode",
      fileMode.startsWith("0") ? fileMode : `0${fileMode}`,
    ]);
  });

  it.each(["4755", "1777", "1000", "888", "0o600", "60", "00000", "-600"])(
    "rejects unsupported mode %s",
    (fileMode) => {
      expect(
        injectInputSchema.safeParse({
          inFile: "synthetic.env",
          outFile: "synthetic-output.env",
          fileMode,
          confirm: true,
        }).success,
      ).toBe(false);
    },
  );
});

import { afterEach, describe, expect, it } from "vitest";

import { updateItemHandler } from "../../src/tools/item/handlers-mutate.js";
import { updateItemInputSchema } from "../../src/tools/item/schemas-mutate.js";
import { makeRunner, restoreProcessEnvAndMocks } from "./test-support.js";

afterEach(restoreProcessEnvAndMocks);

const baseInput = {
  shareId: "synthetic-share",
  itemId: "synthetic-item",
  fields: ["syntheticKey=synthetic-value", "syntheticBackup=synthetic-backup"],
  agentReason: "Update synthetic fixture fields for this test",
  confirm: true,
};

describe("typed custom-field updates", () => {
  it.each(["text", "hidden", "totp"] as const)(
    "forwards one %s type for all newly created fields in the call",
    async (fieldType) => {
      process.env.ALLOW_WRITE = "1";
      const runner = makeRunner({ stdout: "Updated fields", stderr: "Update complete" });
      const input = updateItemInputSchema.parse({ ...baseInput, fieldType });

      const result = await updateItemHandler(runner, input);

      expect(runner).toHaveBeenCalledExactlyOnceWith(
        [
          "item",
          "update",
          "--share-id",
          "synthetic-share",
          "--item-id",
          "synthetic-item",
          "--field",
          "syntheticKey=synthetic-value",
          "--field",
          "syntheticBackup=synthetic-backup",
          "--field-type",
          fieldType,
        ],
        undefined,
        { agentReason: baseInput.agentReason },
      );
      expect(result).toEqual({
        content: [{ type: "text", text: "Updated fields\nUpdate complete" }],
      });
    },
  );

  it("preserves the existing argv when the caller omits a field type", async () => {
    process.env.ALLOW_WRITE = "1";
    const runner = makeRunner();
    const input = updateItemInputSchema.parse(baseInput);
    expect(input).not.toHaveProperty("fieldType");

    await updateItemHandler(runner, input);

    expect(runner).toHaveBeenCalledExactlyOnceWith(
      [
        "item",
        "update",
        "--share-id",
        "synthetic-share",
        "--item-id",
        "synthetic-item",
        "--field",
        "syntheticKey=synthetic-value",
        "--field",
        "syntheticBackup=synthetic-backup",
      ],
      undefined,
      { agentReason: baseInput.agentReason },
    );
  });

  it.each(["timestamp", "Hidden", "", "--output", null, 0, {}])(
    "rejects invalid field type %j in schema and direct handler before dispatch",
    async (fieldType) => {
      process.env.ALLOW_WRITE = "1";
      const runner = makeRunner();
      const input = { ...baseInput, fieldType };
      expect(updateItemInputSchema.safeParse(input).success).toBe(false);
      await expect(updateItemHandler(runner, input as any)).rejects.toThrow();
      expect(runner).not.toHaveBeenCalled();
    },
  );

  it("retains both write gates when a field type is supplied", async () => {
    const runner = makeRunner();
    const input = { ...baseInput, fieldType: "hidden" as const };
    delete process.env.ALLOW_WRITE;
    await expect(updateItemHandler(runner, input)).rejects.toThrow("ALLOW_WRITE");
    process.env.ALLOW_WRITE = "1";
    await expect(updateItemHandler(runner, { ...input, confirm: false })).rejects.toThrow(
      "explicit confirmation",
    );
    expect(runner).not.toHaveBeenCalled();
  });

  it.each([undefined, " \n\t", "🧪".repeat(301)])(
    "retains required reason validation for typed updates (%j)",
    async (agentReason) => {
      process.env.ALLOW_WRITE = "1";
      const runner = makeRunner();
      const input = { ...baseInput, fieldType: "hidden" as const, agentReason };
      expect(updateItemInputSchema.safeParse(input).success).toBe(false);
      await expect(updateItemHandler(runner, input as any)).rejects.toThrow();
      expect(runner).not.toHaveBeenCalled();
    },
  );
});

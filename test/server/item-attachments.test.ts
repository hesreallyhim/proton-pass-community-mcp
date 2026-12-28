import { afterEach, describe, expect, it, vi } from "vitest";

import { createRunPassCli } from "../../src/pass-cli/runner.js";
import {
  listItemAttachmentsHandler,
  uploadItemAttachmentHandler,
} from "../../src/tools/item/handlers-attachments.js";
import {
  listItemAttachmentsInputSchema,
  uploadItemAttachmentInputSchema,
} from "../../src/tools/item/schemas-attachments.js";
import { makeRunner, restoreProcessEnvAndMocks } from "./test-support.js";

afterEach(() => {
  vi.unstubAllEnvs();
  restoreProcessEnvAndMocks();
});

const itemTarget = { itemId: "synthetic-item" };
const emptyList = { stdout: '{"attachments":[]}', stderr: "" };
const invalidTargets = [
  {},
  { itemId: "synthetic-item", itemTitle: "Synthetic item" },
  { ...itemTarget, shareId: "synthetic-share", vaultName: "Synthetic vault" },
  { itemId: "" },
  { itemTitle: "" },
  { ...itemTarget, shareId: "" },
  { ...itemTarget, vaultName: "" },
];

describe("item attachment listing", () => {
  it("returns only attachment metadata from the CLI envelope", async () => {
    const runner = makeRunner({
      stdout: JSON.stringify({
        attachments: [
          { id: "synthetic-attachment", name: "Empty file", size: 0, content: "must-not-echo" },
          { id: "synthetic-second", name: "", size: 123, download_url: "must-not-echo" },
        ],
        secret: "must-not-echo",
      }),
      stderr: "",
    });
    const result = await listItemAttachmentsHandler(runner, itemTarget);
    const expected = {
      attachments: [
        { id: "synthetic-attachment", name: "Empty file", size: 0 },
        { id: "synthetic-second", name: "", size: 123 },
      ],
    };

    expect(result.structuredContent).toEqual(expected);
    expect(JSON.parse(result.content[0].text)).toEqual(expected);
    expect(JSON.stringify(result)).not.toContain("must-not-echo");
  });

  it.each([
    { target: itemTarget, args: ["--item-id", "synthetic-item"] },
    {
      target: { shareId: "synthetic-share", itemId: "synthetic-item" },
      args: ["--share-id", "synthetic-share", "--item-id", "synthetic-item"],
    },
    {
      target: { vaultName: "Synthetic vault", itemTitle: "Synthetic item" },
      args: ["--vault-name", "Synthetic vault", "--item-title", "Synthetic item"],
    },
  ])("lists an item with optional scope: $target", async ({ target, args }) => {
    vi.stubEnv("ALLOW_WRITE", "0");
    const runner = makeRunner(emptyList);
    const result = await listItemAttachmentsHandler(runner, target);

    expect(result.structuredContent).toEqual({ attachments: [] });
    expect(runner).toHaveBeenCalledWith([
      "item",
      "attachment",
      "list",
      ...args,
      "--output",
      "json",
    ]);
  });

  it.each([
    { label: "malformed JSON", stdout: "must-not-echo" },
    { label: "missing envelope", stdout: '{"unexpected":"must-not-echo"}' },
    { label: "bare array", stdout: "[]" },
    { label: "null list", stdout: '{"attachments":null}' },
    { label: "null entry", stdout: '{"attachments":[null]}' },
    { label: "empty ID", entry: { id: "", name: "must-not-echo", size: 1 } },
    { label: "missing name", entry: { id: "must-not-echo", size: 1 } },
    { label: "missing size", entry: { id: "must-not-echo", name: "file" } },
    { label: "string size", entry: { id: "must-not-echo", name: "file", size: "1" } },
    { label: "negative size", entry: { id: "must-not-echo", name: "file", size: -1 } },
    { label: "fractional size", entry: { id: "must-not-echo", name: "file", size: 1.5 } },
    {
      label: "unsafe integer size",
      entry: { id: "must-not-echo", name: "file", size: Number.MAX_SAFE_INTEGER + 1 },
    },
  ])("rejects $label without echoing upstream output", async ({ stdout, entry }) => {
    const runner = makeRunner({
      stdout: stdout ?? JSON.stringify({ attachments: [entry] }),
      stderr: "",
    });
    await expect(listItemAttachmentsHandler(runner, itemTarget)).rejects.toThrow(
      /^Unexpected pass-cli attachment list output\.$/,
    );
  });

  it.each(invalidTargets)("rejects invalid selectors before dispatch: %j", async (target) => {
    const runner = makeRunner(emptyList);
    expect(listItemAttachmentsInputSchema.safeParse(target).success).toBe(false);
    await expect(listItemAttachmentsHandler(runner, target as never)).rejects.toThrow();
    expect(runner).not.toHaveBeenCalled();
  });

  it("forwards an explicit list reason outside arguments", async () => {
    const runner = makeRunner(emptyList);
    const agentReason = "Read attachment metadata for the requested item";
    await listItemAttachmentsHandler(runner, { ...itemTarget, agentReason });

    expect(runner).toHaveBeenCalledWith(
      ["item", "attachment", "list", "--item-id", "synthetic-item", "--output", "json"],
      undefined,
      { agentReason },
    );
  });
});

describe("item attachment upload", () => {
  it.each([
    { allowWrite: "0", confirm: true, message: "Write operations are disabled" },
    { allowWrite: "1", confirm: false, message: "requires explicit confirmation" },
    { allowWrite: "1", confirm: undefined, message: "requires explicit confirmation" },
  ])(
    "requires both write gates: $allowWrite / $confirm",
    async ({ allowWrite, confirm, message }) => {
      vi.stubEnv("ALLOW_WRITE", allowWrite);
      const runner = makeRunner();
      await expect(
        uploadItemAttachmentHandler(runner, { ...itemTarget, filePath: "fixture.txt", confirm }),
      ).rejects.toThrow(message);
      expect(runner).not.toHaveBeenCalled();
    },
  );

  it.each(["fixtures/file with spaces.txt", "-literal-file.txt"])(
    "forwards the local file path literally: %s",
    async (filePath) => {
      vi.stubEnv("ALLOW_WRITE", "1");
      const runner = makeRunner({
        stdout: " Attachment uploaded: synthetic-attachment\n",
        stderr: "notice\n",
      });
      const result = await uploadItemAttachmentHandler(runner, {
        ...itemTarget,
        filePath,
        confirm: true,
      });

      expect(runner).toHaveBeenCalledWith([
        "item",
        "attachment",
        "upload",
        "--item-id",
        "synthetic-item",
        "--file",
        filePath,
      ]);
      expect(result).toEqual({
        content: [{ type: "text", text: "Attachment uploaded: synthetic-attachment\n\nnotice" }],
      });
    },
  );

  it.each([1, 4294967295])(
    "forwards optional upload settings at concurrency %i",
    async (concurrency) => {
      vi.stubEnv("ALLOW_WRITE", "1");
      const runner = makeRunner();
      await uploadItemAttachmentHandler(runner, {
        vaultName: "Synthetic vault",
        itemTitle: "Synthetic item",
        filePath: "fixture.txt",
        name: "-attachment name",
        concurrency,
        confirm: true,
      });

      expect(runner).toHaveBeenCalledWith([
        "item",
        "attachment",
        "upload",
        "--vault-name",
        "Synthetic vault",
        "--item-title",
        "Synthetic item",
        "--file",
        "fixture.txt",
        "--name",
        "-attachment name",
        "--concurrency",
        String(concurrency),
      ]);
    },
  );

  it.each([
    ...invalidTargets,
    { ...itemTarget, filePath: "" },
    { ...itemTarget, filePath: "x".repeat(4097) },
    { ...itemTarget, name: "" },
    { ...itemTarget, name: "x".repeat(256) },
    ...[0, -1, 1.5, 4294967296, Number.MAX_SAFE_INTEGER + 1].map((concurrency) => ({
      ...itemTarget,
      concurrency,
    })),
  ])("rejects invalid upload input before dispatch: %j", async (input) => {
    vi.stubEnv("ALLOW_WRITE", "1");
    const runner = makeRunner();
    const args = { filePath: "fixture.txt", confirm: true, ...input };
    expect(uploadItemAttachmentInputSchema.safeParse(args).success).toBe(false);
    await expect(uploadItemAttachmentHandler(runner, args as never)).rejects.toThrow();
    expect(runner).not.toHaveBeenCalled();
  });
});

describe("attachment agent reasons", () => {
  it.each(["", " \n\t", "😀".repeat(301)])(
    "rejects invalid reasons before list or upload: %j",
    async (agentReason) => {
      vi.stubEnv("ALLOW_WRITE", "1");
      const runner = makeRunner(emptyList);
      const target = { ...itemTarget, agentReason };
      const upload = { ...target, filePath: "fixture.txt", confirm: true };

      expect(listItemAttachmentsInputSchema.safeParse(target).success).toBe(false);
      expect(uploadItemAttachmentInputSchema.safeParse(upload).success).toBe(false);
      await expect(listItemAttachmentsHandler(runner, target)).rejects.toThrow("agentReason");
      await expect(uploadItemAttachmentHandler(runner, upload)).rejects.toThrow("agentReason");
      expect(runner).not.toHaveBeenCalled();
    },
  );

  it("preserves inherited reasons when omitted from list and upload", async () => {
    vi.stubEnv("ALLOW_WRITE", "1");
    vi.stubEnv("PROTON_PASS_AGENT_REASON", "Inherited attachment purpose");
    const execImpl = vi.fn().mockResolvedValue(emptyList);
    const runner = createRunPassCli(execImpl);

    await listItemAttachmentsHandler(runner, itemTarget);
    await uploadItemAttachmentHandler(runner, {
      ...itemTarget,
      filePath: "fixture.txt",
      confirm: true,
    });
    expect(execImpl).toHaveBeenCalledTimes(2);
    for (const [, args, options] of execImpl.mock.calls) {
      expect(options.env.PROTON_PASS_AGENT_REASON).toBe("Inherited attachment purpose");
      expect(args).not.toContain("Inherited attachment purpose");
    }
    expect(process.env.PROTON_PASS_AGENT_REASON).toBe("Inherited attachment purpose");
  });
});

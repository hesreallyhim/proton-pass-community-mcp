import { z } from "zod";

import { asTextContent, asWriteResult } from "../../pass-cli/output.js";
import type { PassCliRunner } from "../../pass-cli/runner.js";
import { invokeWithAgentReason } from "../shared/agent-reason.js";
import { requireWriteGate } from "../shared/write-gate.js";
import { appendOptionalScopeArgs, appendRequiredItemSelectorArgs } from "./handler-helpers.js";
import {
  listItemAttachmentsInputSchema,
  uploadItemAttachmentInputSchema,
  type ListItemAttachmentsInput,
  type UploadItemAttachmentInput,
} from "./schemas-attachments.js";

const attachmentListOutputSchema = z.object({
  attachments: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string(),
      size: z.number().int().nonnegative(),
    }),
  ),
});

function attachmentArgs(command: "list" | "upload", input: ListItemAttachmentsInput): string[] {
  const args: string[] = ["item", "attachment", command];
  appendOptionalScopeArgs(args, input.shareId, input.vaultName);
  appendRequiredItemSelectorArgs(args, input.itemId, input.itemTitle);
  return args;
}

function parseAttachmentList(stdout: string) {
  try {
    return attachmentListOutputSchema.parse(JSON.parse(stdout));
  } catch {
    throw new Error("Unexpected pass-cli attachment list output.");
  }
}

export async function listItemAttachmentsHandler(
  passCli: PassCliRunner,
  input: ListItemAttachmentsInput,
) {
  const parsed = listItemAttachmentsInputSchema.parse(input);
  const args = attachmentArgs("list", parsed);
  args.push("--output", "json");
  const { stdout } = await invokeWithAgentReason(passCli, args, parsed.agentReason);
  const structuredContent = parseAttachmentList(stdout);
  return { ...asTextContent(JSON.stringify(structuredContent, null, 2)), structuredContent };
}

export async function uploadItemAttachmentHandler(
  passCli: PassCliRunner,
  input: UploadItemAttachmentInput,
) {
  requireWriteGate(input.confirm);
  const parsed = uploadItemAttachmentInputSchema.parse(input);
  const args = attachmentArgs("upload", parsed);
  args.push("--file", parsed.filePath);
  if (parsed.name !== undefined) args.push("--name", parsed.name);
  if (parsed.concurrency !== undefined) args.push("--concurrency", String(parsed.concurrency));
  const { stdout, stderr } = await invokeWithAgentReason(passCli, args, parsed.agentReason);
  return asWriteResult(stdout, stderr);
}

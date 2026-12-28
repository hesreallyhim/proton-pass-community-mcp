import { asWriteResult } from "../../pass-cli/output.js";
import type { PassCliRunner } from "../../pass-cli/runner.js";
import { agentReasonInput, invokeWithAgentReason } from "../shared/agent-reason.js";
import { appendOptionalScopeArgs, appendRequiredItemSelectorArgs } from "./handler-helpers.js";
import type {
  DeleteItemInput,
  DownloadItemAttachmentInput,
  MoveItemInput,
  TrashItemInput,
  UntrashItemInput,
  UpdateItemInput,
} from "./schemas-mutate.js";
import { requireWriteGate } from "../shared/write-gate.js";
import { updateItemInputSchema } from "./schemas-mutate.js";

export async function moveItemHandler(passCli: PassCliRunner, input: MoveItemInput) {
  requireWriteGate(input.confirm);

  const hasFromShareId = Boolean(input.fromShareId);
  const hasFromVaultName = Boolean(input.fromVaultName);
  if (hasFromShareId === hasFromVaultName) {
    throw new Error("Provide exactly one of fromShareId or fromVaultName.");
  }

  const hasToShareId = Boolean(input.toShareId);
  const hasToVaultName = Boolean(input.toVaultName);
  if (hasToShareId === hasToVaultName) {
    throw new Error("Provide exactly one of toShareId or toVaultName.");
  }

  const hasItemId = Boolean(input.itemId);
  const hasItemTitle = Boolean(input.itemTitle);
  if (hasItemId === hasItemTitle) {
    throw new Error("Provide exactly one of itemId or itemTitle.");
  }

  const args = ["item", "move"];
  if (input.fromShareId) args.push("--from-share-id", input.fromShareId);
  else args.push("--from-vault-name", input.fromVaultName!);

  if (input.itemId) args.push("--item-id", input.itemId);
  else args.push("--item-title", input.itemTitle!);

  if (input.toShareId) args.push("--to-share-id", input.toShareId);
  else args.push("--to-vault-name", input.toVaultName!);

  const { stdout, stderr } = await invokeWithAgentReason(passCli, args, input.agentReason);
  return asWriteResult(stdout, stderr);
}

export async function updateItemHandler(
  passCli: PassCliRunner,
  {
    shareId,
    vaultName,
    itemId,
    itemTitle,
    fields,
    fieldType,
    confirm,
    agentReason,
  }: UpdateItemInput,
) {
  requireWriteGate(confirm);

  const args: string[] = ["item", "update"];
  appendOptionalScopeArgs(args, shareId, vaultName);
  appendRequiredItemSelectorArgs(args, itemId, itemTitle);
  for (const field of fields) args.push("--field", field);
  const validatedFieldType = updateItemInputSchema.shape.fieldType.parse(fieldType);
  if (validatedFieldType) args.push("--field-type", validatedFieldType);

  const { stdout, stderr } = await invokeWithAgentReason(
    passCli,
    args,
    agentReasonInput.parse(agentReason),
  );
  return asWriteResult(stdout, stderr);
}

export async function trashItemHandler(
  passCli: PassCliRunner,
  { shareId, vaultName, itemId, itemTitle, confirm, agentReason }: TrashItemInput,
) {
  requireWriteGate(confirm);

  const args: string[] = ["item", "trash"];
  appendOptionalScopeArgs(args, shareId, vaultName);
  appendRequiredItemSelectorArgs(args, itemId, itemTitle);

  const { stdout, stderr } = await invokeWithAgentReason(
    passCli,
    args,
    agentReasonInput.parse(agentReason),
  );
  return asWriteResult(stdout, stderr);
}

export async function untrashItemHandler(
  passCli: PassCliRunner,
  { shareId, vaultName, itemId, itemTitle, confirm, agentReason }: UntrashItemInput,
) {
  requireWriteGate(confirm);

  const args: string[] = ["item", "untrash"];
  appendOptionalScopeArgs(args, shareId, vaultName);
  appendRequiredItemSelectorArgs(args, itemId, itemTitle);

  const { stdout, stderr } = await invokeWithAgentReason(
    passCli,
    args,
    agentReasonInput.parse(agentReason),
  );
  return asWriteResult(stdout, stderr);
}

export async function downloadItemAttachmentHandler(
  passCli: PassCliRunner,
  { shareId, itemId, attachmentId, outputPath, confirm }: DownloadItemAttachmentInput,
) {
  requireWriteGate(confirm);
  const { stdout, stderr } = await passCli([
    "item",
    "attachment",
    "download",
    "--share-id",
    shareId,
    "--item-id",
    itemId,
    "--attachment-id",
    attachmentId,
    "--output",
    outputPath,
  ]);
  return asWriteResult(stdout, stderr);
}

export async function deleteItemHandler(
  passCli: PassCliRunner,
  { shareId, itemId, confirm, agentReason }: DeleteItemInput,
) {
  requireWriteGate(confirm);

  const { stdout, stderr } = await invokeWithAgentReason(
    passCli,
    ["item", "delete", "--share-id", shareId, "--item-id", itemId],
    agentReason,
  );
  return asWriteResult(stdout, stderr);
}

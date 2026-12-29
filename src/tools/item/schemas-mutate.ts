import { z } from "zod";

import { agentReasonInput } from "../shared/agent-reason.js";
import { confirmInput } from "../shared/schema-fragments.js";

export const moveItemInputSchema = z
  .object({
    agentReason: agentReasonInput.optional(),
    fromShareId: z.string().max(100).optional().describe("Source share ID"),
    fromVaultName: z.string().max(255).optional().describe("Source vault name"),
    toShareId: z.string().max(100).optional().describe("Destination share ID"),
    toVaultName: z.string().max(255).optional().describe("Destination vault name"),
    itemId: z.string().max(100).optional().describe("Item ID to move"),
    itemTitle: z.string().max(255).optional().describe("Item title to move"),
    confirm: confirmInput,
  })
  .refine((input) => Boolean(input.fromShareId) !== Boolean(input.fromVaultName), {
    message: "Provide exactly one of fromShareId or fromVaultName.",
  })
  .refine((input) => Boolean(input.toShareId) !== Boolean(input.toVaultName), {
    message: "Provide exactly one of toShareId or toVaultName.",
  })
  .refine((input) => Boolean(input.itemId) !== Boolean(input.itemTitle), {
    message: "Provide exactly one of itemId or itemTitle.",
  });

export const updateItemInputSchema = z
  .object({
    agentReason: agentReasonInput.describe("Audit reason required before updating"),
    shareId: z.string().max(100).optional().describe("Share ID containing the item"),
    vaultName: z.string().max(255).optional().describe("Vault name containing the item"),
    itemId: z.string().max(100).optional().describe("Item ID to update"),
    itemTitle: z.string().max(255).optional().describe("Item title to update"),
    fields: z
      .array(
        z
          .string()
          .max(1024)
          .describe(
            "Assignment split at the first '='; subsequent '=' characters remain in the value",
          ),
      )
      .min(1)
      .describe(
        "key=value assignments. Common built-ins: title, note. Login built-ins: email, username, password, urls. Example: ['username=example-user', 'urls=https://example.com']. Use plural urls, not url. Comma-separated URLs are added without removing existing URLs; urls= does not clear them. An extracted urls read can omit migrated URLs; full JSON includes item.content.content.Login.autofill_urls[].url and other item contents. Existing custom fields with the same name take precedence over login built-ins; unknown names create custom fields.",
      )
      .meta({ examples: [["username=example-user", "urls=https://example.com"]] }),
    fieldType: z
      .enum(["text", "hidden", "totp"])
      .optional()
      .describe(
        "Type for all custom fields newly created by this call; defaults to text. Existing fields retain their type.",
      ),
    confirm: confirmInput,
  })
  .refine((input) => !(input.shareId && input.vaultName), {
    message: "Provide only one of shareId or vaultName.",
  })
  .refine((input) => Boolean(input.itemId) !== Boolean(input.itemTitle), {
    message: "Provide exactly one of itemId or itemTitle.",
  });

export const trashItemInputSchema = z
  .object({
    agentReason: agentReasonInput.describe("Audit reason required before trashing"),
    shareId: z.string().max(100).optional().describe("Share ID containing the item"),
    vaultName: z.string().max(255).optional().describe("Vault name containing the item"),
    itemId: z.string().max(100).optional().describe("Item ID to trash"),
    itemTitle: z.string().max(255).optional().describe("Item title to trash"),
    confirm: confirmInput,
  })
  .refine((input) => !(input.shareId && input.vaultName), {
    message: "Provide only one of shareId or vaultName.",
  })
  .refine((input) => Boolean(input.itemId) !== Boolean(input.itemTitle), {
    message: "Provide exactly one of itemId or itemTitle.",
  });

export const untrashItemInputSchema = z
  .object({
    agentReason: agentReasonInput.describe("Audit reason required before restoring"),
    shareId: z.string().max(100).optional().describe("Share ID containing the item"),
    vaultName: z.string().max(255).optional().describe("Vault name containing the item"),
    itemId: z.string().max(100).optional().describe("Item ID to restore"),
    itemTitle: z.string().max(255).optional().describe("Item title to restore"),
    confirm: confirmInput,
  })
  .refine((input) => !(input.shareId && input.vaultName), {
    message: "Provide only one of shareId or vaultName.",
  })
  .refine((input) => Boolean(input.itemId) !== Boolean(input.itemTitle), {
    message: "Provide exactly one of itemId or itemTitle.",
  });

export const downloadItemAttachmentInputSchema = z.object({
  confirm: confirmInput,
  shareId: z.string().max(100).describe("Share ID containing the item"),
  itemId: z.string().max(100).describe("Item ID containing the attachment"),
  attachmentId: z.string().max(100).describe("Attachment ID to download"),
  outputPath: z.string().min(1).max(4096).describe("Output path for downloaded attachment"),
});

export const deleteItemInputSchema = z.object({
  agentReason: agentReasonInput.optional(),
  shareId: z.string().max(100).describe("Share ID containing the item to delete"),
  itemId: z.string().max(100).describe("Item ID to delete"),
  confirm: confirmInput,
});

export type MoveItemInput = z.infer<typeof moveItemInputSchema>;
export type UpdateItemInput = z.infer<typeof updateItemInputSchema>;
export type TrashItemInput = z.infer<typeof trashItemInputSchema>;
export type UntrashItemInput = z.infer<typeof untrashItemInputSchema>;
export type DownloadItemAttachmentInput = z.infer<typeof downloadItemAttachmentInputSchema>;
export type DeleteItemInput = z.infer<typeof deleteItemInputSchema>;

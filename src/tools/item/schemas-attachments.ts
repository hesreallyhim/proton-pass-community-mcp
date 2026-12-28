import { z } from "zod";

import { agentReasonInput } from "../shared/agent-reason.js";
import { confirmInput } from "../shared/schema-fragments.js";

const attachmentTargetSchema = z
  .object({
    shareId: z.string().min(1).max(100).optional().describe("Share ID containing the item"),
    vaultName: z.string().min(1).max(255).optional().describe("Vault name containing the item"),
    itemId: z.string().min(1).max(100).optional().describe("Item ID"),
    itemTitle: z.string().min(1).max(255).optional().describe("Item title"),
    agentReason: agentReasonInput.optional(),
  })
  .refine((input) => !(input.shareId && input.vaultName), {
    message: "Provide only one of shareId or vaultName.",
  })
  .refine((input) => Boolean(input.itemId) !== Boolean(input.itemTitle), {
    message: "Provide exactly one of itemId or itemTitle.",
  });

export const listItemAttachmentsInputSchema = attachmentTargetSchema;

export const uploadItemAttachmentInputSchema = attachmentTargetSchema.safeExtend({
  filePath: z
    .string()
    .min(1)
    .max(4096)
    .describe("Local file path on the server host to upload into Proton Pass"),
  name: z
    .string()
    .min(1)
    .max(255)
    .optional()
    .describe("Attachment name; defaults to the file name"),
  concurrency: z
    .number()
    .int()
    .min(1)
    .max(4294967295)
    .optional()
    .describe("Maximum parallel upload chunks; defaults to 4 upstream"),
  confirm: confirmInput,
});

export type ListItemAttachmentsInput = z.infer<typeof listItemAttachmentsInputSchema>;
export type UploadItemAttachmentInput = z.infer<typeof uploadItemAttachmentInputSchema>;

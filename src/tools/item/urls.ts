import { z } from "zod";

import type { PassCliRunner } from "../../pass-cli/runner.js";
import { invokeWithAgentReason } from "../shared/agent-reason.js";
import { buildViewLikeArgs } from "./handler-helpers.js";
import { viewItemInputSchema } from "./schemas-view.js";

export const listItemUrlsInputSchema = viewItemInputSchema
  .omit({ field: true, output: true })
  .extend({
    uri: z
      .string()
      .max(1024)
      .regex(/^pass:\/\/[^\s/?#%]+\/[^\s/?#%]+$/)
      .optional()
      .describe("Item URI without a field suffix: pass://<shareId>/<itemId>"),
  })
  .strict()
  .refine(
    (input) => !input.uri || !(input.shareId || input.vaultName || input.itemId || input.itemTitle),
    {
      message: "Provide uri or selectors, not both.",
    },
  )
  .refine(
    (input) =>
      Boolean(input.uri) ||
      (Boolean(input.shareId) !== Boolean(input.vaultName) &&
        Boolean(input.itemId) !== Boolean(input.itemTitle)),
    { message: "Provide uri or exactly one vault/share selector and one item selector." },
  );

export const listItemUrlsOutputSchema = z.object({ urls: z.array(z.string()) });
export type ListItemUrlsInput = z.infer<typeof listItemUrlsInputSchema>;

const loginUrlsSchema = z.object({
  item: z.object({
    content: z.object({
      content: z
        .object({
          Login: z.object({
            urls: z.array(z.string()).default([]),
            autofill_urls: z.array(z.object({ url: z.string() })).default([]),
          }),
        })
        .strict(),
    }),
  }),
});

function projectUrls(stdout: string): string[] {
  try {
    const login = loginUrlsSchema.parse(JSON.parse(stdout)).item.content.content.Login;
    return [...new Set([...login.urls, ...login.autofill_urls.map((entry) => entry.url)])];
  } catch {
    throw new Error("Expected a login item with valid URL lists from the Proton Pass CLI.");
  }
}

export async function listItemUrlsHandler(passCli: PassCliRunner, input: ListItemUrlsInput) {
  const validated = listItemUrlsInputSchema.parse(input);
  const args = buildViewLikeArgs("view", { ...validated, output: "json" });
  const { stdout } = await invokeWithAgentReason(passCli, args, validated.agentReason);
  const structuredContent = listItemUrlsOutputSchema.parse({ urls: projectUrls(stdout) });
  return {
    content: [{ type: "text" as const, text: JSON.stringify(structuredContent, null, 2) }],
    structuredContent,
  };
}

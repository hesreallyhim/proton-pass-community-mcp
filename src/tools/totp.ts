import { z } from "zod";

import { asJsonTextOrRaw, asTextContent } from "../pass-cli/output.js";
import type { PassCliRunner } from "../pass-cli/runner.js";

export const generateTotpInputSchema = z.strictObject({
  secretOrUri: z.string().min(1).max(4096).describe("TOTP secret (base32) or otpauth:// URI"),
});

export type GenerateTotpInput = z.infer<typeof generateTotpInputSchema>;

export async function generateTotpHandler(
  passCli: PassCliRunner,
  { secretOrUri }: GenerateTotpInput,
) {
  const { stdout } = await passCli(["totp", "generate", "--output", "json", "--", secretOrUri]);
  return asTextContent(asJsonTextOrRaw(stdout));
}

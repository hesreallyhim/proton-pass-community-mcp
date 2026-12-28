import type { PassCliRunner } from "../pass-cli/runner.js";
import { checkPassCliVersion, type PassCliVersionPolicy } from "../pass-cli/version.js";
import { diagnosticResult } from "./diagnostic-result.js";
import { checkCliVersionOutputSchema } from "./diagnostic-schemas.js";

export async function checkCliVersionHandler(
  passCli: PassCliRunner,
  policy: PassCliVersionPolicy = {},
) {
  const version = await checkPassCliVersion(passCli, policy);
  return diagnosticResult(checkCliVersionOutputSchema, {
    detected_version: version.detectedVersion,
    baseline_version: version.baselineVersion,
    assessment: version.compatibilityStatus,
    allow_version_drift: version.allowVersionDrift,
    ...(version.error ? { error: version.error } : {}),
  });
}

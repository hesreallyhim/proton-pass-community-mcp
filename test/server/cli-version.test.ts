import { describe, expect, it } from "vitest";

import { checkCliVersionHandler, parseSemver } from "../../src/server.js";
import { makeRunner } from "./test-support.js";

const VALID = "Proton Pass CLI 2.8.2 (281af0b)";

describe("strict CLI version parsing", () => {
  it.each([
    VALID,
    ` ${VALID}\r\n`,
    "Proton Pass CLI 2.8.2 (unknown)",
    "Proton Pass CLI 2.8.2 (abcd)",
    "Proton Pass CLI 2.8.2 (45a4ae3b74195a9a478b9124ec1a39214a5bd898)",
  ])("accepts supported output: %s", async (stdout) => {
    const result = await checkCliVersionHandler(
      makeRunner({ stdout, stderr: "warning: unrelated dependency 9.9.9; must-not-escape" }),
    );
    expect(result.structuredContent.detected_version).toBe("2.8.2");
    expect(result.structuredContent.assessment).toBe("equal");
    expect(result.isError).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain("must-not-escape");
  });

  it.each([
    "",
    "2.8.2",
    "warning: dependency 2.8.2",
    "pass-cli 2.8.2 (281af0b)",
    "Proton Pass CLI 2.8.2",
    "Proton Pass CLI 2.8.2 (not-a-hash)",
    "Proton Pass CLI 2.8.2 (281af0b) trailing data",
    `${VALID}\n${VALID}`,
    `warning: dependency 9.9.9\n${VALID}`,
    `${VALID}\nwarning: dependency 9.9.9`,
    "Proton Pass CLI 02.8.2 (unknown)",
    "Proton Pass CLI 2.08.2 (unknown)",
    "Proton Pass CLI 2.8.02 (unknown)",
    "Proton Pass CLI 2.8.2.3 (unknown)",
    "Proton Pass CLI 2.8.2oops (unknown)",
    "Proton Pass CLI 999999999999999999.8.2 (unknown)",
    "Proton Pass CLI 2.8.2-beta.01 (unknown)",
    "Proton Pass CLI 2.8.2+ (unknown)",
  ])("rejects unsupported or ambiguous stdout even with drift: %s", async (stdout) => {
    const result = await checkCliVersionHandler(makeRunner({ stdout, stderr: VALID }), {
      allowVersionDrift: true,
    });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      detected_version: null,
      assessment: null,
      error: { code: "INVALID_RESPONSE" },
    });
  });

  it.each([
    ["2.8.2-beta.1", false, "possibly_incompatible"],
    ["2.8.2-beta.1+build.001", true, "compatible"],
    ["2.8.2+build.001", false, "equal"],
  ])(
    "preserves full version %s and handles prereleases conservatively",
    async (version, allowVersionDrift, assessment) => {
      const result = await checkCliVersionHandler(
        makeRunner({ stdout: `Proton Pass CLI ${version} (unknown)`, stderr: "" }),
        { allowVersionDrift },
      );
      expect(result.structuredContent).toMatchObject({ detected_version: version, assessment });
      expect(result.isError).toBeUndefined();
    },
  );

  it.each([
    "1.2.3\n",
    "1.2",
    "1.2.3.4",
    "01.2.3",
    "1.2.3-beta.01",
    "1.2.3+",
    "x1.2.3",
    "999999999999999999.2.3",
  ])("rejects invalid semantic versions %s", (text) => {
    expect(parseSemver(text)).toBeNull();
  });
});

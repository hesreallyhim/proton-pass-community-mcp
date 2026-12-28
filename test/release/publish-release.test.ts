import { afterEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { publishRelease } from "../../scripts/publish-release.mjs";

const roots: string[] = [];
const NAME = "synthetic-release";
const VERSION = "2.1.0";
const TAG = `v${VERSION}`;
const TARBALL = `${NAME}-${VERSION}.tgz`;
const BYTES = Buffer.from("Synthetic release tarball bytes");
const SHA = "a".repeat(40);
const REPO = "synthetic-owner/synthetic-repo";
const INTEGRITY = `sha512-${createHash("sha512").update(BYTES).digest("base64")}`;

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function fixture(overrides: Record<string, any> = {}) {
  const { version = VERSION, ...stateOverrides } = overrides;
  const tag = `v${version}`;
  const tarball = `${NAME}-${version}.tgz`;
  const checksum = `${createHash("sha256").update(BYTES).digest("hex")}  ${tarball}\n`;
  const assets = [tarball, `${tarball}.sha256`, `${tarball}.sigstore`].map((name) => ({ name }));
  const root = await mkdtemp(join(tmpdir(), "publish-release-test-"));
  roots.push(root);
  await writeFile(join(root, "package.json"), JSON.stringify({ name: NAME, version }));
  const state = {
    release: {
      tagName: tag,
      isDraft: true,
      isPrerelease: version.includes("-"),
      isImmutable: false,
      assets: [],
    },
    head: SHA,
    registry: "absent",
    checksum,
    failKey: "",
    ...stateOverrides,
  };
  const env = {
    GITHUB_REF: `refs/tags/${tag}`,
    GITHUB_SHA: SHA,
    GITHUB_REPOSITORY: REPO,
    GITHUB_SERVER_URL: "https://github.com",
    GITHUB_WORKFLOW_REF: `${REPO}/.github/workflows/publish-npm.yml@refs/tags/${tag}`,
  };
  const handlers: Record<string, (args: string[]) => Promise<{ stdout: string; stderr?: string }>> =
    {
      "git rev-parse": async () => ({ stdout: state.head }),
      "gh release view": async () => ({ stdout: JSON.stringify(state.release) }),
      "npm ci": async () => ({ stdout: "" }),
      "npm run": async () => ({ stdout: "" }),
      "npm pack": async (args) => {
        const directory = args[args.indexOf("--pack-destination") + 1];
        await writeFile(join(directory, tarball), BYTES);
        return {
          stdout: JSON.stringify([{ name: NAME, version, filename: tarball, ...state.packEntry }]),
        };
      },
      "npm view": async () => {
        if (state.registry === "absent")
          throw Object.assign(new Error("Not found"), {
            stdout: JSON.stringify({ error: { code: "E404" } }),
          });
        if (state.registry === "error")
          throw Object.assign(new Error("Registry unavailable"), { stdout: "" });
        if (state.registry === "auth")
          throw Object.assign(new Error("Not authorized"), {
            stdout: JSON.stringify({ error: { code: "E401" } }),
          });
        return {
          stdout: JSON.stringify(state.registry === "matching" ? INTEGRITY : "sha512-different"),
        };
      },
      "cosign sign-blob": async (args) => {
        await writeFile(args[args.indexOf("--bundle") + 1], "synthetic bundle");
        return { stdout: "" };
      },
      "gh release upload": async (args) => {
        for (const path of args.slice(3, 6)) await access(path);
        state.release.assets = assets;
        return { stdout: "" };
      },
      "gh release edit": async () => {
        state.release.isDraft = false;
        state.release.isImmutable = true;
        return { stdout: "" };
      },
      "npm publish": async () => {
        state.registry = "matching";
        return { stdout: "" };
      },
      "gh release download": async (args) => {
        const directory = args[args.indexOf("--dir") + 1];
        await writeFile(join(directory, tarball), BYTES);
        await writeFile(join(directory, `${tarball}.sha256`), state.checksum);
        await writeFile(join(directory, `${tarball}.sigstore`), "synthetic bundle");
        return { stdout: "" };
      },
      "cosign verify-blob": async () => ({ stdout: "verified" }),
    };
  const commandKey = (file: string, args: string[]) =>
    [file, ...args.slice(0, file === "gh" ? 2 : 1)].join(" ");
  const run = vi.fn(async (file: string, args: string[]) => {
    const key = commandKey(file, args);
    if (state.failKey === key) throw new Error(`Synthetic failure: ${key}`);
    if (!handlers[key]) throw new Error(`Unexpected command: ${key}`);
    return handlers[key](args);
  });
  const keys = () => run.mock.calls.map(([file, args]) => commandKey(file, args));
  const argsFor = (key: string) =>
    run.mock.calls.find(([file, args]) => commandKey(file, args) === key)![1];
  return { root, env, run, state, keys, argsFor, tag, tarball, checksum, log: vi.fn() };
}

function publishedRelease(version = VERSION) {
  const tarball = `${NAME}-${version}.tgz`;
  return {
    tagName: `v${version}`,
    isDraft: false,
    isPrerelease: version.includes("-"),
    isImmutable: true,
    assets: [tarball, `${tarball}.sha256`, `${tarball}.sigstore`].map((name) => ({ name })),
  };
}

const channels = [
  { version: VERSION, channel: "latest" },
  { version: "2.1.0-beta.0", channel: "beta" },
  { version: "2.1.0-beta.1", channel: "beta" },
];
const draftCommands = [
  "npm ci",
  "npm run",
  "npm pack",
  "cosign sign-blob",
  "gh release upload",
  "gh release edit",
];

describe("release publication", () => {
  it.each(channels)(
    "publishes $version to $channel using the signed artifact",
    async ({ version, channel }) => {
      const f = await fixture({ version });
      expect(await publishRelease(f)).toMatchObject({
        tag: f.tag,
        publishedToNpm: true,
        recovered: false,
      });
      const stages = [
        "npm pack",
        "npm view",
        "cosign sign-blob",
        "gh release upload",
        "gh release edit",
        "npm publish",
      ];
      expect(f.keys().filter((key) => stages.includes(key))).toEqual(stages);
      expect(f.argsFor("npm run")).toEqual(["run", "check:release:package"]);
      expect(f.keys().indexOf("npm run")).toBeLessThan(f.keys().indexOf("npm pack"));
      const pack = f.argsFor("npm pack");
      expect(pack).toContain("--ignore-scripts");
      const tarball = join(pack[pack.indexOf("--pack-destination") + 1], f.tarball);
      expect(f.argsFor("cosign sign-blob").at(-1)).toBe(tarball);
      expect(f.argsFor("gh release upload")).toContain(tarball);
      expect(f.argsFor("npm publish")).toEqual([
        "publish",
        tarball,
        "--ignore-scripts",
        "--provenance",
        "--tag",
        channel,
      ]);
      expect(await readFile(`${tarball}.sha256`, "utf8")).toBe(f.checksum);
    },
  );

  it.each(channels)(
    "recovers an interrupted $version publication from immutable assets",
    async ({ version, channel }) => {
      const f = await fixture({ version, failKey: "npm publish" });
      await expect(publishRelease(f)).rejects.toThrow("Synthetic failure: npm publish");
      expect(f.state.release.isImmutable).toBe(true);
      f.state.failKey = "";
      f.run.mockClear();
      expect(await publishRelease(f)).toMatchObject({ recovered: true, publishedToNpm: true });
      for (const key of draftCommands) expect(f.keys()).not.toContain(key);
      const stages = ["gh release download", "cosign verify-blob", "npm view", "npm publish"];
      expect(f.keys().filter((key) => stages.includes(key))).toEqual(stages);
      const verify = f.argsFor("cosign verify-blob");
      expect(verify).toContain(
        `https://github.com/${REPO}/.github/workflows/publish-npm.yml@refs/tags/${f.tag}`,
      );
      expect(verify).toContain("https://token.actions.githubusercontent.com");
      expect(f.argsFor("npm publish")).toEqual([
        "publish",
        verify.at(-1),
        "--ignore-scripts",
        "--provenance",
        "--tag",
        channel,
      ]);
      expect(await readFile(verify.at(-1)!)).toEqual(BYTES);
    },
  );

  it.each(channels)(
    "skips $version when npm already has matching integrity",
    async ({ version }) => {
      const f = await fixture({
        version,
        release: publishedRelease(version),
        registry: "matching",
      });
      expect(await publishRelease(f)).toMatchObject({ recovered: true, publishedToNpm: false });
      expect(f.keys()).toContain("cosign verify-blob");
      for (const key of [...draftCommands, "npm publish"]) expect(f.keys()).not.toContain(key);
    },
  );

  it.each(["cosign sign-blob", "gh release upload", "gh release edit"])(
    "stops later publication effects after %s fails",
    async (failKey) => {
      const f = await fixture({ failKey });
      await expect(publishRelease(f)).rejects.toThrow(`Synthetic failure: ${failKey}`);
      expect(f.keys().at(-1)).toBe(failKey);
      expect(f.keys()).not.toContain("npm publish");
    },
  );

  it.each(["different", "error", "auth"])(
    "refuses publication when registry state is %s",
    async (registry) => {
      const f = await fixture({ registry });
      await expect(publishRelease(f)).rejects.toThrow(
        /Registry lookup failed|different or missing artifact integrity/,
      );
      for (const key of ["cosign sign-blob", "gh release upload", "gh release edit", "npm publish"])
        expect(f.keys()).not.toContain(key);
    },
  );

  it("refuses an immutable release with missing assets", async () => {
    const f = await fixture({ release: { ...publishedRelease(), assets: [] } });
    await expect(publishRelease(f)).rejects.toThrow("missing required assets");
    expect(f.keys()).not.toContain("gh release download");
    expect(f.keys()).not.toContain("npm publish");
  });

  it("rejects downloaded bytes whose checksum differs before signature verification", async () => {
    const f = await fixture({
      release: publishedRelease(),
      checksum: `${"0".repeat(64)}  ${TARBALL}\n`,
    });
    await expect(publishRelease(f)).rejects.toThrow("checksum verification failed");
    expect(f.keys()).not.toContain("cosign verify-blob");
    expect(f.keys()).not.toContain("npm publish");
  });

  it("stops recovery when signature verification fails", async () => {
    const f = await fixture({ release: publishedRelease(), failKey: "cosign verify-blob" });
    await expect(publishRelease(f)).rejects.toThrow("Synthetic failure");
    expect(f.keys()).not.toContain("npm publish");
  });

  it.each([
    "refs/heads/main",
    "refs/tags/v02.1.0",
    "refs/tags/--bad",
    "refs/tags/v2.1.0-beta.01",
    "refs/tags/v2.1.0-beta",
    "refs/tags/v2.1.0-beta.-1",
    "refs/tags/v2.1.0-beta.1.2",
    "refs/tags/v2.1.0-alpha.1",
    "refs/tags/v2.1.0-rc.1",
    "refs/tags/v2.1.0+build.1",
    "refs/tags/v2.1.0-beta.1+build.1",
  ])("rejects invalid ref %s before commands", async (ref) => {
    const f = await fixture();
    f.env.GITHUB_REF = ref;
    await expect(publishRelease(f)).rejects.toThrow("vX.Y.Z or vX.Y.Z-beta.N tag ref");
    expect(f.run).not.toHaveBeenCalled();
  });

  it("rejects a package version different from the tag before commands", async () => {
    const f = await fixture();
    await writeFile(join(f.root, "package.json"), JSON.stringify({ name: NAME, version: "2.0.0" }));
    await expect(publishRelease(f)).rejects.toThrow("Package version does not match");
    expect(f.run).not.toHaveBeenCalled();
  });

  it("rejects a checkout different from GITHUB_SHA before release effects", async () => {
    const f = await fixture({ head: "b".repeat(40) });
    await expect(publishRelease(f)).rejects.toThrow("Checkout HEAD does not match");
    expect(f.keys()).toEqual(["git rev-parse"]);
  });

  it("rejects a mismatched workflow identity before commands", async () => {
    const f = await fixture();
    f.env.GITHUB_WORKFLOW_REF = `${REPO}/.github/workflows/another.yml@refs/tags/${TAG}`;
    await expect(publishRelease(f)).rejects.toThrow("Unexpected publishing workflow identity");
    expect(f.run).not.toHaveBeenCalled();
  });

  it.each([
    { version: VERSION, invalid: { isPrerelease: true } },
    { version: "2.1.0-beta.1", invalid: { isPrerelease: false } },
    { version: VERSION, invalid: { tagName: "v2.0.0" } },
    { version: VERSION, invalid: { isDraft: undefined } },
  ])("rejects mismatched release metadata $invalid for $version", async ({ version, invalid }) => {
    const f = await fixture({ version, release: { ...publishedRelease(version), ...invalid } });
    await expect(publishRelease(f)).rejects.toThrow("GitHub release matching the tag");
    expect(f.keys()).toEqual(["git rev-parse", "gh release view"]);
  });

  it("refuses published mutable releases", async () => {
    const f = await fixture({ release: { ...publishedRelease(), isImmutable: false } });
    await expect(publishRelease(f)).rejects.toThrow("requires an immutable release");
    expect(f.keys()).toEqual(["git rev-parse", "gh release view"]);
  });

  it("stops on a missing or inaccessible GitHub release", async () => {
    const f = await fixture({ failKey: "gh release view" });
    await expect(publishRelease(f)).rejects.toThrow("Synthetic failure");
    expect(f.keys()).toEqual(["git rev-parse", "gh release view"]);
  });

  it("rejects package metadata that redirects the packed file", async () => {
    const f = await fixture({ packEntry: { filename: "../synthetic.tgz" } });
    await expect(publishRelease(f)).rejects.toThrow("Packed artifact does not match");
    expect(f.keys()).not.toContain("cosign sign-blob");
  });
});

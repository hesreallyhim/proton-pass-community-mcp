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
const CHECKSUM = `${createHash("sha256").update(BYTES).digest("hex")}  ${TARBALL}\n`;
const ASSETS = [TARBALL, `${TARBALL}.sha256`, `${TARBALL}.sigstore`].map((name) => ({ name }));

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function fixture(overrides: Record<string, any> = {}) {
  const root = await mkdtemp(join(tmpdir(), "publish-release-test-"));
  roots.push(root);
  await writeFile(join(root, "package.json"), JSON.stringify({ name: NAME, version: VERSION }));
  const state = {
    release: {
      databaseId: 42,
      tagName: TAG,
      isDraft: true,
      isPrerelease: false,
      isImmutable: false,
      assets: [],
      targetCommitish: SHA,
    },
    head: SHA,
    registry: "absent",
    checksum: CHECKSUM,
    failKey: "",
    ...overrides,
  };
  const env = {
    GITHUB_REF: `refs/tags/${TAG}`,
    GITHUB_SHA: SHA,
    GITHUB_REPOSITORY: REPO,
    GITHUB_SERVER_URL: "https://github.com",
    GITHUB_WORKFLOW_REF: `${REPO}/.github/workflows/publish-npm.yml@refs/tags/${TAG}`,
  };
  const handlers: Record<string, (args: string[]) => Promise<{ stdout: string; stderr?: string }>> =
    {
      "git rev-parse": async () => ({ stdout: state.head }),
      "gh release view": async () => ({ stdout: JSON.stringify(state.release) }),
      "npm ci": async () => ({ stdout: "" }),
      "npm run": async () => ({ stdout: "" }),
      "npm pack": async (args) => {
        const directory = args[args.indexOf("--pack-destination") + 1];
        await writeFile(join(directory, TARBALL), BYTES);
        return {
          stdout: JSON.stringify([
            { name: NAME, version: VERSION, filename: TARBALL, ...state.packEntry },
          ]),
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
        state.release.assets = ASSETS;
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
        await writeFile(join(directory, TARBALL), BYTES);
        await writeFile(join(directory, `${TARBALL}.sha256`), state.checksum);
        await writeFile(join(directory, `${TARBALL}.sigstore`), "synthetic bundle");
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
  return { root, env, run, state, keys, log: vi.fn() };
}

function publishedRelease() {
  return {
    databaseId: 42,
    tagName: TAG,
    isDraft: false,
    isPrerelease: false,
    isImmutable: true,
    assets: ASSETS,
    targetCommitish: SHA,
  };
}

describe("release publication", () => {
  it("attaches signed assets before GitHub publication and publishes the exact tarball", async () => {
    const f = await fixture();
    const result = await publishRelease(f);
    expect(f.keys()).toEqual([
      "git rev-parse",
      "gh release view",
      "npm ci",
      "npm run",
      "npm pack",
      "npm view",
      "cosign sign-blob",
      "gh release upload",
      "gh release edit",
      "npm publish",
    ]);
    const pack = f.run.mock.calls.find(([file, args]) => file === "npm" && args[0] === "pack")![1];
    expect(pack).toContain("--ignore-scripts");
    const tarball = join(pack[pack.indexOf("--pack-destination") + 1], TARBALL);
    const sign = f.run.mock.calls.find(
      ([file, args]) => file === "cosign" && args[0] === "sign-blob",
    )![1];
    expect(sign.at(-1)).toBe(tarball);
    expect(f.run.mock.calls.at(-1)?.slice(0, 2)).toEqual([
      "npm",
      ["publish", tarball, "--ignore-scripts", "--provenance"],
    ]);
    expect(await readFile(`${tarball}.sha256`, "utf8")).toBe(CHECKSUM);
    expect(result).toMatchObject({ tag: TAG, publishedToNpm: true, recovered: false });
    expect(f.log.mock.calls.length).toBeGreaterThan(5);
  });

  it.each([
    "npm ci",
    "npm run",
    "npm pack",
    "cosign sign-blob",
    "gh release upload",
    "gh release edit",
  ])("stops later publication effects after %s fails", async (failKey) => {
    const f = await fixture({ failKey });
    await expect(publishRelease(f)).rejects.toThrow(`Synthetic failure: ${failKey}`);
    expect(f.keys().at(-1)).toBe(failKey);
    expect(f.keys()).not.toContain("npm publish");
  });

  it("recovers an npm failure using already published immutable assets without reinstalling or rebuilding", async () => {
    const f = await fixture({ failKey: "npm publish" });
    await expect(publishRelease(f)).rejects.toThrow("Synthetic failure: npm publish");
    expect(f.state.release.isImmutable).toBe(true);
    f.state.failKey = "";
    f.run.mockClear();
    const result = await publishRelease(f);
    expect(f.keys()).toEqual([
      "git rev-parse",
      "gh release view",
      "gh release download",
      "cosign verify-blob",
      "npm view",
      "npm publish",
    ]);
    const verify = f.run.mock.calls.find(([file]) => file === "cosign")![1];
    expect(verify).toContain(
      `https://github.com/${REPO}/.github/workflows/publish-npm.yml@refs/tags/${TAG}`,
    );
    expect(verify).toContain("https://token.actions.githubusercontent.com");
    expect(f.run.mock.calls.at(-1)![1][1]).toBe(verify.at(-1));
    expect(result).toMatchObject({ publishedToNpm: true, recovered: true });
  });

  it("skips an npm version whose integrity already matches", async () => {
    const f = await fixture({ release: publishedRelease(), registry: "matching" });
    expect(await publishRelease(f)).toMatchObject({ publishedToNpm: false, recovered: true });
    expect(f.keys()).toEqual([
      "git rev-parse",
      "gh release view",
      "gh release download",
      "cosign verify-blob",
      "npm view",
    ]);
  });

  it.each(["different", "error", "auth"])(
    "refuses publication when registry state is %s",
    async (registry) => {
      const f = await fixture({ registry });
      await expect(publishRelease(f)).rejects.toThrow(
        /Registry lookup failed|different or missing artifact integrity/,
      );
      expect(f.keys()).not.toContain("cosign sign-blob");
      expect(f.keys()).not.toContain("gh release edit");
      expect(f.keys()).not.toContain("npm publish");
    },
  );

  it("refuses a legacy immutable release with missing assets before creating an asset directory", async () => {
    const f = await fixture({ release: { ...publishedRelease(), assets: [] } });
    await expect(publishRelease(f)).rejects.toThrow("missing required assets");
    expect(f.keys()).toEqual(["git rev-parse", "gh release view"]);
    await expect(access(join(f.root, ".tmp"))).rejects.toThrow();
  });

  it("rejects downloaded bytes whose checksum differs", async () => {
    const f = await fixture({
      release: publishedRelease(),
      checksum: `${"0".repeat(64)}  ${TARBALL}\n`,
    });
    await expect(publishRelease(f)).rejects.toThrow("checksum verification failed");
    expect(f.keys()).toEqual(["git rev-parse", "gh release view", "gh release download"]);
  });

  it("stops recovery when signature verification fails", async () => {
    const f = await fixture({ release: publishedRelease(), failKey: "cosign verify-blob" });
    await expect(publishRelease(f)).rejects.toThrow("Synthetic failure");
    expect(f.keys()).not.toContain("npm publish");
  });

  it.each(["refs/heads/main", "refs/tags/v2.1.0-beta.1", "refs/tags/v02.1.0", "refs/tags/--bad"])(
    "rejects invalid ref %s before commands",
    async (ref) => {
      const f = await fixture();
      f.env.GITHUB_REF = ref;
      await expect(publishRelease(f)).rejects.toThrow("stable vX.Y.Z tag ref");
      expect(f.run).not.toHaveBeenCalled();
    },
  );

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

  it.each([{ isPrerelease: true }, { tagName: "v2.0.0" }, { databaseId: undefined }])(
    "rejects an unexpected release %j",
    async (invalid) => {
      const f = await fixture({ release: { ...publishedRelease(), ...invalid } });
      await expect(publishRelease(f)).rejects.toThrow("stable GitHub release matching");
      expect(f.keys()).toEqual(["git rev-parse", "gh release view"]);
    },
  );

  it("rejects package metadata that redirects the packed file", async () => {
    const f = await fixture({ packEntry: { filename: "../synthetic.tgz" } });
    await expect(publishRelease(f)).rejects.toThrow("Packed artifact does not match");
    expect(f.keys()).not.toContain("cosign sign-blob");
  });
});

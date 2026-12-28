import { execFile } from "node:child_process";
import console from "node:console";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const REGISTRY = "https://registry.npmjs.org/";
const WORKFLOW = ".github/workflows/publish-npm.yml";
const ISSUER = "https://token.actions.githubusercontent.com";

async function runCommand(file, args, options) {
  return execFileAsync(file, args, { ...options, maxBuffer: 10 * 1024 * 1024 });
}

function parseJson(text, description) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Invalid JSON from ${description}.`);
  }
}

function validateWorkflowIdentity(env) {
  const match =
    /^refs\/tags\/v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(-beta\.(?:0|[1-9]\d*))?)$/.exec(
      env.GITHUB_REF ?? "",
    );
  if (!match) throw new Error("Publishing requires a vX.Y.Z or vX.Y.Z-beta.N tag ref.");
  const repo = env.GITHUB_REPOSITORY;
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo ?? ""))
    throw new Error("Invalid GitHub repository.");
  const expectedWorkflow = `${repo}/${WORKFLOW}@${env.GITHUB_REF}`;
  if (env.GITHUB_WORKFLOW_REF !== expectedWorkflow)
    throw new Error("Unexpected publishing workflow identity.");
  return {
    repo,
    version: match[1],
    expectedWorkflow,
    prerelease: Boolean(match[2]),
    npmTag: match[2] ? "beta" : "latest",
  };
}

async function validateContext(root, env, run) {
  const { repo, version, expectedWorkflow, prerelease, npmTag } = validateWorkflowIdentity(env);
  const manifest = parseJson(await readFile(join(root, "package.json"), "utf8"), "package.json");
  if (manifest.version !== version)
    throw new Error("Package version does not match the release tag.");
  if (!/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/.test(manifest.name ?? ""))
    throw new Error("Invalid package name.");
  const { stdout } = await run("git", ["rev-parse", "HEAD"]);
  if (!/^[a-f0-9]{40,64}$/i.test(env.GITHUB_SHA ?? "") || stdout.trim() !== env.GITHUB_SHA)
    throw new Error("Checkout HEAD does not match GITHUB_SHA.");
  const tag = `v${version}`;
  const tarball = `${manifest.name.replace(/^@/, "").replaceAll("/", "-")}-${manifest.version}.tgz`;
  return {
    repo,
    tag,
    manifest,
    tarball,
    prerelease,
    npmTag,
    identity: `${env.GITHUB_SERVER_URL ?? "https://github.com"}/${expectedWorkflow}`,
  };
}

async function readRelease(context, run) {
  const { stdout } = await run("gh", [
    "release",
    "view",
    context.tag,
    "--repo",
    context.repo,
    "--json",
    "databaseId,tagName,isDraft,isPrerelease,isImmutable,assets,targetCommitish",
  ]);
  const release = parseJson(stdout, "GitHub release lookup");
  if (
    !Number.isInteger(release?.databaseId) ||
    release.databaseId <= 0 ||
    release.tagName !== context.tag ||
    release.isPrerelease !== context.prerelease ||
    typeof release.isDraft !== "boolean"
  )
    throw new Error("Expected a GitHub release matching the tag and prerelease status.");
  if (!release.isDraft && release.isImmutable !== true)
    throw new Error("Published release recovery requires an immutable release.");
  return release;
}

function assetNames(tarball) {
  return [tarball, `${tarball}.sha256`, `${tarball}.sigstore`];
}

async function assetDirectory(root) {
  const base = join(root, ".tmp", "release-assets");
  await mkdir(base, { recursive: true });
  return mkdtemp(join(base, "attempt-"));
}

async function packRelease(context, directory, run) {
  const { stdout } = await run("npm", [
    "pack",
    "--json",
    "--ignore-scripts",
    "--pack-destination",
    directory,
  ]);
  const packed = parseJson(stdout, "npm pack");
  const entry = packed?.[0];
  if (
    !Array.isArray(packed) ||
    packed.length !== 1 ||
    entry?.name !== context.manifest.name ||
    entry.version !== context.manifest.version ||
    entry.filename !== context.tarball ||
    basename(entry.filename) !== entry.filename
  )
    throw new Error("Packed artifact does not match the release package.");
  return readFile(join(directory, context.tarball));
}

async function downloadRelease(context, release, directory, run) {
  const required = assetNames(context.tarball);
  const available = new Set((release.assets ?? []).map((asset) => asset.name));
  if (!required.every((name) => available.has(name)))
    throw new Error(
      "Published release is missing required assets; immutable release assets cannot be repaired by this workflow.",
    );
  await run("gh", [
    "release",
    "download",
    context.tag,
    "--repo",
    context.repo,
    "--dir",
    directory,
    ...required.flatMap((name) => ["--pattern", name]),
  ]);
  const bytes = await readFile(join(directory, context.tarball));
  const checksum = await readFile(join(directory, `${context.tarball}.sha256`), "utf8");
  const match = /^([a-f0-9]{64})[ \t]+\*?([^\r\n]+)\r?\n?$/i.exec(checksum);
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (!match || match[2] !== context.tarball || match[1].toLowerCase() !== digest)
    throw new Error("Release artifact checksum verification failed.");
  await run("cosign", [
    "verify-blob",
    "--bundle",
    join(directory, `${context.tarball}.sigstore`),
    "--certificate-identity",
    context.identity,
    "--certificate-oidc-issuer",
    ISSUER,
    join(directory, context.tarball),
  ]);
  return bytes;
}

async function registryState(context, bytes, run) {
  let stdout;
  try {
    ({ stdout } = await run("npm", [
      "view",
      `${context.manifest.name}@${context.manifest.version}`,
      "dist.integrity",
      "--json",
      `--registry=${REGISTRY}`,
    ]));
  } catch (error) {
    let failure;
    try {
      failure = JSON.parse(String(error.stdout ?? ""));
    } catch {
      /* Not a structured npm error. */
    }
    if (failure?.error?.code === "E404") return "absent";
    throw new Error("Registry lookup failed; publication was not attempted.", { cause: error });
  }
  const integrity = parseJson(stdout, "npm registry lookup");
  const expected = `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
  if (integrity !== expected)
    throw new Error("The npm version already exists with different or missing artifact integrity.");
  return "matching";
}

async function finalizeDraft(context, directory, bytes, run, log) {
  const tarballPath = join(directory, context.tarball);
  const checksum = `${createHash("sha256").update(bytes).digest("hex")}  ${context.tarball}\n`;
  await writeFile(`${tarballPath}.sha256`, checksum);
  log("Signing release artifact");
  await run("cosign", ["sign-blob", "--yes", "--bundle", `${tarballPath}.sigstore`, tarballPath]);
  log("Uploading assets to draft release");
  await run("gh", [
    "release",
    "upload",
    context.tag,
    ...assetNames(context.tarball).map((name) => join(directory, name)),
    "--clobber",
    "--repo",
    context.repo,
  ]);
  log("Publishing GitHub release");
  await run("gh", ["release", "edit", context.tag, "--draft=false", "--repo", context.repo]);
}

async function buildDraft(context, directory, run, log) {
  log("Installing release dependencies");
  await run("npm", ["ci"]);
  log("Validating release package");
  await run("npm", ["run", "check:release:package"]);
  log("Packing release artifact");
  return packRelease(context, directory, run);
}

export async function publishRelease({
  root = process.cwd(),
  env = process.env,
  run = runCommand,
  log = console.log,
} = {}) {
  root = resolve(root);
  const execute = (file, args) => run(file, args, { cwd: root, env });
  log("Validating release context");
  const context = await validateContext(root, env, execute);
  const release = await readRelease(context, execute);
  if (
    !release.isDraft &&
    !assetNames(context.tarball).every((name) =>
      release.assets?.some((asset) => asset.name === name),
    )
  )
    throw new Error(
      "Published release is missing required assets; immutable release assets cannot be repaired by this workflow.",
    );
  const directory = await assetDirectory(root);
  if (!release.isDraft) log("Recovering and verifying immutable release assets");
  const bytes = release.isDraft
    ? await buildDraft(context, directory, execute, log)
    : await downloadRelease(context, release, directory, execute);
  log("Checking npm publication state");
  const registry = await registryState(context, bytes, execute);
  if (release.isDraft) await finalizeDraft(context, directory, bytes, execute, log);
  if (registry === "absent") {
    log("Publishing verified tarball to npm");
    await execute("npm", [
      "publish",
      join(directory, context.tarball),
      "--ignore-scripts",
      "--provenance",
      "--tag",
      context.npmTag,
    ]);
  } else log("Matching npm artifact already published");
  return {
    tag: context.tag,
    version: context.manifest.version,
    publishedToNpm: registry === "absent",
    recovered: !release.isDraft,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  publishRelease()
    .then((result) => {
      process.stdout.write(`${JSON.stringify(result)}\n`);
    })
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    });
}

# Maintainers

Release and upstream-maintenance procedures for project maintainers.

## Releases

[Release Please](../.github/workflows/release-please.yml) uses [manifest configuration](../release-please-config.json) to maintain version and changelog PRs on `main`. Merging a release PR creates a draft GitHub release and its tag, then dispatches the [publishing workflow](../.github/workflows/publish-npm.yml) on that tag through the `npm-publish` environment.

The publishing workflow accepts stable versions (`X.Y.Z`) and numbered betas (`X.Y.Z-beta.N`). Betas are marked as GitHub prereleases and published under npm's `beta` tag; stable releases use `latest`. Use a `Release-As:` commit footer to request an exact version from Release Please.

The publishing workflow validates the package, builds and signs its tarball, and attaches the tarball, checksum, and Sigstore bundle while the release is a draft. It then publishes the GitHub release and sends that exact tarball to npm using trusted publishing. Published releases are immutable.

To resume an interrupted publication, dispatch the publishing workflow on its release tag:

```bash
gh workflow run publish-npm.yml --ref vX.Y.Z --repo hesreallyhim/proton-pass-community-mcp
```

For a published release, the workflow downloads and verifies its existing assets without rebuilding or replacing them. An existing npm version is accepted only when its integrity matches the tarball; otherwise the workflow stops.

## Upstream Release Watch

The [upstream watch workflow](../.github/workflows/upstream-pass-cli-watch.yml) runs daily and on manual dispatch. It uses [check-pass-cli-upstream.mjs](../scripts/check-pass-cli-upstream.mjs) to compare tracked release metadata with the highest semantic version returned by the GitHub Tags API. The matching changelog entry supplies the release date.

When the version changes, or the same version has a different known release date, the workflow updates [PASS_CLI_SOURCE_METADATA.json](./upstream/PASS_CLI_SOURCE_METADATA.json) and opens or updates a metadata PR. Release changes are handled as a successful workflow result; a failed run indicates an operational error to investigate.

The metadata separates observed releases from reviewed compatibility:

| Fields                                                                                  | Meaning                                                                                                   |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `latest_known_version`, `latest_known_version_published_date`                           | Release information observed by the watch.                                                                |
| `latest_known_version_source`, `latest_known_version_changelog_source`, `upstream_repo` | Sources used to obtain release information.                                                               |
| `last_checked_utc`                                                                      | Check time recorded when changed metadata is synchronized.                                                |
| `reviewed_version`, `reviewed_commit`                                                   | Version and source commit whose compatibility has been reviewed. The watch does not advance these fields. |

The watch detects release metadata changes; compatibility requires source review and contract checks.

### Reviewing a Watch PR

1. Confirm the reported version and date against the linked upstream sources.
2. Compare the relevant command interfaces and output shapes with the reviewed source commit.
3. Update affected schemas, handlers, fixtures, and current documentation, then run the contributor checks.
4. Advance `reviewed_version` and `reviewed_commit` after the compatibility review. Keep the server baseline and template snapshot metadata consistent with that review.
5. Use the [approved live-testing workflow](../CONTRIBUTING.md#live-integration-testing) if runtime verification is needed. Template drift and probe scripts are local tools that invoke the CLI; they are separate from the release watch.

### Local Metadata Check

```bash
npm run check:upstream:pass-cli
```

The command exits with code 2 when release metadata differs, 1 on an operational error, and 0 when unchanged. Add `-- --sync-metadata` to synchronize detected metadata changes locally.

## Upstream Documentation Cache

Fetch upstream documentation for a specific tag or commit when source review needs it:

```bash
npm run docs:sync:pass-cli -- <ref>
```

Use the literal upstream ref, for example `2.8.2`. The command stores the documentation under the ignored `docs/upstream/pass-cli/<ref>/` directory; upstream documentation snapshots are not committed.

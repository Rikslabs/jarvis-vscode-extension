# Release candidate file allowlist

## Purpose

This allowlist defines candidate content for a future standalone JARVIS repository. It is a review policy, not an automated copy, staging, packaging, or deletion instruction.

## Audited physical inventory

Before these three isolation-planning documents were added, the JARVIS directory contained 12,811 files. Adding the documents produces an expected total of 12,814 files.

| Exclusive physical category | Before planning docs | After planning docs |
| --- | ---: | ---: |
| Runtime source | 68 | 68 |
| Compiled runtime | 206 | 206 |
| Tests | 45 | 45 |
| Documentation | 16 | 19 |
| Scripts | 6 | 6 |
| Configuration | 5 | 5 |
| Media source | 1 | 1 |
| Generated webview assets | 2 | 2 |
| Ignored dependency files | 12,454 | 12,454 |
| Release artifacts | 7 | 7 |
| Temporary files | 1 | 1 |
| Personal files | 0 | 0 |
| Machine-specific files | 0 | 0 |
| Unclassified files | 0 | 0 |
| **Total** | **12,811** | **12,814** |

Git-disposition counts before the planning documents were added:

- tracked files: 50;
- untracked and not ignored files: 93;
- ignored files: 12,668.

The three planning documents increase the untracked, non-ignored count to 96. Ignored files comprise dependencies, compiled output, VSIX artifacts, and the debug log.

## Allowlisted repository content

Every included file still requires content review.

### Runtime source

```text
src/**/*.ts
src/**/*.tsx
```

### Tests

```text
tests/**/*.test.cjs
```

### Build, validation, and release scripts

```text
scripts/build-webview.cjs
scripts/check-release-readiness.cjs
scripts/performance-budgets.cjs
scripts/test-performance.cjs
scripts/test-vsix-activation.cjs
scripts/vsix-activation-harness.cjs
```

### Configuration and package ownership

```text
.gitignore
.vscodeignore
package.json
package-lock.json
tsconfig.json
```

The project-local package manifest and lockfile are authoritative. The parent lockfile is not part of JARVIS.

### Documentation and governance

```text
README.md
CHANGELOG.md
LICENSE
docs/**/*.md
```

Future governance files may be added only through ordinary review:

```text
.github/workflows/**
.github/ISSUE_TEMPLATE/**
.github/PULL_REQUEST_TEMPLATE.md
CODE_OF_CONDUCT.md
SECURITY.md
```

These future paths are requirements placeholders, not existing files.

### Media and packaged webview assets

```text
media/jarvis.svg
media/missionTimeline.css
media/missionTimeline.js
```

`missionTimeline.css` and `missionTimeline.js` are generated production bundles consumed by the packaged extension. A future repository must choose and document one deterministic policy:

1. version the generated media assets and verify they match source; or
2. generate them during packaging and ensure the packaging environment always runs the build.

The present VSIX includes these files, so they cannot simply be omitted from the release artifact.

## Required to reproduce the VSIX

The minimum owned inputs are:

- `package.json` and `package-lock.json`;
- `tsconfig.json`;
- `.vscodeignore`;
- all `src/` TypeScript and TSX sources;
- all six `scripts/` files;
- `media/jarvis.svg`;
- documentation and `LICENSE` included by the package;
- supported Node.js, npm, and VS Code extension tooling installed from the lockfile.

The build produces:

- `out/**/*.js` runtime modules;
- `media/missionTimeline.js`;
- `media/missionTimeline.css`;
- the final `.vsix`.

No parent-directory source, package, lockfile, module, script, or asset is required by the inspected build.

## Explicit repository exclusions

Never version-control:

```text
node_modules/
out/
*.vsix
*.log
.vscode-test/
coverage/
.coverage/
.cache/
.pytest_cache/
**/__pycache__/
**/*.map
**/*.tmp
**/*~
**/.DS_Store
**/Thumbs.db
**/.env
**/.env.*
**/*.pem
**/*.key
**/*.p12
**/*.pfx
*.code-workspace
```

Also exclude:

- parent `.git/` data and Git metadata;
- sibling projects and gitlinks;
- parent lockfiles, caches, scripts, output, and agent state;
- temporary smoke-test profiles and workspaces;
- editor state and local settings unless a separately reviewed shared setting is intentional;
- credentials, tokens, prompts, private execution payloads, environment values, and source-derived private data;
- copied third-party branding or unverified Marketplace assets.

## Release artifact exclusions

The standalone repository may locally generate VSIX files, but they should remain ignored. Approved releases should store artifacts in the authorized release system with:

- source commit;
- package version;
- exact filename;
- SHA-256 checksum;
- byte size and packaged file count;
- certification result;
- signing or attestation data if later adopted.

## Sibling-owned content

These paths belong to other boundaries and must never enter the JARVIS repository:

```text
../AI-Smart-Attendance/**
../NightCode-JARVIS/**
../package-lock.json
../other.py
../stdout
../.agents/**
../.pytest_cache/**
```

## Review rule

A future migration should fail closed: a path not matched by this allowlist is excluded until a human assigns ownership. Do not add broad wildcard rules merely to make an unexplained file disappear.

# Repository isolation plan

## Purpose

This document plans a future, separately authorized migration of NightCode JARVIS into a standalone repository. It does not authorize or execute repository creation, copying, history rewriting, staging, commits, tags, pushes, releases, or publication.

## Current topology

```text
NightCode-Labs/                         parent Git worktree
├── .git/                               parent repository authority
├── AI-Smart-Attendance/                sibling Git repository and parent gitlink
├── NightCode-JARVIS/                   sibling Git repository and parent gitlink
├── jarvis-vscode-extension/            JARVIS project; no independent .git
├── other.py                            parent-owned file
└── stdout                              parent-owned file
```

The parent remote points to the JARVIS GitHub repository even though the parent tree contains multiple projects. The parent records the two sibling directories as gitlinks, but no usable `.gitmodules` mapping is present. No parent README or manifest establishes a formal monorepo contract. The safest interpretation is a development workspace that evolved into a multi-project repository rather than an intentional production monorepo.

## Repository boundaries

The future standalone JARVIS boundary is the current `jarvis-vscode-extension/` directory, subject to the allowlist and exclusions in [Release candidate file allowlist](RELEASE_CANDIDATE_FILE_ALLOWLIST.md).

The following remain outside that boundary:

- `AI-Smart-Attendance/`
- `NightCode-JARVIS/`
- parent-level source, output, caches, lockfiles, and agent configuration
- the parent `.git/` database

JARVIS has no nested `.git` directory or Git file. Both sibling project directories have their own Git directories.

## Migration rationale

Isolation is needed to provide:

- one repository authority for one product;
- reproducible status, commits, tags, and releases;
- independent CI, branch protection, issues, security policy, and release permissions;
- package provenance that maps one immutable source commit to one VSIX;
- elimination of sibling worktree noise and accidental cross-project commits;
- a clear contribution and maintenance boundary for a long-lived open-source project.

## History findings

JARVIS first appears in commit `4950f08` on 2026-07-21 in the commit titled `release: JARVIS v0.4.0 Verification Engine`.

Three committed revisions touch the JARVIS path:

1. `4950f08` — initial JARVIS path.
2. `fd368ae` — v0.6 implementation checkpoint.
3. `591e45c` — v0.6 release preparation.

All three commits modify only the `jarvis-vscode-extension/` path. Path filtering can therefore preserve a short, meaningful project history without splitting mixed commits. The large current implementation remains uncommitted and must be preserved separately before any history operation.

## Strategy comparison

| Strategy | Complexity | Data-loss risk | History | Reproducibility | Maintenance | Beginner friendliness | CI and release effect | Rollback | Scale |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A. Remain in parent | Low now, high later | Medium | Preserved | Poor while siblings share status | Coupled | Confusing | Cross-project risk remains | Easy | Poor |
| B. New repository with clean start | Low | Medium to high unless current files are independently verified | Lost or reduced to a note | Good after first commit | Simple | Strong | Simple new workflow | Easy if parent remains | Good |
| C. Extract path history in a disposable clone | Medium | Low with verified backups | Preserves all meaningful JARVIS commits | Strong | Independent | Good after migration | Clean standalone CI and releases | Strong because parent is untouched | Strong |
| D. Git subtree split | Medium | Low with verified backups | Preserves path commits with rewritten identities | Strong | Independent, but subtree concepts add operational knowledge | Moderate | Clean after split | Strong | Strong |

## Recommended strategy

Use **Strategy C: path-scoped history extraction in a disposable clone**, followed by a reviewed import of the current uncommitted candidate.

Reasons:

- The history contains only three JARVIS commits and none are mixed with sibling changes.
- Extraction preserves meaningful authorship and chronology.
- Filtering can place the project directly at the new repository root.
- A disposable clone keeps the current parent repository untouched.
- Verification can compare source manifests and content hashes before any remote is created.
- The result avoids ongoing subtree administration.

Strategy D is a viable fallback when only native Git tooling is permitted. Strategy B is simpler but unnecessarily discards clean history. Strategy A does not remove the release-isolation blocker.

## Prerequisites and manual decisions

Before execution, an authorized owner must decide:

- future repository name, recommended placeholder: `jarvis-vscode-extension`;
- Git hosting organization and repository owner;
- public or private visibility;
- default branch name and branch protection;
- whether the current uncommitted candidate is complete and approved;
- how legacy tags will be represented in the new repository;
- the first authorized version in the standalone repository;
- Marketplace publisher ownership and publication authority;
- security contact and disclosure workflow.

## Required backups

Create and verify these only during an authorized migration window:

1. A read-only backup of the parent Git object database or a bare mirror.
2. A content archive of the complete JARVIS directory, including untracked intended files but excluding disposable dependencies and build output.
3. A full status listing, tracked diff, untracked-file manifest, file sizes, and cryptographic checksums.
4. A record of HEAD, branches, remotes, annotated tag objects, and peeled tag targets.
5. A dependency lockfile checksum and exact VSIX checksum.
6. A second independently readable copy of the backup.

Do not proceed until restore and checksum verification have been demonstrated.

## Future execution outline

The authorized migration should:

1. Freeze feature work and record the source state.
2. Resolve or explicitly exclude sibling and parent changes.
3. Create verified backups outside the source worktree.
4. Create a disposable clone from the parent repository.
5. Extract only `jarvis-vscode-extension/` history and remove the directory prefix in the disposable clone.
6. Verify the three expected historical commits, authors, dates, and content.
7. Create the authorized empty destination repository.
8. Connect only the disposable extracted clone to the destination.
9. Import the reviewed current candidate without `node_modules`, `out`, logs, VSIX files, caches, personal files, or machine state.
10. Review the complete candidate diff and commit it only with explicit authorization.
11. Install dependencies from the local lockfile in a clean environment.
12. Run the full certification sequence and an exact clean-profile VSIX activation.
13. Configure CI, branch protection, security policy, issue templates, and release permissions.
14. Decide and create future tags only after source, artifact, version, and authorization align.
15. Leave the parent repository and its existing tags unchanged until independent archival policy is approved.

Exact future command families are listed as non-executing examples in [Migration checklist](MIGRATION_CHECKLIST.md).

## Tag handling

The parent `v0.6.0` annotated tag currently peels to `591e45c`. It must not be moved, deleted, or repointed.

History extraction rewrites commit identities because the directory prefix is removed. The new repository must record the mapping from original commit and tag objects to filtered commits. Do not recreate or publish `v0.6.0` in the new repository until an authorized owner decides whether it represents an archival migrated tag or whether the standalone repository starts with a later version. Never use the same version label for different unreviewed content.

## Sibling project handling

Sibling projects are not migration inputs. Their repositories, gitlinks, uncommitted state, parent lockfile, and parent cache/output files require separate owner review. JARVIS isolation must not delete, move, normalize, or repair them.

## Rollback

Rollback is straightforward when all work occurs in a disposable clone:

- stop before pushing if validation differs;
- discard only the disposable migration environment after its owner confirms backups;
- leave the parent repository, working tree, branches, remotes, and tags unchanged;
- if a destination repository was created, keep it private and empty or archive it according to owner policy;
- restart from verified backups rather than attempting to reverse history rewriting in place.

## Verification gates

The extracted candidate must pass:

- file-manifest and checksum comparison;
- commit-history and author/date mapping review;
- absence of sibling and parent files;
- absence of nested `.git` data;
- clean dependency installation from `package-lock.json`;
- lint, compile, 272-or-later full tests, package, activation, performance, release-readiness, and certification commands;
- production dependency audit;
- exact VSIX file-tree and byte-size recording;
- exact-artifact isolated-profile installation and activation;
- clean `git status`;
- documentation link, secret, personal-path, and package-content validation.

## Release impact

Isolation does not authorize a release. After migration:

- package version remains unchanged until separately approved;
- the old parent tag remains immutable;
- a new release candidate requires a clean standalone commit;
- the source commit, package version, VSIX checksum, tag, and release notes must agree;
- Marketplace submission remains blocked until publisher, assets, security contact, compatibility claims, and publication authority are verified.

## Future repository requirements

Recommended placeholders requiring owner approval:

- Repository name: `[APPROVE: jarvis-vscode-extension]`
- Visibility: `[APPROVE: public or private]`
- Default branch: `[APPROVE: main]`
- Development model: short-lived feature branches with reviewed pull requests
- CI: clean install, lint, compile, tests, package, VSIX activation, performance, release readiness, certification, dependency audit
- License: retain MIT only after ownership review
- Governance: contribution guide, code of conduct decision, issue and pull-request templates
- Security: private reporting route plus `SECURITY.md`
- Discussions: `[APPROVE: enabled or disabled]`
- Versioning: semantic versioning with immutable tags
- Release workflow: build from a clean protected commit and attach checksum-recorded artifacts
- Marketplace workflow: separate manual approval after publisher, assets, listing, version, tag, and VSIX are verified

# Migration checklist

## Use and authority

This checklist is for a future authorized migration window. Nothing here executes automatically. Commands are illustrative and must not be run until reviewed, adapted to a disposable environment, and explicitly authorized.

## 1. Decisions and ownership

- [ ] Approve the destination repository owner and name.
- [ ] Approve public or private visibility.
- [ ] Approve the default branch and branch-protection model.
- [ ] Assign a migration owner, reviewer, and rollback owner.
- [ ] Confirm the current JARVIS candidate is complete and freeze feature work.
- [ ] Decide whether the destination imports legacy tags, records mappings only, or begins tagging at a later version.
- [ ] Confirm that `v0.6.0` in the parent remains immutable.
- [ ] Approve the first future standalone package version separately.
- [ ] Verify license ownership.
- [ ] Select a private security-reporting contact.
- [ ] Decide issue templates, discussions, contribution policy, and code-of-conduct ownership.

## 2. Source-state evidence

- [ ] Record parent Git root, current branch, upstream, HEAD, remotes, tags, and reflog.
- [ ] Record full short and long status.
- [ ] Record staged, tracked, untracked, ignored, and sibling changes independently.
- [ ] Confirm no merge, rebase, cherry-pick, revert, or bisect is active.
- [ ] Export a tracked diff for review.
- [ ] Create a complete untracked-file manifest.
- [ ] Record file sizes and SHA-256 checksums.
- [ ] Record the package version, lockfile checksum, VSIX checksum, file count, and byte size.
- [ ] Confirm the three JARVIS history commits and their authors and dates.
- [ ] Confirm every JARVIS-touching historical commit remains path-scoped.

## 3. Verified backups

- [ ] Create a bare or mirrored backup of the parent Git database.
- [ ] Create a content backup of intended JARVIS files using the allowlist.
- [ ] Exclude dependencies, compiled output, logs, caches, VSIX files, secrets, and sibling projects.
- [ ] Store a second backup independently.
- [ ] Verify archive readability.
- [ ] Verify checksums against the source inventory.
- [ ] Perform a documented restore rehearsal before history processing.

## 4. Disposable history extraction

- [ ] Create a disposable migration workspace outside the source worktree.
- [ ] Clone from the verified parent backup, not from an unreviewed working tree.
- [ ] Confirm the disposable clone has no connection that permits accidental push.
- [ ] Run the approved path-extraction tool only inside the disposable clone.
- [ ] Retain only `jarvis-vscode-extension/`.
- [ ] Move the retained path to repository root as part of filtering.
- [ ] Verify exactly three expected historical commits.
- [ ] Verify authors, timestamps, messages, and file content.
- [ ] Record original-to-filtered commit mappings.
- [ ] Verify no sibling or parent path remains in any reachable tree.
- [ ] Verify no nested `.git` data exists.

Illustrative command families, **do not execute without authorization**:

```text
git clone --mirror <verified-parent-backup> <disposable-mirror>
git filter-repo --path jarvis-vscode-extension/ --path-rename jarvis-vscode-extension/: --force
git log --all --stat
git fsck --full
```

If `git filter-repo` is not approved, an authorized native-Git fallback may evaluate:

```text
git subtree split --prefix=jarvis-vscode-extension <source-branch>
```

Never run either command in the original parent repository.

## 5. Current candidate import

- [ ] Review all intended runtime files.
- [ ] Review all tests.
- [ ] Review all documentation and release scripts.
- [ ] Review generated webview assets against their source build.
- [ ] Confirm no unexpected or unknown file remains.
- [ ] Copy only allowlisted source content from the verified backup into the disposable extracted worktree.
- [ ] Confirm parent and sibling content is absent.
- [ ] Confirm `node_modules`, `out`, logs, VSIX files, caches, secrets, and machine state are absent.
- [ ] Review the complete candidate diff.
- [ ] Obtain explicit authorization before staging or committing.

Illustrative future review commands:

```text
git status --short
git diff --stat
git diff --check
git ls-files --others --exclude-standard
```

## 6. Destination repository preparation

- [ ] Create the destination only after owner, name, and visibility approval.
- [ ] Keep it private until migration verification is complete.
- [ ] Configure the remote only in the disposable extracted repository.
- [ ] Configure the approved default branch.
- [ ] Add branch protection and required reviews.
- [ ] Restrict tag and release creation.
- [ ] Configure least-privilege CI and Marketplace secrets.
- [ ] Add issue and pull-request templates.
- [ ] Establish `SECURITY.md` with the approved private contact.
- [ ] Decide whether Discussions are maintainable.
- [ ] Preserve MIT only after ownership confirmation.

Illustrative future command families:

```text
git remote add <approved-name> <approved-destination>
git push <approved-name> <approved-default-branch>
```

No push is permitted until all preceding review gates pass.

## 7. Clean reproducibility verification

- [ ] Use a clean machine, container, or isolated workspace.
- [ ] Install the approved Node.js and npm versions.
- [ ] Install dependencies from `package-lock.json` without using parent modules.
- [ ] Confirm no parent path is read during build.
- [ ] Run `npm run lint`.
- [ ] Run `npm run compile`.
- [ ] Run `npm test`.
- [ ] Run `npm run package`.
- [ ] Run `npm run test:vsix-activation`.
- [ ] Run `npm run test:performance`.
- [ ] Run `npm run test:release-readiness`.
- [ ] Run `npm run test:v1-certification`.
- [ ] Run `npm audit --omit=dev --audit-level=high`.
- [ ] Record exact test count, VSIX file count, byte size, and SHA-256.
- [ ] Install the exact VSIX into fresh user-data and extensions directories.
- [ ] Invoke `jarvis.open` and verify successful activation without missing modules.
- [ ] Verify a clean repository status after build artifacts are ignored.

## 8. Tag and release policy

- [ ] Leave the parent `v0.6.0` tag unchanged.
- [ ] Record original tag object, peeled commit, filtered commit, and content mapping.
- [ ] Decide whether legacy tags are archival metadata or recreated in the standalone namespace.
- [ ] Do not reuse a version for different candidate content.
- [ ] Approve package version before editing it.
- [ ] Build releases only from a clean protected commit.
- [ ] Create immutable annotated tags only after approval.
- [ ] Attach checksums and certification evidence to release records.
- [ ] Keep GitHub release authorization separate from Marketplace authorization.

## 9. CI and long-term workflow

- [ ] Configure deterministic dependency installation.
- [ ] Run lint, compile, full tests, packaging, activation, performance, release-readiness, and certification in CI.
- [ ] Add dependency and secret scanning with reviewed failure policies.
- [ ] Test supported operating systems before claiming compatibility.
- [ ] Use short-lived feature branches and reviewed pull requests.
- [ ] Protect the default branch and release tags.
- [ ] Keep one authority for mission state, revisions, persistence, settings, and execution.
- [ ] Require bounded resources, strict boundary validation, and presentation-only webviews.
- [ ] Treat the packaged VSIX as release truth.

## 10. Marketplace gate

- [ ] Verify publisher namespace ownership.
- [ ] Approve an original or clearly licensed Marketplace icon.
- [ ] Approve sanitized screenshots or demo.
- [ ] Confirm alt text and captions.
- [ ] Verify listing text and compatibility claims.
- [ ] Confirm private security contact.
- [ ] Confirm version, source commit, tag, VSIX, and changelog alignment.
- [ ] Obtain explicit Marketplace publication authorization.
- [ ] Publish only through the approved manual or protected workflow.

## 11. Cutover and rollback

- [ ] Announce a migration freeze and cutover window.
- [ ] Keep the parent repository unchanged during destination validation.
- [ ] Compare final source checksums with the approved manifest.
- [ ] Confirm CI and exact-artifact activation pass in the destination.
- [ ] Confirm maintainers can clone, build, package, and test without the parent.
- [ ] If any comparison fails, stop and discard only the disposable migration result after backup review.
- [ ] Do not repair failed extraction by rewriting the original repository.
- [ ] Resume from verified backups.
- [ ] Archive or document the parent path only after the standalone repository is accepted.

## Completion record

Migration is complete only when:

- [ ] the standalone repository is independently cloneable and buildable;
- [ ] all intended history and current work are accounted for;
- [ ] sibling and parent data are absent;
- [ ] source commit, version, tag policy, VSIX, and checksums are documented;
- [ ] all certification gates pass;
- [ ] rollback evidence is retained;
- [ ] owners explicitly approve the new repository as authoritative.

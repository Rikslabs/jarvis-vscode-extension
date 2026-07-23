# Release checklist

Stage 10 prepares release materials only. It does not publish, tag, or change version `0.6.0`.

## Repository state

- [ ] Review the complete worktree and account for every modified or untracked file.
- [ ] Confirm no unrelated repository or submodule changes are included.
- [ ] Confirm the intended commit and tag version before any future release operation.

## Metadata and documentation

- [ ] Run `npm run test:release-readiness`.
- [ ] Confirm package version remains `0.6.0` until a separately approved version change.
- [ ] Confirm publisher ownership and Marketplace namespace access.
- [ ] Review display name, description, categories, keywords, VS Code engine, commands, settings, keybindings, repository, homepage, and issue URL.
- [ ] Validate README and documentation links.
- [ ] Review current capabilities and limitations for factual accuracy.
- [ ] Confirm MIT license ownership and inclusion.
- [ ] Establish a private security-reporting contact before public release.

## Assets

- [ ] Confirm every asset is repository-owned or clearly licensed.
- [ ] Add and review a dedicated Marketplace-compatible icon.
- [ ] Add only sanitized, repository-owned screenshots or demos.
- [ ] Confirm useful alt text and captions for every included image.
- [ ] Scan assets for personal paths, accounts, private repositories, secrets, and unrelated applications.

## Quality and security

- [ ] `npm run lint`
- [ ] `npm run compile`
- [ ] `npm test`
- [ ] Run the dependency audit and review all findings; do not apply unrelated automatic upgrades during release preparation.
- [ ] Run a secret scan over tracked release files.
- [ ] Confirm boundary validation, sanitization, retention limits, and Workspace Trust behavior remain enabled.

## Package truth

- [ ] `npm run package`
- [ ] Inspect the exact VSIX file tree.
- [ ] Confirm required runtime modules, bundles, documentation, license, and Activity Bar icon are included.
- [ ] Confirm source, tests, scripts, maps, logs, coverage, local configuration, environment files, secrets, recordings, and old VSIX files are excluded.
- [ ] `npm run test:vsix-activation`
- [ ] `npm run test:performance`
- [ ] `npm run test:v1-certification`
- [ ] Install the exact VSIX into a clean supported VS Code profile.
- [ ] Smoke-test activation, sidebar opening, settings, keyboard opening, Repository Intelligence, and a non-mutating workflow.

## Final release authorization

- [ ] Confirm final package size and performance budgets.
- [ ] Confirm no command, setting, schema, or storage key was accidentally renamed.
- [ ] Confirm the target version and release notes.
- [ ] Obtain explicit authorization before tagging.
- [ ] Obtain explicit authorization before Marketplace upload or publication.

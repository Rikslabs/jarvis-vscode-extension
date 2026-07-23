# NightCode JARVIS

NightCode JARVIS is a local-first engineering assistant for Visual Studio Code. It combines streaming chat, repository intelligence, review, mission planning, preview-first editing, explicit approval, verification, and bounded recovery in one host-authoritative workspace.

NightCode JARVIS is an independent project. It is not affiliated with or endorsed by Marvel, Microsoft, Visual Studio Code, OpenAI, Ollama, or any model provider.

## Key capabilities

- Streaming chat through a configurable Ollama-compatible HTTP endpoint.
- Repository Intelligence derived from bounded repository metadata and the active workspace.
- Mission planning, review, explicit approval, single-step execution, activity, diagnostics, and history.
- Smart Code Review findings based on the existing intelligence snapshot.
- Architecture Explorer and cycle-safe Impact Analysis.
- Repository-specific Engineering Memory with versioned, bounded persistence.
- Deterministic search across repository projections, findings, memory, and mission history.
- Preview-first `WorkspaceEdit` application through the existing SafeEdit boundary.
- Whitelisted verification with Workspace Trust and explicit execution approval.
- Validated recovery checkpoints that never resume execution automatically.

## Architecture principles

JARVIS follows these permanent constraints:

- One authority per responsibility.
- Host-owned lifecycle, settings, revision, persistence, and command state.
- Presentation-only webview.
- Deterministic domain behavior where inputs are controlled.
- Bounded collections, caches, output, and persistence.
- Versioned persistence envelopes with strict validation.
- Explicit approval at edit and process-execution boundaries.
- The packaged VSIX is the release truth.

See [Architecture](docs/ARCHITECTURE.md), [Security](docs/SECURITY.md), [Recovery](docs/RECOVERY.md), and the [Final engineering audit](docs/FINAL_AUDIT.md).

## Requirements

- Visual Studio Code `1.85.0` or later.
- A platform supported by that VS Code release and Node.js APIs used by extensions.
- Access to a compatible Ollama HTTP endpoint for model-backed features.
- The configured model must already exist at that endpoint. JARVIS does not install models or packages.

The default endpoint is `http://localhost:11434` and the default model is `qwen2.5-coder:7b`. Remote endpoints are supported when deliberately configured; repository context sent to them is governed by that endpoint's operator and policies.

## Install from the packaged VSIX

Stage 10 does not publish to the Marketplace.

1. Build the VSIX with `npm run package`.
2. In VS Code, run **Extensions: Install from VSIX...**.
3. Select `jarvis-vscode-extension-0.6.0.vsix`.
4. Reload the extension host if VS Code requests it.

The repository does not claim another installation source until a Marketplace publisher and listing are verified.

## Open JARVIS

- Run **JARVIS: Open** from the Command Palette.
- Select the JARVIS Activity Bar container.
- Use `Ctrl+Alt+J` on Windows/Linux or `Cmd+Alt+J` on macOS.

## First-run workflow

1. Start the configured Ollama endpoint and ensure the selected model is available.
2. Open a trusted repository in VS Code.
3. Open JARVIS and verify its model status.
4. Refresh Repository Intelligence if no snapshot is available.
5. Plan or run a mission.
6. Review the mission plan, blockers, risk, and affected scope.
7. Approve explicitly.
8. Execute one step at a time from Mission Workspace.
9. Review activity, diagnostics, verification, and the final result.

Normal chat does not start editing or mission execution automatically.

## Repository Intelligence

Repository Intelligence displays bounded languages, frameworks, project layers, confirmed files, likely modules, entry points, tests, diagnostics, and context quality. Refresh occurs on explicit request or validated repository changes when automatic refresh is enabled.

The intelligence view does not expose source-file contents. Repository search operates over existing authoritative projections rather than building another source index.

## Mission Workspace

Mission Workspace shows the active plan, review, approval state, step progress, diagnostics, activity, and final result. The extension host validates every action against the current lifecycle and revision.

Execution is single-step: one click executes at most one approved step and returns control. There is no automatic continuation, retry, or replanning.

## Smart Code Review

Smart Code Review reports deterministic metadata-based observations for duplication indicators, large modules, dead-code indicators, dependency hotspots, basic security concerns, and maintainability. Findings can be filtered and exported as Markdown.

This is bounded engineering guidance, not a substitute for manual review or a source-code security audit.

## Architecture Explorer

Architecture Explorer visualizes entry points, layers, modules, files, tests, and confirmed or inferred relationships derived from Repository Intelligence. It supports search, selection, cycles, disconnected nodes, partial context, and bounded large-graph behavior.

## Impact Analysis

Impact Analysis traverses the existing architecture graph to estimate affected modules, entry points, tests, and dependency depth. Every result identifies confirmed or inferred evidence and confidence. It does not parse source code or predict runtime behavior.

## Engineering Memory

Engineering Memory stores bounded repository-specific decisions, mission summaries, review decisions, recurring findings, and user-authored preferences. Entries include provenance, confidence, evidence, state, and repository fingerprint.

Memory is stored in VS Code extension storage using a versioned persistence envelope. Source code, file contents, prompts, environment values, executor payloads, and secrets are excluded.

## Repository Search

Repository Search covers modules, files, layers, entry points, tests, review findings, memory, and history from existing projections. Results use deterministic ranking and bounded queries. Only confirmed workspace files can be opened, and the host validates containment before navigation.

## Settings and keyboard control

| Setting | Default | Bounds or values |
| --- | --- | --- |
| `jarvis.ollamaUrl` | `http://localhost:11434` | URL string; use only an endpoint you trust |
| `jarvis.ollamaModel` | `qwen2.5-coder:7b` | Model identifier string |
| `jarvis.missionHistoryLimit` | `20` | 1–100 summaries |
| `jarvis.reducedMotion` | `false` | Boolean |
| `jarvis.compactInterface` | `false` | Boolean |
| `jarvis.defaultRepositorySearchCategory` | `all` | `all`, `module`, `file`, `layer`, `entry`, `test`, `review`, `memory`, `history` |
| `jarvis.automaticRepositoryRefresh` | `false` | Boolean |
| `jarvis.maximumVisibleActivityEntries` | `100` | 5–100 |
| `jarvis.maximumVisibleSearchResults` | `50` | 5–50 |

Invalid settings fall back to host-owned defaults and cannot increase established runtime limits. Tabs, actions, filters, results, and details support keyboard operation. Reduced motion follows both the JARVIS setting and the operating-system preference.

## Recovery behavior

JARVIS stores a minimal, sanitized checkpoint for approved work. Recovery is repository-bound and never resumes edits, processes, tools, or mission execution automatically.

- Safe checkpoints require explicit confirmation.
- Ambiguous interruption during execution cannot be resumed.
- Cross-workspace, malformed, unsupported, and oversized checkpoints are rejected.
- Invalid recovery data is isolated until explicitly cleared.
- Recovery failures do not remove Mission History or Engineering Memory.

See [Recovery model](docs/RECOVERY.md).

## Commands

| Identifier | Command Palette title |
| --- | --- |
| `jarvis.open` | JARVIS: Open |
| `jarvis.newMission` | JARVIS: New Mission |
| `jarvis.explainCurrentFile` | JARVIS: Explain Current File |
| `jarvis.explainSelection` | JARVIS: Explain Selection |
| `jarvis.searchRepository` | JARVIS: Search Repository |
| `jarvis.planMission` | JARVIS: Plan Mission |
| `jarvis.previewProposedChanges` | JARVIS: Preview Proposed Changes |
| `jarvis.applyProposedChanges` | JARVIS: Apply Proposed Changes |
| `jarvis.cancelMission` | JARVIS: Cancel Mission |
| `jarvis.verifyWorkspace` | JARVIS: Verify Workspace |
| `jarvis.verifyCurrentMission` | JARVIS: Verify Current Mission |
| `jarvis.showVerificationReport` | JARVIS: Show Verification Report |
| `jarvis.runEngineeringMission` | JARVIS: Run Engineering Mission |
| `jarvis.showMissionHistory` | JARVIS: Show Mission History |
| `jarvis.clearMissionHistory` | JARVIS: Clear Mission History |
| `jarvis.focusMissionWorkspace` | JARVIS: Focus Mission Workspace |
| `jarvis.focusRepositorySearch` | JARVIS: Focus Repository Search |
| `jarvis.refreshRepositoryIntelligence` | JARVIS: Refresh Repository Intelligence |
| `jarvis.openMissionHistory` | JARVIS: Open Mission History |
| `jarvis.openEngineeringMemory` | JARVIS: Open Engineering Memory |
| `jarvis.reviewRecoverableWork` | JARVIS: Review Recoverable Work |
| `jarvis.confirmSafeRecovery` | JARVIS: Confirm Safe Recovery |
| `jarvis.abandonRecovery` | JARVIS: Abandon Recovery |
| `jarvis.clearInvalidRecoveryState` | JARVIS: Clear Invalid Recovery State |

## Privacy and local processing

- JARVIS contains no telemetry, analytics, tracking, or crash-reporting pipeline.
- Model requests go only to the configured Ollama endpoint.
- The localhost default supports local processing, but a configured remote endpoint receives bounded model context.
- Sensitive path classes are omitted and secret-like values are redacted before model-bound context. Redaction is defense in depth, not a guarantee that every proprietary secret format will be detected.
- Mission History, Engineering Memory, and recovery checkpoints use bounded VS Code extension storage.
- Persistent records exclude source contents, raw prompts, raw exceptions, terminal output, and environment values.
- Verification logs stay in the local VS Code output channel.

See [Security and trust boundaries](docs/SECURITY.md).

## Known limitations

- JARVIS is not autonomous and does not automatically continue, retry, replan, commit, push, or publish.
- File deletion and automatic directory creation are not supported by SafeEdit.
- Verification is restricted to internal descriptors but may run repository-defined build or test scripts after trust and approval checks.
- Model-backed features require a reachable compatible endpoint.
- Chat history is not persisted across VS Code restarts.
- Repository Intelligence and Smart Code Review are bounded metadata analyses, not complete semantic or security analysis.
- Recovery cannot reconstruct an unavailable execution authority and never silently resumes ambiguous work.
- A dedicated Marketplace icon and sanitized product screenshots are not yet available.

Future NightCode OS ideas are tracked separately in the [Roadmap](docs/ROADMAP.md) and are not current extension capabilities. Current certification status and real constraints are documented in [V1 certification evidence](docs/V1_CERTIFICATION.md) and [Known limitations](docs/KNOWN_LIMITATIONS.md).

## Troubleshooting

### Model unavailable

Confirm the configured endpoint is running, the model exists, and `jarvis.ollamaUrl` and `jarvis.ollamaModel` are correct.

### Repository view is empty or stale

Open a workspace folder and run **JARVIS: Refresh Repository Intelligence**. Automatic refresh is disabled by default.

### Verification is blocked

Confirm the workspace is trusted and approve the verification boundary. JARVIS does not bypass Workspace Trust.

### Recovery is degraded

Run **JARVIS: Review Recoverable Work**. Restore only a validated safe checkpoint; otherwise abandon it or clear an invalid checkpoint with the fixed recovery commands.

### Packaged extension does not activate

Run `npm run test:vsix-activation` against the newly generated VSIX and review the local extension-host output without sharing raw paths or secrets.

## Development and verification

See [Contributing](docs/CONTRIBUTING.md) for prerequisites and architectural constraints.

```text
npm install
npm run lint
npm run compile
npm test
npm run package
npm run test:vsix-activation
npm run test:performance
npm run test:release-readiness
npm run test:v1-certification
```

## License

Licensed under the repository's [MIT License](LICENSE).

## Marketplace asset status

The repository-owned `media/jarvis.svg` is used only as the Activity Bar icon. A dedicated Marketplace listing icon and sanitized screenshots or demos remain pending. No third-party character, franchise, provider, or product branding is included.

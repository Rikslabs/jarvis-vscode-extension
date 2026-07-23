# Compatibility matrix

## Interpretation

`PASS` means the current gate executed the stated check. `PASS WITH LIMITATION` means direct evidence exists but does not cover every environment. `NOT VERIFIED` means no physical execution was performed. This matrix is not a compatibility guarantee or support policy.

| Area | Status | Evidence and limitation |
| --- | --- | --- |
| VS Code engine floor | PASS | Manifest declares `^1.85.0`; the installed CLI is newer than the declared floor. |
| Extension module format | PASS | ES2022/CommonJS compilation and packaged entry loading pass. |
| Windows | PASS WITH LIMITATION | Compilation, tests, packaging, activation harness, performance checks, and isolated CLI smoke-test attempt were performed on Windows. |
| macOS | NOT VERIFIED | Platform-neutral path handling and non-Windows process branches received code review only. |
| Linux | NOT VERIFIED | Platform-neutral path handling and non-Windows process branches received code review only. |
| Node runtime | PASS WITH LIMITATION | The extension uses the Node runtime supplied by the tested VS Code host; older independent Node versions are not claimed. |
| Empty workspace | PASS | Existing tests cover missing workspace context and safe non-execution behavior. |
| Single-root workspace | PASS | Existing repository-context and execution tests cover single-root selection. |
| Multi-root workspace | PASS WITH LIMITATION | Active-editor workspace selection and first-folder fallback are tested; unusual remote providers are not certified. |
| Missing Git repository | PASS WITH LIMITATION | Core analysis uses workspace metadata and does not require Git; every non-Git project shape is not exhaustively tested. |
| Untrusted workspace | PASS | Verification is blocked without process spawn; read-only projections remain bounded. |
| No configured or unavailable AI provider | PASS WITH LIMITATION | Activation and health/error containment are tested; model-backed operations remain unavailable until a compatible endpoint responds. |
| Local VSIX entry loading | PASS | The packaged activation harness loads the exact extension entry without missing runtime modules. |
| Isolated clean-profile installation | PASS WITH LIMITATION | The exact final VSIX installed into fresh user-data and extension directories, was discoverable as version `0.6.0`, and contributed `jarvis.open`. The installed manifest and logs showed no startup exception or missing module, but successful activation of the exact final artifact could not be established after the isolated CLI reused a background Code instance; exact-artifact activation is therefore `NOT VERIFIED`. |
| Remote or virtual filesystems | NOT VERIFIED | No physical SSH, container, WSL, or virtual-workspace matrix was executed. |
| Accessibility technology | NOT VERIFIED | Keyboard, semantic, focus, live-region, and reduced-motion behavior are tested in code; no external assistive-technology audit was performed. |

## Runtime assumptions

- VS Code provides the supported extension-host Node runtime and VS Code API.
- Model-backed features require a reachable, compatible Ollama-style endpoint.
- Repository verification can execute approved repository-controlled npm scripts; Workspace Trust and explicit approval remain required.
- SafeEdit operates through VS Code workspace APIs and enforces workspace containment.
- No Git installation is required for activation or read-only repository intelligence.

## Platform review notes

- Paths use Node and VS Code path/URI APIs rather than hard-coded separators.
- Windows verification resolves command shims through a fixed `cmd.exe` descriptor with fixed arguments and `shell: false`.
- Non-Windows verification uses process groups and direct executable invocation; physical signal-behavior validation remains pending.
- Case sensitivity, symlink permissions, remote URI providers, and platform-specific process termination remain residual compatibility risks outside the tested Windows environment.

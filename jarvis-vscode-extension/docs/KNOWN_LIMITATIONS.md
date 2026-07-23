# Known limitations

## Model and network

- Model-backed features require a reachable Ollama-compatible endpoint and an available configured model.
- The localhost default supports local use, but users may configure a remote endpoint. Bounded model context is then transferred to that endpoint.
- Endpoint compatibility beyond the implemented Ollama API shape is not guaranteed.
- Chat conversation history is not persisted across extension restart.

## Mission execution

- JARVIS executes one approved mission step per action.
- It does not automatically continue, retry, replan, repair, commit, push, publish, or install packages.
- Failed and completed mission steps are immutable in the current lifecycle.
- Pause and cancellation occur at supported host boundaries; already-started external effects cannot always be reversed.
- Recovery cannot determine whether an interrupted external effect completed. Ambiguous execution checkpoints cannot resume.

## SafeEdit and verification

- SafeEdit supports text-file creation and modification; deletion is rejected.
- SafeEdit does not create missing parent directories automatically.
- Secret detection is pattern-based and cannot cover every private or proprietary credential form.
- Verification uses a fixed descriptor set. It is not a general-purpose test runner.
- Approved npm build and test scripts execute repository-controlled code.
- Verification results describe the checks actually run and do not prove complete correctness or security.

## Repository analysis

- Repository Intelligence, Smart Code Review, Architecture Explorer, and Impact Analysis use bounded repository metadata and established projections.
- They do not provide complete semantic analysis, exhaustive dependency discovery, dead-code proof, vulnerability scanning, or runtime tracing.
- Confirmed and inferred relationships can be incomplete when repository context is partial or oversized.
- Search does not index source contents.

## Persistence and recovery

- Mission History, Engineering Memory, and recovery are stored through VS Code extension storage and are not cloud-synchronized by JARVIS.
- Repository fingerprints prevent known cross-workspace restoration but are not cryptographic attestations of repository content.
- Unsupported persistence versions fail closed and may require explicit cleanup.
- Recovery confirmation cannot reconstruct an unavailable original execution authority.

## Compatibility and accessibility

- The declared compatibility floor is VS Code 1.85.0.
- Stage 11 executed on Windows. macOS and Linux branches received code review but were not physically executed.
- Empty, single-root, and multi-root workspace behavior is tested, but unusual remote filesystems and extension hosts are not certified.
- Keyboard, semantic, focus, live-region, reduced-motion, and contrast-sensitive styles are tested in code. No external assistive-technology or formal WCAG audit was performed.

## Release status

- The working package remains version `0.6.0`.
- A dedicated Marketplace icon, sanitized screenshots/demo, verified Marketplace publisher access, private vulnerability-reporting contact, clean release worktree, and organizational release authorization remain pending.
- No v1 release, compatibility guarantee, Marketplace availability, or support SLA is claimed.

# Future v1 certification evidence

## Verdict

**Technical eligibility: PASS WITH LIMITATION**

**Public v1 release approval: BLOCKED**

The current codebase is eligible for a future organizational release decision after the documented blockers are resolved. This document does not authorize a version bump, commit, tag, upload, Marketplace submission, publication, or production guarantee.

## Certification checklist

| Area | Status | Evidence or limitation |
| --- | --- | --- |
| Architecture authority integrity | PASS | One host mission authority, execution chain, revision stream, and persistence envelope remain. |
| Extension activation | PASS | Exact packaged entry loads without missing runtime modules. |
| Activation failure containment | PASS | Startup exceptions are sanitized and partial subscriptions are disposed. |
| Command contribution parity | PASS | Deterministic release validation compares all registered and contributed identifiers. |
| Settings validation and limits | PASS | Typed defaults, live changes, invalid fallback, and maximum bounds are tested. |
| Mission lifecycle | PASS | Legal transitions are explicit; terminal transitions and invalid execution states fail closed. |
| Single-step execution | PASS | Exactly one executor invocation, no loop, retry, replan, or hidden continuation. |
| Execution ownership and disposal | PASS | Lease cleanup, workspace invalidation, provider disposal, and verification cancellation are tested. |
| SafeEdit boundary | PASS WITH LIMITATION | Workspace and content protections pass; pattern-based secret detection is not exhaustive. |
| Verification boundary | PASS WITH LIMITATION | Fixed descriptors, trust, approval, timeout, and cancellation pass; approved repository scripts remain repository-controlled code. |
| Persistence envelopes | PASS | Legacy migration, version rejection, corruption handling, and deterministic saving pass. |
| Recovery | PASS | Matching, bounded, explicit, idempotent recovery passes; ambiguous execution cannot resume. |
| Repository Intelligence | PASS WITH LIMITATION | Deterministic bounded metadata projection; not full semantic source analysis. |
| Code Review and architecture projections | PASS WITH LIMITATION | Deterministic graph-derived guidance; not formal security or correctness analysis. |
| Repository Search navigation | PASS | Host-validated confirmed files and workspace containment are tested. |
| Webview security | PASS | CSP, nonce, strict messages, stale revisions, host authority, and presentation-only behavior pass. |
| Accessibility | PASS WITH LIMITATION | Semantic, keyboard, focus, live-region, and reduced-motion tests pass; no external assistive-technology audit was performed. |
| Performance and resources | PASS | Existing budgets, cache bounds, lease cleanup, and disposal metrics pass. |
| Windows compatibility | PASS WITH LIMITATION | Current environment and platform-specific tests pass; no broad hardware matrix was used. |
| macOS compatibility | NOT VERIFIED | Code review only; no physical macOS execution. |
| Linux compatibility | NOT VERIFIED | Code review only; no physical Linux execution. |
| Clean VS Code profile install | NOT VERIFIED | Packaged activation harness passes; manual clean-profile installation remains pending. |
| Runtime dependency audit | PASS | Production dependency audit reports no known vulnerabilities at audit time. |
| Marketplace assets and publisher | BLOCKED | Publisher access, icon, screenshots/demo, and final authorization remain unresolved. |
| Version and tag alignment | BLOCKED | Working tree differs from the existing `v0.6.0` tag; version change is not authorized. |

## Certification command

```text
npm run test:v1-certification
```

The command orchestrates lint, full tests and compile, package creation, exact VSIX activation, performance budgets, and release-readiness validation. Dependency audit and worktree review remain explicit separate release checks because registry state and repository cleanliness are external to deterministic code behavior.

## Decision boundary

Passing this technical command means locally verifiable engineering gates passed for the inspected working tree. It does not:

- Approve v1 branding or versioning.
- Prove physical compatibility on untested platforms.
- Replace manual security review or penetration testing.
- Verify Marketplace publisher ownership.
- Authorize a commit, tag, upload, publication, or release.

See [Final audit](FINAL_AUDIT.md), [Known limitations](KNOWN_LIMITATIONS.md), and [Release checklist](RELEASE_CHECKLIST.md).

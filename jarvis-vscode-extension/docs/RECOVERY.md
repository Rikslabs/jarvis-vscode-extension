# Recovery model

## Purpose

Mission recovery preserves the minimum sanitized host-owned state needed to present interrupted approved work after extension or webview interruption. It does not create another mission lifecycle or execution coordinator.

## Schema

- Envelope schema: `jarvis.mission-recovery`
- Envelope version: `1`
- Existing storage key: `jarvis.missionRecovery`
- Maximum serialized checkpoint: 64 KiB
- Maximum stored execution events: 20
- Maximum stored step results: 100
- Maximum explicit recovery confirmations: 3

The payload contains stable mission and checkpoint identifiers, repository identity and fingerprint, checkpoint phase, timestamp, recovery-attempt count, a sanitized mission projection, review, bounded results, and bounded activity.

Mission objectives, prompts, source contents, paths, raw exceptions, terminal output, environment values, executor objects, and output payloads are excluded.

## Phases

- `ready`: approval or a completed non-terminal step produced a safe checkpoint.
- `executing`: a checkpoint was written before creating the one-step execution lease.

An `executing` checkpoint found after interruption is ambiguous. JARVIS does not infer whether external effects completed, so it cannot be resumed and must be explicitly abandoned.

## Validation

A checkpoint is eligible for review only when:

- The envelope schema and version are supported.
- The payload passes strict validation and size limits.
- Mission and review identifiers agree.
- The active repository identity and fingerprint match.
- The recovery-attempt limit has not been exceeded.
- The checkpoint is in the `ready` phase.

Unknown, unsupported, malformed, oversized, and cross-workspace records do not become mission state. Invalid records cannot be overwritten by normal checkpoint saves; the fixed cleanup command is required.

## User flow

1. Run **JARVIS: Review Recoverable Work**.
2. Inspect the accessible recovery status in Mission Workspace.
3. For a valid safe checkpoint, run **JARVIS: Confirm Safe Recovery**.
4. Confirmation restores the host projection without executing.
5. If the original execution authority is unavailable, execution remains disabled.
6. Run **JARVIS: Abandon Recovery** for unwanted or ambiguous work.
7. Run **JARVIS: Clear Invalid Recovery State** only for isolated invalid data.

All recovery actions are idempotent, bounded, host-validated, and registered as fixed commands.

## Workspace and shutdown behavior

Workspace changes invalidate repository identity, clear stale presentation projections, and detach the active bounded execution lease. A checkpoint from another repository is never restored.

On terminal mission completion or failure, the checkpoint is cleared. Mission History and Engineering Memory remain independent and available if recovery data is corrupt.

## Migration expectations

Recovery uses the shared persistence envelope. Schema version changes require an explicit payload validator and migration decision. Unknown schemas and unsupported versions must continue to fail closed; they must not be silently rewritten.

# Architecture

## Authorities

NightCode JARVIS keeps one production authority for each responsibility:

| Responsibility | Authority |
| --- | --- |
| Mission lifecycle | Mission domain and `MissionStateMachine` |
| Review and approval | `MissionReviewService` and host-owned approved mission |
| Single-step execution | `MissionActionBridge` and `MissionExecutionEngine` |
| Executor selection | Production `ExecutorRegistry` composition |
| Engineering step orchestration | `EngineeringExecutor` |
| Repository context | `RepositoryContextService` |
| Repository projections | `RepositoryIntelligenceService` and controller |
| Settings and commands | VS Code extension host |
| Revision ordering | `JarvisChatProvider` timeline revision |
| Persistence | Repository-owned stores using `PersistedRecord<T>` |
| UI rendering | Presentation-only React webview |

Compatibility commands continue to delegate to the existing `EngineeringAgent`; they do not create another timeline execution authority.

## Production runtime chains

### Mission Workspace

```text
validated webview action
  -> JarvisChatProvider
  -> MissionActionBridge
  -> MissionReviewService or MissionExecutionEngine
  -> createExecutorRegistry()
  -> EngineeringExecutor
  -> repository context
  -> proposal generation
  -> SafeEdit
  -> Verification
  -> sanitized MissionStepResult
  -> authoritative revision projection
```

One user action executes at most one approved mission step. The engine does not loop, retry, replan, or continue automatically.

### Repository engineering data

```text
RepositoryContextService
  -> RepositoryIntelligenceService snapshot
  -> architecture graph
  -> code-review / impact / search projections
  -> MissionActionBridge
  -> validated timeline projection
  -> presentation-only webview
```

Architecture, impact, code review, and search derive from the established snapshot. They do not create another scanner or read source contents for their UI projections.

### Recovery

```text
approved host mission state
  -> sanitized recovery checkpoint
  -> PersistedRecord envelope
  -> VS Code globalState
  -> schema and repository validation
  -> explicit host recovery command
  -> restored projection without automatic execution
```

See [Recovery](RECOVERY.md).

## Host and webview boundary

The extension host owns mission state, settings, commands, repository identity, persistence, navigation, revisions, and execution. The webview receives bounded projections and sends only strictly validated action messages. It cannot submit mission objects, paths, executor payloads, settings, or arbitrary command identifiers.

The webview uses a nonce-based Content Security Policy and media-only local resource roots. Rendered values use React text rendering rather than untrusted HTML insertion.

## Persistence

Persisted repositories use the shared envelope:

```ts
interface PersistedRecord<T> {
  schema: string;
  version: number;
  createdAt: number;
  updatedAt: number;
  payload: T;
}
```

Each repository owns its payload validator, schema name, storage key, migration from supported legacy payloads, retention limit, and corruption handling. Unknown schemas, unsupported versions, and corrupt payloads are ignored or isolated without mutating unrelated repositories.

Current persisted projections include bounded mission history, engineering memory, and mission recovery. Source contents, prompts, environment values, mutable executor objects, and raw exceptions are excluded.

## Resource ownership

Commands, listeners, output channels, webview providers, verification services, and provider resources are registered through the VS Code extension context and disposed on shutdown. Execution leases are scoped to one step and disposed on completion, failure, or workspace invalidation.

Resource and performance budgets are documented in [Performance](PERFORMANCE.md).

## Engineering constraints

- One authority per responsibility.
- Host-owned state and revisions.
- Presentation-only webview.
- Dependency injection at execution boundaries.
- Deterministic domain behavior.
- Bounded caches, collections, messages, output, and persistence.
- Versioned storage and strict boundary validation.
- No automatic mission continuation, retry, or replanning.
- Packaged VSIX activation is required release evidence.

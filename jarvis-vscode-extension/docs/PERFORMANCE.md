# Performance and resource budgets

`npm run test:performance` exercises the packaged VSIX and deterministic metadata-only fixtures for small, medium, cyclic, and oversized repository projections.

## Regression budgets

| Measurement | Budget |
| --- | ---: |
| Packaged activation | 1,000 ms |
| Timeline bundle | 300,000 bytes |
| Timeline parse/compile | 500 ms |
| VSIX | 300,000 bytes |
| Small intelligence snapshot | 75 ms |
| Medium intelligence snapshot | 150 ms |
| Oversized intelligence snapshot | 250 ms |
| Architecture generation | 100 ms |
| Impact traversal | 75 ms |
| Retained heap after stress and cleanup | 20 MB |

The command prints the measured values for the current machine and package. Those emitted measurements are verification evidence, not cross-platform performance guarantees.

## Resource checks

The performance suite covers repeated repository refreshes, workspace switching, webview recreation, and execution-lease creation and disposal. It asserts:

- Architecture cache: 10 graphs.
- Smart Code Review cache: 20 reviews.
- Impact cache: 50 analyses.
- Activity retention: 100 runtime events.
- Mission History: 50 terminal summaries.
- Recovery checkpoint: 64 KiB, 20 events, and 100 results.
- No active execution leases after cleanup.
- No extension-owned listeners or disposables after shutdown.

Thresholds allow slower CI and synchronized workspaces while detecting material regressions. Correctness, validation, sanitization, and collection limits must not be weakened to satisfy a budget.

# Task Progress: Fix Repository Intelligence Reset After Sidebar Switch

## Investigation Phase
- [x] Read JarvisChatProvider.ts - understand webview lifecycle
- [x] Read RepositoryIntelligenceController.ts - understand snapshot caching
- [x] Read RepositoryIntelligenceService.ts - understand snapshot generation
- [x] Read MissionActionBridge.ts - understand model publishing
- [x] Read extension.ts - understand initialization and handler setup
- [x] Read webviewMessageContract.ts - understand message types
- [x] Read media/missionTimeline.js - understand React webview rendering
- [x] Read tests/repositoryIntelligence.test.cjs - understand existing tests

## Root Cause Analysis
- [x] Identify the exact defect
- [x] Determine extension-host vs React-side failure

## Implementation
- [ ] Add `retainContextWhenHidden: true` to webview options
- [ ] Add `onDidChangeVisibility` handler to JarvisChatProvider
- [ ] Update `_webviewReadyHandler` in extension.ts to republish cached snapshot
- [ ] Add guarded state transitions to RepositoryIntelligenceController

## Testing
- [ ] Add regression tests
- [ ] Run compile
- [ ] Run lint
- [ ] Run targeted tests
- [ ] Run full test suite

## Verification
- [ ] Manual verification instructions
- [ ] Final report
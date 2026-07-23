import React, { useMemo, useState } from 'react';
import type { RepositoryIntelligenceSnapshot } from '../../services/RepositoryIntelligenceService';

export function filterRepositoryInsights(snapshot: RepositoryIntelligenceSnapshot, query: string) {
  const needle = query.trim().toLocaleLowerCase();
  return needle ? snapshot.insights.filter((item) => `${item.path} ${item.explanation} ${item.kind}`.toLocaleLowerCase().includes(needle)) : snapshot.insights;
}

export function RepositoryIntelligence({ snapshot, onRefresh }: { readonly snapshot?: RepositoryIntelligenceSnapshot; readonly onRefresh?: () => void }): React.JSX.Element {
  const [query, setQuery] = useState('');
  const insights = useMemo(() => snapshot ? filterRepositoryInsights(snapshot, query) : [], [snapshot, query]);
  const state = snapshot?.state ?? 'empty';
  return <section className="repository-intelligence" aria-label="Repository intelligence">
    <header><div><span>REPOSITORY INTELLIGENCE</span><small>{state.toUpperCase()}</small></div>
      <button disabled={state === 'loading'} onClick={onRefresh}>Refresh</button>
    </header>
    {state === 'loading' && <p role="status">Analyzing authoritative repository metadata…</p>}
    {state === 'failed' && <p role="alert">Repository intelligence is unavailable. Refresh to try again.</p>}
    {state === 'stale' && <p role="status">Repository metadata changed. Refresh to update this snapshot.</p>}
    {state === 'partial' && <p role="status">Repository intelligence is available with partial context.</p>}
    {state === 'ready' && <p role="status">Repository intelligence is ready.</p>}
    {(!snapshot || state === 'empty') && state !== 'loading' && state !== 'failed' && <p>No repository metadata is available for this workspace.</p>}
    {snapshot && snapshot.insights.length > 0 && <>
      <div className="intelligence-groups">
        <InsightGroup label="Languages" values={snapshot.languages} /><InsightGroup label="Frameworks" values={snapshot.frameworks} />
        <InsightGroup label="Project layers" values={snapshot.projectLayers} /><InsightGroup label="Likely modules" values={snapshot.likelyModules} />
        <InsightGroup label="Entry points" values={snapshot.entryPoints} /><InsightGroup label="Tests" values={snapshot.tests} />
      </div>
      <label className="intelligence-search">Search modules and files<input type="search" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
      <ul className="intelligence-insights">{insights.map((item) => <li key={`${item.kind}:${item.path}`}><span>{item.kind}</span><strong>{item.path}</strong><p>{item.explanation}</p></li>)}</ul>
    </>}
    {snapshot && <footer>Context quality: <strong>{snapshot.contextQuality}</strong> · Updated <time dateTime={snapshot.generatedAt}>{snapshot.generatedAt.replace('T', ' ').slice(0, 19)}</time></footer>}
    {snapshot?.diagnostics.length ? <ul className="intelligence-diagnostics">{snapshot.diagnostics.map((item, index) => <li key={`${snapshot.workspaceId}:${index}`}>{item}</li>)}</ul> : null}
  </section>;
}

function InsightGroup({ label, values }: { readonly label: string; readonly values: readonly string[] }): React.JSX.Element {
  return <div><small>{label}</small><p>{values.length ? values.join(', ') : 'Not detected'}</p></div>;
}

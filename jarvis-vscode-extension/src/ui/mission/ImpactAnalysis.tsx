import React from 'react';
import type { RepositoryImpactAnalysis } from '../../services/RepositoryIntelligenceService';

export function ImpactAnalysis({ analysis }: { readonly analysis?: RepositoryImpactAnalysis }): React.JSX.Element {
  return <section className="impact-analysis" aria-label="Impact analysis">
    <header><span>IMPACT ANALYSIS</span>{analysis?.truncated && <strong>BOUNDED RESULT</strong>}</header>
    {!analysis ? <p>Select an architecture node and analyze its impact.</p> : <>
      <div className="impact-summary"><span>{analysis.affectedModuleIds.length} modules</span><span>{analysis.affectedEntryPointIds.length} entry points</span><span>{analysis.affectedTestIds.length} tests</span><span>depth {analysis.dependencyDepth}</span></div>
      {analysis.impacts.length === 0 ? <p>No downstream impacts are represented by the current graph.</p> : <ol>{analysis.impacts.map((impact) => <li key={impact.nodeId} className={`impact-item impact-item--${impact.confidence}`}>
        <header><strong>{impact.label}</strong><span>{impact.kind} · depth {impact.depth}</span></header>
        <div><small>{impact.evidenceType}</small><small>{impact.confidence} confidence</small></div>
        <p>{impact.explanation}</p>
        <details><summary>Evidence</summary><ul>{impact.evidence.map((evidence) => <li key={`${evidence.sourceType}:${evidence.sourceId}`}><strong>{evidence.evidence}</strong> — {evidence.explanation}</li>)}</ul></details>
      </li>)}</ol>}
    </>}
  </section>;
}

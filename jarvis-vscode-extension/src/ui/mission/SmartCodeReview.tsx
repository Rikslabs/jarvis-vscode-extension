import React, { useMemo, useState } from 'react';
import type { CodeReviewCategory, CodeReviewResult, CodeReviewSeverity, RepositoryIntelligenceSnapshot } from '../../services/RepositoryIntelligenceService';

type FindingFilter = 'all' | CodeReviewSeverity | CodeReviewCategory;

export function filterCodeReview(review: CodeReviewResult, filter: FindingFilter) {
  return filter === 'all' ? review.findings : review.findings.filter((finding) => finding.severity === filter || finding.category === filter);
}

export function SmartCodeReview({ snapshot, review, onReview, onExport }: {
  readonly snapshot?: RepositoryIntelligenceSnapshot;
  readonly review?: CodeReviewResult;
  readonly onReview?: (selectedFiles: readonly string[]) => void;
  readonly onExport?: () => void;
}): React.JSX.Element {
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [filter, setFilter] = useState<FindingFilter>('all');
  const findings = useMemo(() => review ? filterCodeReview(review, filter) : [], [review, filter]);
  const grouped = useMemo(() => groupFindings(findings), [findings]);
  const available = Boolean(snapshot && ['ready', 'partial'].includes(snapshot.state));
  const toggle = (file: string): void => setSelected((current) => current.includes(file) ? current.filter((item) => item !== file) : [...current, file].sort());
  return <section className="smart-code-review" aria-label="Smart code review">
    <header><div><span>SMART CODE REVIEW</span><small>READ-ONLY METADATA REVIEW</small></div><button disabled={!review} onClick={onExport}>Export Markdown</button></header>
    {snapshot?.confirmedFiles.length ? <details><summary>Select files ({selected.length || 'repository'})</summary><ul>{snapshot.confirmedFiles.map((file) => <li key={file}><label><input type="checkbox" checked={selected.includes(file)} onChange={() => toggle(file)} />{file}</label></li>)}</ul></details> : null}
    <div className="review-actions"><button disabled={!available} onClick={() => onReview?.([])}>Review repository</button><button disabled={!available || selected.length === 0} onClick={() => onReview?.(selected)}>Review selected files</button></div>
    {!review && <p>Run a review to inspect deterministic indicators from the current repository snapshot.</p>}
    {review && <>
      <div className="review-filters"><select aria-label="Filter findings" value={filter} onChange={(event) => setFilter(event.target.value as FindingFilter)}>
        <option value="all">All findings</option>{(['high', 'medium', 'low', 'info', 'duplication', 'large_module', 'dead_code', 'dependency_hotspot', 'security', 'maintainability'] as const).map((value) => <option key={value} value={value}>{value.replace(/_/g, ' ')}</option>)}
      </select><small>{findings.length} findings</small></div>
      {findings.length === 0 && <p>No metadata-based findings matched this filter.</p>}
      {[...grouped].map(([category, items]) => <section className="review-group" key={category}><h3>{category.replace(/_/g, ' ')}</h3><ul>{items.map((finding) => <li key={finding.id} className={`review-finding review-finding--${finding.severity}`}><header><strong>{finding.severity}</strong><code>{finding.location}</code></header><p>{finding.explanation}</p><small>Recommended: {finding.recommendedAction}</small></li>)}</ul></section>)}
    </>}
  </section>;
}

function groupFindings(findings: CodeReviewResult['findings']): Map<CodeReviewCategory, CodeReviewResult['findings']> {
  const groups = new Map<CodeReviewCategory, CodeReviewResult['findings']>();
  for (const finding of findings) groups.set(finding.category, [...(groups.get(finding.category) ?? []), finding]);
  return groups;
}

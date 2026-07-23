import React, { useEffect, useState } from 'react';
import type { RepositorySearchCategory, RepositorySearchModel } from '../../services/RepositorySearchService';

export function RepositorySearch({ model, repositoryId, repositoryFingerprint, defaultCategory = 'all', onSearch, onNavigate }: {
  readonly model?: RepositorySearchModel;
  readonly repositoryId?: string;
  readonly repositoryFingerprint?: string;
  readonly onSearch?: (query: string, category?: RepositorySearchCategory) => void;
  readonly onNavigate?: (resultId: string) => void;
  readonly defaultCategory?: RepositorySearchCategory | 'all';
}): React.JSX.Element | null {
  const [query, setQuery] = useState(model?.query ?? '');
  const [category, setCategory] = useState<RepositorySearchCategory | ''>(model?.category ?? (defaultCategory === 'all' ? '' : defaultCategory));
  useEffect(() => {
    if (!model?.category) setCategory(defaultCategory === 'all' ? '' : defaultCategory);
  }, [defaultCategory, model?.category]);
  if (!repositoryId || !repositoryFingerprint) return null;
  const selected = model?.results.find((result) => result.id === model.selectedResultId);
  return <section id="repositorySearch" tabIndex={-1} className="repository-search" aria-label="Repository search and navigation" onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.currentTarget.querySelector<HTMLInputElement>('input')?.focus(); } }}>
    <header><div><p className="mission-eyebrow">REPOSITORY SEARCH</p><h3>Engineering data</h3></div><span>Model v1</span></header>
    <form onSubmit={(event) => { event.preventDefault(); onSearch?.(query, category || undefined); }}>
      <select aria-label="Search category" value={category} onChange={(event) => setCategory(event.target.value as RepositorySearchCategory | '')}>
        <option value="">All categories</option>{CATEGORIES.map((item) => <option key={item} value={item}>{item}</option>)}
      </select>
      <input aria-label="Repository search query" maxLength={100} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search modules, files, findings, memories…" />
      <button type="submit">Search</button>
    </form>
    {model && <p>{model.results.length} results for “{model.query || 'all engineering data'}”</p>}
    {selected && <aside className="repository-search-selection"><strong>{selected.title}</strong><p>{selected.context}</p><small>{selected.source} · {selected.evidence}</small></aside>}
    <ol>{model?.results.map((result) => <li key={result.id} className={result.id === model.selectedResultId ? 'is-selected' : undefined}>
      <div><strong>{result.title}</strong><span>{result.category} · {result.evidence}</span></div><p>{result.context}</p><small>{result.source}</small>
      <button className="button-secondary" onClick={() => onNavigate?.(result.id)}>{NAVIGATION_LABELS[result.navigation]}</button>
    </li>)}</ol>
  </section>;
}

const CATEGORIES: readonly RepositorySearchCategory[] = ['module', 'file', 'layer', 'entry', 'test', 'review', 'memory', 'history'];
const NAVIGATION_LABELS = {
  open_file: 'Open File', select_architecture: 'Inspect Architecture', select_review: 'Inspect Finding', select_memory: 'Inspect Memory', select_history: 'Inspect History',
} as const;

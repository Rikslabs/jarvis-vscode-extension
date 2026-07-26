import React, { useState } from 'react';
import type { EngineeringMemoryCategory, EngineeringMemoryEntry } from '../../services/EngineeringMemoryRepository';

export interface EngineeringMemoryViewModel {
  readonly repositoryId: string;
  readonly repositoryFingerprint: string;
  readonly entries: readonly EngineeringMemoryEntry[];
  readonly category?: EngineeringMemoryCategory;
  readonly keyword?: string;
}

export function EngineeringMemory({ model, onSearch, onStateChange, onSave, onUse }: {
  readonly model?: EngineeringMemoryViewModel;
  readonly onSearch?: (category: EngineeringMemoryCategory | undefined, keyword: string) => void;
  readonly onStateChange?: (id: string, state: 'active' | 'archived') => void;
  readonly onSave?: (category: 'architecture_decision' | 'preference', summary: string) => void;
  readonly onUse?: (summary: string, intent: 'use' | 'plan' | 'act') => void;
}): React.JSX.Element | null {
  const [category, setCategory] = useState<EngineeringMemoryCategory | ''>(model?.category ?? '');
  const [keyword, setKeyword] = useState(model?.keyword ?? '');
  const [memory, setMemory] = useState('');
  if (!model) return null;
  return <section id="engineeringMemory" tabIndex={-1} className="engineering-memory" aria-label="Engineering memory">
    <header><div><p className="mission-eyebrow">ENGINEERING MEMORY</p><h3>Repository knowledge</h3></div><span>{model.entries.length} memories</span></header>
    <form onSubmit={(event) => { event.preventDefault(); onSearch?.(category || undefined, keyword); }}>
      <select aria-label="Memory category" value={category} onChange={(event) => setCategory(event.target.value as EngineeringMemoryCategory | '')}>
        <option value="">All categories</option>
        <option value="architecture_decision">Architecture</option><option value="mission_outcome">Mission outcomes</option>
        <option value="review_decision">Review decisions</option><option value="recurring_finding">Recurring findings</option><option value="preference">Preferences</option>
      </select>
      <input aria-label="Search engineering memory" maxLength={100} value={keyword} onChange={(event) => setKeyword(event.target.value)} placeholder="Search memory" />
      <button type="submit">Search</button>
    </form>
    <form onSubmit={(event) => { event.preventDefault(); const summary = memory.trim(); if (summary) { onSave?.('preference', summary); setMemory(''); } }}>
      <input className="memory-note" aria-label="Engineering preference" maxLength={500} value={memory} onChange={(event) => setMemory(event.target.value)} placeholder="Remember an engineering preference" />
      <button type="submit" disabled={!memory.trim()}>Remember</button>
    </form>
    {model.entries.length === 0 ? <p>No matching repository memories.</p> : <ol>
      {model.entries.map((entry) => <li key={entry.id} className={`memory-entry memory-entry--${entry.state}`}>
        <div><strong>{entry.summary}</strong><span>{entry.category.replaceAll('_', ' ')} · {entry.confidence} · {entry.state}</span></div>
        <p>{entry.why}</p>
        <small>{new Date(entry.timestamp).toLocaleString()}</small>
        <ul>{entry.evidence.map((evidence) => <li key={`${entry.id}:${evidence}`}>{evidence}</li>)}</ul>
        <button className="button-secondary" onClick={() => onStateChange?.(entry.id, entry.state === 'archived' ? 'active' : 'archived')}>
          {entry.state === 'archived' ? 'Restore' : 'Archive'}
        </button>
        <button className="button-secondary" onClick={() => onUse?.(entry.summary, 'use')}>Use</button>
        <button className="button-secondary" onClick={() => onUse?.(entry.summary, 'plan')}>Plan</button>
        <button className="button-secondary" onClick={() => onUse?.(entry.summary, 'act')}>Act</button>
      </li>)}
    </ol>}
  </section>;
}

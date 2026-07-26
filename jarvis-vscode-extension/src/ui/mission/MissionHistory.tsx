import React, { useMemo, useState } from 'react';
import type { MissionHistoryOutcome, MissionHistoryRecord } from '../../services/MissionHistoryRepository';

type HistoryFilter = 'all' | MissionHistoryOutcome;

export function filterMissionHistory(records: readonly MissionHistoryRecord[], filter: HistoryFilter): readonly MissionHistoryRecord[] {
  return filter === 'all' ? records : records.filter((record) => record.outcome === filter);
}

export function MissionHistory({ records, onContinue }: { readonly records: readonly MissionHistoryRecord[]; readonly onContinue?: (record: MissionHistoryRecord) => void }): React.JSX.Element | null {
  const [filter, setFilter] = useState<HistoryFilter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const filtered = useMemo(() => filterMissionHistory(records, filter), [filter, records]);
  const selected = records.find((record) => record.missionId === selectedId);
  if (records.length === 0) return null;
  return (
    <section id="missionHistory" tabIndex={-1} className="mission-history" aria-label="Mission history">
      <header><span>MISSION HISTORY</span><small>{records.length} TERMINAL</small></header>
      <div className="history-filters" aria-label="Filter mission history">
        {(['all', 'completed', 'failed'] as const).map((value) => (
          <button key={value} className={filter === value ? 'is-selected' : ''} onClick={() => setFilter(value)}>{value}</button>
        ))}
      </div>
      <ul>{filtered.map((record) => (
        <li key={record.missionId}><button onClick={() => setSelectedId(record.missionId)} aria-pressed={selectedId === record.missionId}>
          <span className={`history-outcome history-outcome--${record.outcome}`}>{record.outcome}</span>
          <strong>{record.title}</strong><time dateTime={record.completedAt}>{formatDate(record.completedAt)}</time>
        </button></li>
      ))}</ul>
      {selected && <article className="history-detail">
        <header><strong>{selected.title}</strong><span>{formatDuration(selected.durationMs)}</span></header>
        <div className="history-detail-actions"><button onClick={() => setSelectedId(selected.missionId)}>Open</button><button onClick={() => onContinue?.(selected)}>Continue</button></div>
        <p>{selected.stepSummary}</p>
        <dl>
          <div><dt>Mission ID</dt><dd>{selected.missionId}</dd></div>
          <div><dt>Started</dt><dd>{formatDate(selected.startedAt)}</dd></div>
          <div><dt>Completed</dt><dd>{formatDate(selected.completedAt)}</dd></div>
        </dl>
        {selected.diagnostics.length > 0 && <ul className="history-diagnostics">
          {selected.diagnostics.map((diagnostic, index) => <li key={`${selected.missionId}:${index}`}>{diagnostic}</li>)}
        </ul>}
      </article>}
    </section>
  );
}

function formatDate(timestamp: string): string {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? 'Unknown' : date.toISOString().replace('T', ' ').slice(0, 19);
}

function formatDuration(durationMs: number): string {
  return durationMs < 1_000 ? `${durationMs} ms` : `${(durationMs / 1_000).toFixed(1)} s`;
}

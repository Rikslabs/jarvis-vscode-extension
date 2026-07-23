import React, { useEffect, useRef } from 'react';
import type { MissionTimelineExecutionEvent } from './MissionTimeline';

const PHASE_ICONS: Readonly<Record<MissionTimelineExecutionEvent['phase'], string>> = {
  analyzing: '◎',
  proposing: '◇',
  applying: '↗',
  verifying: '◉',
  completed: '✓',
  failed: '!',
};

export interface ActivityConsoleProps {
  readonly entries: readonly MissionTimelineExecutionEvent[];
  readonly reducedMotion?: boolean;
}

export function isActivityConsoleAtBottom(
  scrollHeight: number,
  scrollTop: number,
  clientHeight: number,
  tolerance = 8
): boolean {
  return scrollHeight - scrollTop - clientHeight <= tolerance;
}

export function activityScrollBehavior(reducedMotion: boolean): ScrollBehavior {
  return reducedMotion ? 'auto' : 'smooth';
}

export function ActivityConsole({ entries, reducedMotion: userReducedMotion = false }: ActivityConsoleProps): React.JSX.Element | null {
  const consoleRef = useRef<HTMLOListElement>(null);
  const followTail = useRef(true);
  const tailId = entries.at(-1)?.id;

  useEffect(() => {
    const element = consoleRef.current;
    if (!element || !followTail.current) return;
    const reducedMotion = userReducedMotion || (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
    element.scrollTo({
      top: element.scrollHeight,
      behavior: activityScrollBehavior(reducedMotion),
    });
  }, [tailId, userReducedMotion]);

  if (entries.length === 0) return null;

  return (
    <section className="activity-console" aria-label="JARVIS activity console">
      <header><span>ACTIVITY</span><small>LIVE EXECUTION</small></header>
      <ol
        ref={consoleRef}
        onScroll={(event) => {
          const element = event.currentTarget;
          followTail.current = isActivityConsoleAtBottom(
            element.scrollHeight,
            element.scrollTop,
            element.clientHeight
          );
        }}
        aria-live="polite"
      >
        {entries.map((entry) => (
          <li key={entry.id} className={`activity-entry activity-entry--${entry.status}`}>
            <time dateTime={entry.timestamp}>{formatTime(entry.timestamp)}</time>
            <span className="activity-icon" aria-hidden="true">{PHASE_ICONS[entry.phase]}</span>
            <strong>{entry.phase}</strong>
            <span className="activity-status">{entry.status}</span>
            <p>{entry.details}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

function formatTime(timestamp: string): string {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? '--:--:--' : date.toISOString().slice(11, 19);
}

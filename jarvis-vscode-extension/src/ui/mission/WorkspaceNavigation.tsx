import React, { useEffect, useRef, useState } from 'react';

export interface WorkspaceNavigationAvailability {
  readonly repositorySearch: boolean;
  readonly missionHistory: boolean;
  readonly engineeringMemory: boolean;
}

export function WorkspaceNavigation({ availability, activeTarget }: {
  readonly availability: WorkspaceNavigationAvailability;
  readonly activeTarget?: string;
}): React.JSX.Element {
  const [selected, setSelected] = useState('missionWorkspace');
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  useEffect(() => { if (activeTarget) setSelected(activeTarget); }, [activeTarget]);
  const tabs = TABS.map((tab) => ({ ...tab, enabled: tab.id === 'missionWorkspace' || availability[tab.availability!] }));
  const activate = (id: string): void => {
    const target = document.getElementById(id);
    if (!target) return;
    target.closest('details')?.setAttribute('open', '');
    setSelected(id);
    target.focus();
  };
  return <nav className="workspace-tabs" aria-label="Mission workspace sections">
    <div role="tablist" aria-orientation="horizontal" onKeyDown={(event) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const enabled = refs.current.filter((item): item is HTMLButtonElement => Boolean(item && !item.disabled));
      const current = enabled.indexOf(document.activeElement as HTMLButtonElement);
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? enabled.length - 1 : (current + (event.key === 'ArrowRight' ? 1 : -1) + enabled.length) % enabled.length;
      enabled[index]?.focus();
    }}>
      {tabs.map((tab, index) => <button key={tab.id} ref={(element) => { refs.current[index] = element; }} role="tab" aria-controls={tab.id} aria-selected={selected === tab.id}
        disabled={!tab.enabled} title={tab.enabled ? undefined : `${tab.label} is not available.`} onClick={() => activate(tab.id)}>{tab.label}</button>)}
    </div>
  </nav>;
}

const TABS = [
  { id: 'missionWorkspace', label: 'Mission', availability: undefined },
  { id: 'repositorySearch', label: 'Search', availability: 'repositorySearch' },
  { id: 'missionHistory', label: 'History', availability: 'missionHistory' },
  { id: 'engineeringMemory', label: 'Memory', availability: 'engineeringMemory' },
] as const;

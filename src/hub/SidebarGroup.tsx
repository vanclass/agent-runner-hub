import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import './sidebarGroups.css';

type GroupContent = {
  expanded: boolean;
  restoreFocus: (groupRemains: boolean) => void;
};

export type SidebarGroupRegistration = {
  id: string;
  title: string;
  summary?: ReactNode;
  persistentSummary?: ReactNode;
  content: (group: GroupContent) => ReactNode;
};

function SidebarGroup({ group, focusNavigation }: {
  group: SidebarGroupRegistration;
  focusNavigation: () => void;
}) {
  const [expanded, setExpanded] = useState(true);
  const section = useRef<HTMLElement>(null);
  const header = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLButtonElement>(null);
  const headingId = useId();
  const bodyId = useId();
  const hasPersistentSummary = group.persistentSummary != null;

  useLayoutEffect(() => {
    if (!hasPersistentSummary) return;
    const element = section.current!, measured = header.current!;
    const update = () => element.style.setProperty('--sidebar-group-header-size', `${measured.offsetHeight}px`);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(measured);
    return () => {
      observer.disconnect();
      element.style.removeProperty('--sidebar-group-header-size');
    };
  }, [hasPersistentSummary]);

  return <section ref={section} className="sidebar-group" data-sidebar-group={group.id} aria-labelledby={headingId}>
    <div ref={header} className="sidebar-group-header">
      <h2 className="sidebar-group-heading">
        <button type="button" ref={heading} aria-expanded={expanded} aria-controls={bodyId}
          onClick={() => setExpanded(value => !value)}>
          <span id={headingId}>{group.title}</span>
          {group.summary}
          <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="m3 4.5 3 3 3-3" />
          </svg>
        </button>
      </h2>
      {group.persistentSummary}
    </div>
    <div id={bodyId} className="sidebar-group-body" hidden={!expanded}>
      {group.content({
        expanded,
        restoreFocus: groupRemains => {
          if (groupRemains && heading.current) heading.current.focus();
          else focusNavigation();
        },
      })}
    </div>
  </section>;
}

export function SidebarGroupContainer({ groups, focusNavigation }: {
  groups: readonly (SidebarGroupRegistration | null)[];
  focusNavigation: () => void;
}) {
  const visible = new Map(groups.flatMap(group => group ? [[group.id, group] as const] : []));
  const [registered, setRegistered] = useState<string[]>([]);
  const order = registered.filter(id => visible.has(id));
  for (const id of visible.keys()) {
    if (!registered.includes(id)) order.push(id);
  }
  if (order.length !== registered.length || order.some((id, index) => id !== registered[index])) {
    setRegistered(order);
  }

  if (!order.length) return null;
  return <div className="sidebar-groups">
    {[...order].reverse().map(id => <SidebarGroup key={id} group={visible.get(id)!} focusNavigation={focusNavigation} />)}
  </div>;
}

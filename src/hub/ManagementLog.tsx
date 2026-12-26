import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useHubTranslation } from './i18n';
import './managementLog.css';

type Props = {
  label: string;
  className: string;
  shown: boolean;
  onShow: (shown: boolean) => void;
  summary: ReactNode;
  controls?: ReactNode;
  children: ReactNode;
  visible?: boolean;
  minimum: number;
  reserve: number;
  defaultMinimum?: number;
};

export function ManagementLog({ label, className, shown, onShow, summary, controls, children,
  visible = true, minimum: minHeight, reserve, defaultMinimum = minHeight }: Props) {
  const { t } = useHubTranslation();
  const body = useId();
  const [height, setHeight] = useState<number>();
  const drag = useRef<{ y: number; height: number }>();
  const [viewport, setViewport] = useState(window.innerHeight);
  useLayoutEffect(() => {
    const update = () => setViewport(window.innerHeight);
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  const maxHeight = Math.max(minHeight, Math.min(viewport * .7, viewport - reserve));
  const size = Math.round(Math.max(minHeight, Math.min(maxHeight, height ?? Math.max(defaultMinimum, viewport / 4))));
  function resize(value: number) { setHeight(Math.max(minHeight, Math.min(value, maxHeight))); }
  if (!visible) return null;
  return <section className={`management-log ${className}`} aria-label={label}
    style={shown ? { height: size } : undefined}>
    {shown && <div className="management-log-resize" role="separator" tabIndex={0} aria-orientation="horizontal"
      aria-label={t('project.resizeLog')} aria-valuemin={minHeight} aria-valuemax={Math.round(maxHeight)} aria-valuenow={size}
      onPointerDown={event => {
        if (event.button !== 0) return;
        drag.current = { y: event.clientY, height: event.currentTarget.parentElement!.offsetHeight };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => {
        if (drag.current && event.currentTarget.hasPointerCapture(event.pointerId))
          resize(drag.current.height + drag.current.y - event.clientY);
      }}
      onLostPointerCapture={() => { drag.current = undefined; }}
      onKeyDown={event => {
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          event.preventDefault();
          resize(size + (event.key === 'ArrowUp' ? 24 : -24));
        }
      }} />}
    <header className={`management-log-tools ${className}-bar`}>
      <button type="button" onClick={() => onShow(!shown)} aria-expanded={shown} aria-controls={body}>
        <span aria-hidden="true">{shown ? '▾' : '▸'}</span> {label}
      </button>
      {summary}
    </header>
    {controls}
    <div id={body} className={`management-log-body ${className}-body`} hidden={!shown}>
      {children}
    </div>
  </section>;
}

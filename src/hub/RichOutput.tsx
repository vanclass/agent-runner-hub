import { useState, type ReactNode } from 'react';
import { t } from './i18n';
import { canvas, richText, type RichContent } from './richContent';
import type { Content } from './runnerContent';
import './richOutput.css';

type Model<K extends RichContent['kind']> = Extract<RichContent, { kind: K }>;
type Choice = { selected: number | null; choose: (index: number) => void };

function Pick({ index, label, selected, choose }: Choice & { index: number; label: string }) {
  return <button type="button" className="rich-pick" aria-label={label} aria-pressed={selected === index}
    onClick={() => choose(index)}>{selected === index ? '✓' : '○'}</button>;
}

function Cards({ items, ...choice }: Model<'cards'> & Choice) {
  return <div className="rich-cards">{items.map(({ label, text }, index) =>
    <div className="rich-card" key={index}>
      <Pick {...choice} index={index} label={label} />
      <strong>{label}</strong>
      <p>{text}</p>
    </div>)}</div>;
}

function Comparison({ columns, rows, ...choice }: Model<'comparison'> & Choice) {
  return <table className="rich-table">
    <thead><tr>{columns.map((label, i) => <th key={i} scope="col">{label}</th>)}</tr></thead>
    <tbody>{rows.map(([label, ...cells], index) => <tr key={index}>
      <th scope="row"><Pick {...choice} index={index} label={label} /> {label}</th>
      {cells.map((cell, i) => <td key={i}>{cell}</td>)}
    </tr>)}</tbody>
  </table>;
}

function Chart({ style, points }: Model<'chart'>) {
  const values = points.map(point => point.value);
  const low = Math.min(0, ...values), high = Math.max(0, ...values);
  const y = (value: number) => 110 - (value - low) / (high - low || 1) * 100;
  const baseline = y(0);
  const width = points.length * 80;
  const x = (index: number) => index * 80 + 40;
  return <div className="rich-chart" style={{ minWidth: points.length * 6 + 'em' }}>
    <svg viewBox={`0 0 ${width} 120`} preserveAspectRatio="none" aria-hidden="true">
      <line x2={width} y1={baseline} y2={baseline} stroke="currentColor" />
      {style === 'line' && <polyline points={values.map((v, i) => x(i) + ',' + y(v)).join(' ')}
        fill="none" stroke="var(--accent)" strokeWidth="2" vectorEffect="non-scaling-stroke" />}
      {values.map((v, i) => style === 'bar'
        ? <rect key={i} x={x(i) - 20} y={Math.min(baseline, y(v))} width="40" height={Math.abs(y(v) - baseline)} />
        : <rect key={i} x={x(i) - 2} y={y(v) - 3} width="4" height="6" />)}
    </svg>
    <div>{points.map(({ label, value }, i) =>
      <div key={i}><strong>{value}</strong><br />{label}</div>)}</div>
  </div>;
}

function Diagram({ nodes, style }: Model<'diagram'>) {
  function tree(parent: number): ReactNode {
    const children = nodes.map(({ label, parent: from }, i) => from === parent &&
      <li key={i}><div>{label}</div>{tree(i)}</li>);
    return children.some(Boolean) && <ul>{children}</ul>;
  }
  return <div className={'rich-tree rich-' + style}>{tree(-1)}</div>;
}

function VectorPreview({ title, shapes }: Model<'svg'>) {
  return <svg className="rich-vector" role="img" aria-label={title}
    viewBox={`0 0 ${canvas.width} ${canvas.height}`}>
    {shapes.map((s, i) => {
      switch (s.type) {
        case 'rect': return <rect key={i} x={s.x} y={s.y} width={s.width} height={s.height} />;
        case 'circle': return <circle key={i} cx={s.x} cy={s.y} r={s.radius} />;
        case 'text': return <text key={i} x={s.x} y={s.y}>{s.text}</text>;
      }
    })}
  </svg>;
}

function DesignPreview({ sections }: Model<'design'>) {
  const [banner, ...tiles] = sections;
  return <div className="rich-design">
    <div><strong>{banner.label}</strong><p>{banner.text}</p></div>
    {tiles.length > 0 && <div className="rich-cards">{tiles.map(({ label, text }, i) =>
      <div className="rich-card" key={i}><strong>{label}</strong><p>{text}</p></div>)}</div>}
  </div>;
}

type Props = { content: Content; copy: (text: string) => void; fallback: ReactNode };

function richRenderer<K extends RichContent['kind']>(kind: K,
  render: (model: Model<K>, choice: Choice) => ReactNode) {
  function RichOutput({ content, copy, fallback }: Props) {
    const [open, setOpen] = useState(true);
    const [selected, select] = useState<number | null>(null);
    const model = content.rich;
    if (!model || model.kind !== kind) return fallback;
    const choice = { selected, choose: (i: number) => select(i === selected ? null : i) };
    const title = model.title;
    const copyText = () => copy(richText(model, selected));
    return <section className="rich-output" aria-label={title}>
      <header>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span aria-hidden="true">{open ? '▾' : '▸'}</span>{title}
        </button>
        <button type="button" onClick={copyText}>{t('preview.copy')}</button>
      </header>
      {open && <div className="rich-body">{render(model as Model<K>, choice)}</div>}
    </section>;
  }
  return [kind, RichOutput] as const;
}

export const richRenderers = [
  richRenderer('cards', (data, choice) => <Cards {...data} {...choice} />),
  richRenderer('comparison', (data, choice) => <Comparison {...data} {...choice} />),
  richRenderer('chart', data => <Chart {...data} />),
  richRenderer('diagram', data => <Diagram {...data} />),
  richRenderer('svg', data => <VectorPreview {...data} />),
  richRenderer('design', data => <DesignPreview {...data} />),
];

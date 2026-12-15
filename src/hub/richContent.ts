type Card = { label: string; text: string };
type Point = { label: string; value: number };
type Branch = { label: string; parent: number };
type Shape =
  | { type: 'rect'; x: number; y: number; width: number; height: number }
  | { type: 'circle'; x: number; y: number; radius: number }
  | { type: 'text'; x: number; y: number; text: string };

export type RichContent = { title: string } & (
  | { kind: 'cards'; items: Card[] }
  | { kind: 'comparison'; columns: string[]; rows: string[][] }
  | { kind: 'chart'; style: 'bar' | 'line'; points: Point[] }
  | { kind: 'diagram'; style: 'flow' | 'structure'; nodes: Branch[] }
  | { kind: 'svg'; shapes: Shape[] }
  | { kind: 'design'; sections: Card[] }
);

// Bound layout work independently of the envelope's fragment budget.
function fields<K extends string>(value: unknown, ...keys: K[]): value is Record<K, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function label(value: unknown, limit = 96): value is string {
  return typeof value === 'string' && value.length <= limit && !!value.trim() &&
    !/[\u0000-\u001f\ud800-\udfff]/u.test(value);
}

function list(value: unknown, max: number): value is unknown[] {
  return Array.isArray(value) && value.length > 0 && value.length <= max;
}

function card(item: unknown): item is Card {
  return fields(item, 'label', 'text') && label(item.label) && label(item.text, 1024);
}

function point(item: unknown): item is Point {
  return fields(item, 'label', 'value') && label(item.label) &&
    typeof item.value === 'number' && Math.abs(item.value) <= Number.MAX_SAFE_INTEGER;
}

// One rooted tree in publication order. Back references rule out cycles.
function branch(item: unknown, index: number): item is Branch {
  return fields(item, 'label', 'parent') && label(item.label) &&
    typeof item.parent === 'number' && Number.isInteger(item.parent) &&
    (index === 0 ? item.parent === -1 : item.parent >= 0 && item.parent < index);
}

export const canvas = { width: 480, height: 240 };

function within(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function shape(item: unknown): item is Shape {
  if (!item || typeof item !== 'object' || !('x' in item) || !('y' in item)) return false;
  const { x, y } = item;
  const { width, height } = canvas;
  if (!within(x, 0, width) || !within(y, 0, height)) return false;
  if (fields(item, 'type', 'x', 'y', 'width', 'height') && item.type === 'rect')
    return within(item.width, 1, width - x) && within(item.height, 1, height - y);
  if (fields(item, 'type', 'x', 'y', 'radius') && item.type === 'circle')
    return within(item.radius, 1, Math.min(x, y, width - x, height - y));
  return fields(item, 'type', 'x', 'y', 'text') && item.type === 'text' &&
    within(y, 16, height - 5) && label(item.text, 28) && x + item.text.length * 16 <= width;
}

export function richText(model: RichContent, selected: number | null) {
  switch (model.kind) {
    case 'cards':
    case 'design': {
      const items = model.kind === 'cards' ? model.items : model.sections;
      return items.filter((_, i) => selected === null || selected === i)
        .map(item => item.label + '\n' + item.text).join('\n\n');
    }
    case 'comparison': {
      const rows = model.rows.filter((_, i) => selected === null || selected === i);
      return [model.columns, ...rows].map(row => row.join('\t')).join('\n');
    }
    case 'chart':
      return model.points.map(point => point.label + '\t' + point.value).join('\n');
    case 'diagram':
      return model.nodes.map(({ label, parent }) =>
        parent < 0 ? label : model.nodes[parent].label + ' → ' + label).join('\n');
    case 'svg':
      return JSON.stringify({ title: model.title, shapes: model.shapes }, null, 2);
  }
}

export function parseRich(kind: string, text: string): RichContent | undefined {
  let data: unknown;
  try { data = JSON.parse(text); }
  catch { return; }
  if (!data || typeof data !== 'object' || !('title' in data) || !label(data.title)) return;
  const { title } = data;
  switch (kind) {
    case 'cards':
      if (fields(data, 'title', 'items') && list(data.items, 12) && data.items.every(card))
        return { kind, title, items: data.items };
      break;
    case 'comparison': {
      if (!fields(data, 'title', 'columns', 'rows')) return;
      const { columns, rows } = data;
      if (list(columns, 8) && columns.length >= 2 && columns.every(c => label(c)) &&
        list(rows, 32) && rows.every((row): row is string[] => Array.isArray(row) &&
          row.length === columns.length && row.every(cell => label(cell, 256))))
        return { kind, title, columns, rows };
      break;
    }
    case 'chart':
      if (fields(data, 'title', 'style', 'points') && (data.style === 'bar' || data.style === 'line') &&
        list(data.points, 48) && data.points.every(point))
        return { kind, title, style: data.style, points: data.points };
      break;
    case 'diagram':
      if (fields(data, 'title', 'style', 'nodes') && (data.style === 'flow' || data.style === 'structure') &&
        list(data.nodes, 24) && data.nodes.every(branch))
        return { kind, title, style: data.style, nodes: data.nodes };
      break;
    case 'svg':
      if (fields(data, 'title', 'shapes') && list(data.shapes, 64) && data.shapes.every(shape))
        return { kind, title, shapes: data.shapes };
      break;
    case 'design':
      if (fields(data, 'title', 'sections') && list(data.sections, 12) && data.sections.every(card))
        return { kind, title, sections: data.sections };
  }
}

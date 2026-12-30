export type Point = { x: number; y: number };
type Size = { width: number; height: number };
export type Region = Point & Size;

export function rectangle(a: Point, b: Point): Region {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

export function orientedSize({ width, height }: Size, turns: number) {
  return turns % 2 ? { width: height, height: width } : { width, height };
}
export type Frame = Size & { image: Size };
export type View = Point & { turns: number; zoom: number | 'fit' };
export const initialView: View = { turns: 0, zoom: 'fit', x: 0, y: 0 };

export function geometry(frame: Frame, view: View) {
  const { width, height, image } = frame;
  const swapped = view.turns % 2 !== 0;
  const fit = Math.min(1, width / (swapped ? image.height : image.width),
    height / (swapped ? image.width : image.height));
  const scale = view.zoom === 'fit' ? fit : view.zoom;
  const matrix = new DOMMatrix().translate(width / 2, height / 2)
    .rotate(view.turns * 90).scale(scale).translate(-image.width / 2, -image.height / 2);
  if (scale === 1) {
    matrix.e = Math.round(matrix.e);
    matrix.f = Math.round(matrix.f);
  }
  matrix.e += view.x;
  matrix.f += view.y;
  return {
    fit, scale, matrix,
    imageToViewport: (point: Point) => matrix.transformPoint(point),
    viewportToImage: (point: Point) => matrix.inverse().transformPoint(point),
  };
}

function anchor(frame: Frame, view: View, next: View, point: Point): View {
  const local = geometry(frame, view).viewportToImage(point);
  const mapped = geometry(frame, next).imageToViewport(local);
  return { ...next, x: next.x + (point.x - mapped.x), y: next.y + (point.y - mapped.y) };
}

export function zoomBy(frame: Frame, view: View, factor: number, point: Point) {
  const { fit, scale } = geometry(frame, view);
  const zoom = Math.max(fit / 4, Math.min(Math.max(1, fit * 8), scale * factor));
  return anchor(frame, view, { ...view, zoom }, point);
}

export function rotate(frame: Frame, view: View, delta: number): View {
  const next = { ...view, turns: (view.turns + delta + 4) % 4 };
  if (!view.x && !view.y) return next;
  return anchor(frame, view, next, { x: frame.width / 2, y: frame.height / 2 });
}

export function resetRotation(frame: Frame, view: View) {
  return rotate(frame, view, -view.turns);
}

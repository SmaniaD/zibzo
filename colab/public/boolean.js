// Unite, intersect and subtract shapes. The math is Paper.js (./vendor/paper, MIT license),
// loaded only when someone uses it: it cuts the curves where they cross and returns curves,
// without flattening anything into a polygon. The result becomes a closed Bézier curve, with one outline
// for each piece and for each hole (`parts`).
import { bentByLens, bezierNodes, bezierRings, boxCenter, localBox, rectRadius, spec } from './shared.js';

let loading = null;
export function loadPaper() {
  if (window.paper?.project) return Promise.resolve(window.paper);
  return (loading ||= new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = 'vendor/paper/paper-core.min.js';
    s.onload = () => {
      const P = window.paper;
      if (!P) { loading = null; return fail(new Error('paper')); }
      P.setup(new P.Size(1, 1)); // a hidden project, just for the math
      ok(P);
    };
    s.onerror = () => { loading = null; fail(new Error('paper')); };
    document.head.append(s);
  }));
}

// shapes that have an "inside": rectangle, ellipse, closed curve, thick arrow
export const canCombine = (o) =>
  o.type === 'rect' || o.type === 'ellipse' || (o.type === 'bezier' && !!o.closed) || (o.type === 'line' && o.thick > 0);

// the object as a Paper path, in drawing coordinates (with the rotation applied). bent: a shape under a lens
// as it is seen (its bent outline); otherwise straight, in its own space (cutting a pattern that bends later)
function toItem(P, o, open = false, bent = false) {
  let item;
  if (bent && bentByLens(o)) {
    // the outline the drawing itself uses, bent (the main path: not the copies under or over it for background or light and shade)
    const d = spec(o).els.filter((e) => e.tag === 'path' && !e.defs && !e.under && !e.lum).map((e) => e.a.d).join(' ');
    item = new P.CompoundPath({ pathData: d, insert: false });
  } else if (o.type === 'rect') {
    item = new P.Path.Rectangle({ rectangle: new P.Rectangle(o.x, o.y, o.w, o.h), radius: rectRadius(o), insert: false });
  } else if (o.type === 'ellipse') {
    item = new P.Path.Ellipse({ rectangle: new P.Rectangle(o.x, o.y, o.w, o.h), insert: false });
  } else if (o.type === 'bezier') {
    const n = bezierNodes(o);
    const paths = bezierRings(n.length / 6, o.parts).map(({ s, c }) => {
      const segs = [];
      for (let i = s; i < s + c; i++) {
        const a = 6 * i, x = n[a], y = n[a + 1];
        segs.push(new P.Segment(new P.Point(x, y), new P.Point(n[a + 2] - x, n[a + 3] - y), new P.Point(n[a + 4] - x, n[a + 5] - y)));
      }
      return new P.Path({ segments: segs, closed: !open, insert: false });
    });
    item = paths.length === 1 ? paths[0] : new P.CompoundPath({ children: paths, insert: false });
  } else {
    // thick arrow: the outline the drawing itself uses
    // (straight, without its lens: like the other shapes here, the outline in the object's own space)
    const d = spec({ ...o, wp: [], gw: [] }).els.filter((e) => e.tag === 'path').map((e) => e.a.d).join(' ');
    item = new P.CompoundPath({ pathData: d, insert: false });
  }
  if (o.rot && o.type !== 'line') {
    const c = boxCenter(localBox(o));
    item.rotate(o.rot, new P.Point(c.x, c.y));
  }
  return item;
}

// Does the math in sequence, back to front: starts with the first shape and each of the
// following ones applies its operation (`ops[i]`: 'unite' | 'subtract' | 'intersect' | 'exclude') to what
// has accumulated so far. Returns { nodes, parts } in drawing coordinates, or null if nothing is left.
export function combineSeq(P, objs, ops) {
  if (!objs.length) return null;
  const items = objs.map((o) => toItem(P, o, false, true)); // (a bent shape counts as it is seen)
  try {
    let res = items[0];
    for (let i = 1; i < items.length; i++) res = res[ops[i]](items[i], { insert: false });
    // holes run opposite to the outside: that way the default fill rule
    // (the SVG, PDF, EPS and TikZ one) shows the holes
    if (typeof res.reorient === 'function') res.reorient(false, true);
    const paths = res instanceof P.CompoundPath ? res.children : [res];
    const nodes = [], parts = [];
    for (const p of paths) {
      if (!p.segments || p.segments.length < 2 || Math.abs(p.area) < 0.01) continue;
      for (const sg of p.segments) {
        const { x, y } = sg.point;
        nodes.push(x, y, x + sg.handleIn.x, y + sg.handleIn.y, x + sg.handleOut.x, y + sg.handleOut.y);
      }
      parts.push(p.segments.length);
    }
    return parts.length ? { nodes, parts } : null;
  } finally {
    P.project.clear();
  }
}

// the shapes kept in result `rid`, back to front
export function membersOf(doc, rid) {
  return Object.values(doc.objects).filter((o) => o.cmp === rid).sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : 1));
}

// rebuilds the result from the shapes (those left out of the operation, `boff`, don't count)
export function compoundShape(P, doc, rid) {
  const list = membersOf(doc, rid).filter((o) => !o.boff && canCombine(o));
  return combineSeq(P, list, list.map((o) => o.bop || 'unite'));
}

// Paper paths as curve nodes: { nodes, parts } (closed outlines) or a list of open lines (nodes each)
function outlines(P, res) {
  if (typeof res.reorient === 'function') res.reorient(false, true);
  const paths = res instanceof P.CompoundPath ? res.children : [res];
  const nodes = [], parts = [];
  for (const p of paths) {
    if (!p.segments || p.segments.length < 2 || Math.abs(p.area) < 0.01) continue;
    for (const sg of p.segments) { const { x, y } = sg.point; nodes.push(x, y, x + sg.handleIn.x, y + sg.handleIn.y, x + sg.handleOut.x, y + sg.handleOut.y); }
    parts.push(p.segments.length);
  }
  return parts.length ? { nodes, parts } : null;
}
function openLines(P, res) {
  const paths = res instanceof P.CompoundPath ? res.children : res.children?.length ? res.children : [res];
  return paths.filter((p) => p.segments && p.segments.length >= 2 && p.length > 0.01).map((p) => {
    const nodes = [];
    for (const sg of p.segments) { const { x, y } = sg.point; nodes.push(x, y, x + sg.handleIn.x, y + sg.handleIn.y, x + sg.handleOut.x, y + sg.handleOut.y); }
    if (p.closed) nodes.push(...nodes.slice(0, 6)); // a whole ring left as a line: closes on itself
    return nodes;
  });
}
// A clipping region for clipPieces: a polygon [[x, y], ...] or a shape with an inside
export function regionItem(P, r) {
  return Array.isArray(r) ? new P.Path({ segments: r.map(([x, y]) => new P.Point(x, y)), closed: true, insert: false }) : toItem(P, r);
}
// How much of shape `o` is inside `region` (a Paper item): 'in' (all of it), null (none), or the pieces
// inside: { fill: { nodes, parts } | null (its inside), lines: [nodes, ...] (its outline, as open lines) }.
// What has no outline Paper can cut (text, pen strokes, thin arrows, images) counts by its middle.
export function clipPieces(P, o, region) {
  const curve = canCombine(o) || (o.type === 'bezier' && o.nodes?.length >= 12);
  if (!curve) {
    const b = localBox(o), c = boxCenter(b);
    return region.contains(new P.Point(c.x, c.y)) ? 'in' : null;
  }
  const closed = canCombine(o), item = toItem(P, o, !closed);
  if (!item.bounds.intersects(region.bounds)) return null;
  const first = (it) => (it instanceof P.CompoundPath ? it.children[0] : it);
  if (!item.getIntersections(region).length) {
    const q = first(item).getPointAt(0);
    if (q && region.contains(q)) return 'in';
    const r0 = first(region).getPointAt(0);
    if (!(closed && r0 && item.contains(r0))) return null; // apart (or only the region's inside the shape: cut below)
  }
  const fill = closed ? outlines(P, item.intersect(region, { insert: false })) : null;
  // (an open curve with several lines: Paper cuts open paths one at a time)
  const cut = (it) => openLines(P, it.intersect(region, { insert: false, trace: false }));
  const lines = !closed && item instanceof P.CompoundPath ? item.children.flatMap(cut) : cut(item);
  return fill || lines.length ? { fill, lines } : null;
}

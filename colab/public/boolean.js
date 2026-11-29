// Unite, intersect and subtract shapes. The math is Paper.js (./vendor/paper, MIT license),
// loaded only when someone uses it: it cuts the curves where they cross and returns curves,
// without flattening anything into a polygon. The result becomes a closed Bézier curve, with one outline
// for each piece and for each hole (`parts`).
import { bezierNodes, bezierRings, boxCenter, localBox, rectRadius, spec } from './shared.js';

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
  o.type === 'rect' || o.type === 'ellipse' || (o.type === 'bezier' && (o.closed || bezierRings(o.nodes.length / 6, o.parts).length > 1)) || (o.type === 'line' && o.thick > 0);

// the object as a Paper path, in drawing coordinates (with the rotation applied)
function toItem(P, o) {
  let item;
  if (o.type === 'rect') {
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
      return new P.Path({ segments: segs, closed: true, insert: false });
    });
    item = paths.length === 1 ? paths[0] : new P.CompoundPath({ children: paths, insert: false });
  } else {
    // thick arrow: the outline the drawing itself uses
    const d = spec(o).els.filter((e) => e.tag === 'path').map((e) => e.a.d).join(' ');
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
  const items = objs.map((o) => toItem(P, o));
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

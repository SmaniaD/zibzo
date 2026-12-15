// vectorize/objects.js — the traced items (vectorize.js) -> zibzo objects lying exactly over the image they came from.
//
//   vectorObjects(items, box, W, H) -> objects ready for addCopies (one group, back to front)
//   box: the image object { x, y, w, h, rot?, flip? }; W x H: the picture's pixels

import { finish, mul, shapeObjects, transformSubs } from '../import/common.js';

// picture pixels -> drawing coordinates (the image's box, mirrored when flipped, turned about its middle)
export function imageMatrix(box, W, H) {
  const sx = box.w / W, sy = box.h / H;
  const local = box.flip ? [-sx, 0, 0, sy, box.x + box.w, box.y] : [sx, 0, 0, sy, box.x, box.y];
  const a = ((box.rot || 0) * Math.PI) / 180;
  if (!a) return local;
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2, c = Math.cos(a), s = Math.sin(a);
  return mul([c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy], local);
}

// bezier nodes (6 numbers a point: x, y, handle in, handle out) -> a sub-path of the middle form
function nodesSub(n, closed) {
  const P = (i) => [n[6 * i], n[6 * i + 1]], cnt = n.length / 6, segs = [];
  for (let i = 1; i < cnt; i++) segs.push([n[6 * i - 2], n[6 * i - 1], n[6 * i + 2], n[6 * i + 3], n[6 * i], n[6 * i + 1]]);
  if (closed) segs.push([n[6 * cnt - 2], n[6 * cnt - 1], n[2], n[3], n[0], n[1]]);
  return { pts: [P(0)], segs, closed };
}

export function vectorObjects(items, box, W, H) {
  const m = imageMatrix(box, W, H), k = Math.sqrt(Math.abs((box.w / W) * (box.h / H)));
  const objs = [];
  for (const it of items) {
    if (it.kind === 'fill') {
      objs.push(...shapeObjects(transformSubs(it.subs, m), { fill: it.color, stroke: 'none', sw: 1, rule: 'nonzero', dash: null, op: 1 }, {}));
    } else {
      const sub = transformSubs([nodesSub(it.nodes, it.closed)], m);
      objs.push(...shapeObjects(sub, { fill: 'none', stroke: it.color, sw: Math.max(0.1, it.width * k), rule: 'nonzero', dash: null, op: 1 }, {}));
    }
  }
  const out = finish(objs);
  // the group's frame turns with the image
  if (box.rot) for (const o of out) if (o.group) o.grot = Math.round(box.rot * 100) / 100;
  return out;
}

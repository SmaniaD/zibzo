// Unir, cruzar e subtrair formas. As contas são do Paper.js (./vendor/paper, licença MIT),
// carregado só quando alguém usa: ele corta as curvas onde elas se cruzam e devolve curvas,
// sem achatar nada em polígono. O resultado vira uma curva Bézier fechada, com um contorno
// para cada pedaço e para cada furo (`parts`).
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
      P.setup(new P.Size(1, 1)); // um projeto escondido, só para as contas
      ok(P);
    };
    s.onerror = () => { loading = null; fail(new Error('paper')); };
    document.head.append(s);
  }));
}

// formas que têm um "dentro": retângulo, elipse, curva fechada, seta grossa
export const canCombine = (o) =>
  o.type === 'rect' || o.type === 'ellipse' || (o.type === 'bezier' && (o.closed || bezierRings(o.nodes.length / 6, o.parts).length > 1)) || (o.type === 'line' && o.thick > 0);

// o objeto como caminho do Paper, em coordenadas do desenho (com a rotação aplicada)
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
    // seta grossa: o contorno que o próprio desenho usa
    const d = spec(o).els.filter((e) => e.tag === 'path').map((e) => e.a.d).join(' ');
    item = new P.CompoundPath({ pathData: d, insert: false });
  }
  if (o.rot && o.type !== 'line') {
    const c = boxCenter(localBox(o));
    item.rotate(o.rot, new P.Point(c.x, c.y));
  }
  return item;
}

// Faz a conta em sequência, de trás para a frente: começa pela primeira forma e cada uma das
// seguintes faz a sua operação (`ops[i]`: 'unite' | 'subtract' | 'intersect' | 'exclude') com o que
// já se acumulou. Devolve { nodes, parts } em coordenadas do desenho, ou null se não sobra nada.
export function combineSeq(P, objs, ops) {
  if (!objs.length) return null;
  const items = objs.map((o) => toItem(P, o));
  try {
    let res = items[0];
    for (let i = 1; i < items.length; i++) res = res[ops[i]](items[i], { insert: false });
    // furos no sentido contrário ao de fora: assim a regra de preenchimento padrão
    // (a do SVG, do PDF, do EPS e do TikZ) mostra os furos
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

// as formas guardadas no resultado `rid`, de trás para a frente
export function membersOf(doc, rid) {
  return Object.values(doc.objects).filter((o) => o.cmp === rid).sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : 1));
}

// refaz o resultado a partir das formas (as que estão fora da conta, `boff`, não entram)
export function compoundShape(P, doc, rid) {
  const list = membersOf(doc, rid).filter((o) => !o.boff && canCombine(o));
  return combineSeq(P, list, list.map((o) => o.bop || 'unite'));
}

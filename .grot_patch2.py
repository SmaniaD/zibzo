import sys
P='app.js'
def rep(old, new):
    s=open(P).read(); n=s.count(old)
    if n!=1: sys.exit(f"expected 1 got {n} for: {old[:70]!r}")
    open(P,'w').write(s.replace(old,new))

rep("const UNSET = { rot: 0, arrow: false, group: '',", "const UNSET = { rot: 0, grot: 0, arrow: false, group: '',")

rep("""  } else if (objs.length > 1) {
    let b = null;
    for (const o of objs) b = unionBox(b, aabb(o));
    // Vários objetos (ou um grupo): moldura reta em volta de todos. Com algum objeto girado
    // dentro, só estica mantendo a proporção (ver resizeAction).
    // FALTA: girar o conjunto. Cada membro giraria em torno do centro da moldura (centro novo
    // + ângulo somado ao `rot` dele); para a moldura continuar inclinada depois, o grupo
    // precisa guardar o próprio ângulo.
    frame(boxCorners(b), 0, { handles: true, rotate: false, movable: true });
  }""", """  } else if (objs.length > 1) {
    // Vários objetos (ou um grupo): moldura em volta de todos. Um grupo girado mantém a
    // moldura inclinada (ângulo em `grot`); seleção solta volta a ficar reta. Com algum
    // objeto girado dentro, só estica mantendo a proporção (ver resizeAction).
    const F = liveFrame || selFrame(objs);
    frame(frameCorners(F), F.rot, { handles: true, rotate: true, movable: true });
  }""")

rep("""// girar uma linha/seta: as duas pontas giram em torno do centro da moldura
function lineRotateAction(e, o) {""", """// ---- moldura de vários objetos / de um grupo

// Ângulo da moldura: o `grot` do grupo, quando a seleção é um grupo só; senão, reta.
function selRot(objs) {
  const g = objs[0].group;
  if (!g || !objs.every((o) => o.group === g)) return 0;
  const m = objs.find((o) => Object.hasOwn(o, 'grot'));
  return m ? m.grot : 0;
}

// pontos que contornam o objeto (para a caixa da seleção em qualquer ângulo)
function outline(o) {
  if (o.type !== 'line') return corners(o);
  if (!o.bend) return [{ x: o.x1, y: o.y1 }, { x: o.x2, y: o.y2 }];
  const cv = lineCurve(o), pts = [];
  for (let i = 0; i <= 32; i++) pts.push(cv.at((cv.len * i) / 32));
  return pts;
}

// a caixa que envolve todos, no referencial girado da moldura: { c, w, h, rot }
function selFrame(objs, rot = selRot(objs)) {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  const O = { x: 0, y: 0 };
  for (const o of objs) {
    for (const p of outline(o)) {
      const q = rotatePoint(p, O, -rot);
      if (q.x < x1) x1 = q.x; if (q.x > x2) x2 = q.x; if (q.y < y1) y1 = q.y; if (q.y > y2) y2 = q.y;
    }
  }
  return { c: rotatePoint({ x: (x1 + x2) / 2, y: (y1 + y2) / 2 }, O, rot), w: x2 - x1, h: y2 - y1, rot };
}

const frameCorners = (F) => boxCorners({ x: F.c.x - F.w / 2, y: F.c.y - F.h / 2, w: F.w, h: F.h }).map((p) => rotatePoint(p, F.c, F.rot));
const normDeg = (r) => ((((r + 180) % 360) + 360) % 360) - 180;

// enquanto se gira uma seleção solta, a moldura gira junto (ela não tem onde guardar o ângulo)
let liveFrame = null;

// Girar vários objetos / um grupo, como se gira um retângulo: cada membro gira em torno do
// centro da moldura (o centro dele vai para o lugar novo e o ângulo soma ao `rot` dele;
// linha/seta gira as duas pontas). Num grupo, o ângulo da moldura fica guardado em `grot`.
function groupRotateAction(e, objs) {
  const F0 = selFrame(objs), c = F0.c;
  const isGroup = !!objs[0].group && objs.every((o) => o.group === objs[0].group);
  const snap = objs.map((o) => ({ ...o }));
  const tx = beginTx(objs.map((o) => o.id), (o) => (isGroup ? [...geoKeys(o), 'grot'] : geoKeys(o)));
  const ang = (ev) => { const p = toWorld(ev.clientX, ev.clientY); return (Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI; };
  const a0 = ang(e);
  const done = () => { liveFrame = null; queueOverlay(); };
  return {
    move(ev) {
      let d = ang(ev) - a0;
      if (ev.shiftKey) d = Math.round((F0.rot + d) / 15) * 15 - F0.rot;
      const grot = Math.round(normDeg(F0.rot + d) * 100) / 100;
      const ops = [];
      for (const o of snap) {
        if (!S.doc.objects[o.id]) continue;
        let p;
        if (o.type === 'line') {
          const a = rotatePoint({ x: o.x1, y: o.y1 }, c, d), b = rotatePoint({ x: o.x2, y: o.y2 }, c, d);
          p = { x1: r2(a.x), y1: r2(a.y), x2: r2(b.x), y2: r2(b.y) };
        } else {
          const oc = boxCenter(localBox(o)), nc = rotatePoint(oc, c, d);
          p = { x: r2(o.x + nc.x - oc.x), y: r2(o.y + nc.y - oc.y), rot: Math.round(normDeg((o.rot || 0) + d) * 100) / 100 };
        }
        if (isGroup) p.grot = grot;
        ops.push({ k: 'set', id: o.id, p });
      }
      liveFrame = { ...F0, rot: F0.rot + d };
      transient(ops);
    },
    up() { tx.commit(); done(); },
    cancel() { tx.revert(); done(); },
  };
}

// girar uma linha/seta: as duas pontas giram em torno do centro da moldura
function lineRotateAction(e, o) {""")

rep("""function rotateAction(e) {
  const o = selected()[0];
  if (!o) return null;
""", """function rotateAction(e) {
  const objs = selected();
  if (objs.length > 1) return groupRotateAction(e, objs);
  const o = objs[0];
  if (!o) return null;
""")

rep("""  const rot = single ? objs[0].rot || 0 : 0;
  let b0 = null;
  for (const o of objs) b0 = unionBox(b0, single ? localBox(o) : aabb(o));
  const c0 = boxCenter(b0);""", """  // Um objeto: a caixa dele, no ângulo dele. Vários: a moldura do conjunto (inclinada, se
  // for um grupo girado), descrita no referencial dela, em volta do mesmo centro.
  const F = single ? null : selFrame(objs);
  const rot = single ? objs[0].rot || 0 : F.rot;
  const b0 = single ? localBox(objs[0]) : { x: F.c.x - F.w / 2, y: F.c.y - F.h / 2, w: F.w, h: F.h };
  const c0 = boxCenter(b0);""")

rep("""  const hasText = objs.some(isTexty) || (!single && objs.some((o) => o.rot));""",
"""  // (moldura inclinada de um conjunto também: esticar por igual é o mesmo em qualquer ângulo)
  const hasText = objs.some(isTexty) || (!single && (rot || objs.some((o) => o.rot)));""")

rep("""p: { group, layer: topObj.layer, z: topObj.z - (n - 1 - i) * step } })));""",
"""p: { group, grot: 0, layer: topObj.layer, z: topObj.z - (n - 1 - i) * step } })));""")

rep("""map((o) => ({ k: 'set', id: o.id, p: { group: '' } }));""", """map((o) => ({ k: 'set', id: o.id, p: { group: '', grot: 0 } }));""")

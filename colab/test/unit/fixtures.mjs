// Desenhos de exemplo usados pelos testes. Um de cada tipo de objeto que não precisa do
// navegador (fórmula LaTeX e imagem ficam para o teste de fumaça, que roda o app de verdade).
import { cleanDoc } from '../../public/shared.js';

export function sampleDoc() {
  return cleanDoc({
    v: 1,
    bg: '#fafafa',
    layers: [
      { id: 'front', name: 'Level', visible: true, locked: false },
      { id: 'base', name: 'Level', visible: true, locked: false },
    ],
    objects: {
      r1: { id: 'r1', type: 'rect', layer: 'base', x: 10, y: 20, w: 120, h: 60, rr: 8, stroke: '#1e1e1e', fill: '#ffd43b', sw: 3, z: 1 },
      e1: { id: 'e1', type: 'ellipse', layer: 'base', x: 200, y: 20, w: 80, h: 80, rot: 30, stroke: '#1971c2', fill: 'none', sw: 2, dash: 'dash', z: 2 },
      l1: { id: 'l1', type: 'line', layer: 'front', x1: 130, y1: 50, x2: 200, y2: 60, h2: 'tri', bend: 0.2, sw: 2, z: 3, c1: ['r1'], c2: ['e1'] },
      p1: { id: 'p1', type: 'path', layer: 'front', x: 20, y: 120, w: 100, h: 40, pts: [20, 160, 50, 120, 80, 150, 120, 125], z: 4 },
      b1: { id: 'b1', type: 'bezier', layer: 'base', x: 150, y: 120, w: 100, h: 60, closed: true, sides: 3, nodes: [200, 120, 200, 120, 200, 120, 250, 180, 250, 180, 250, 180, 150, 180, 150, 180, 150, 180], fill: '#2f9e44', z: 5 },
      t1: { id: 't1', type: 'text', layer: 'front', x: 30, y: 220, size: 24, text: 'Hello zibzo', font: 'serif', bold: true, fill: '#e03131', stroke: 'none', z: 6 },
    },
  });
}

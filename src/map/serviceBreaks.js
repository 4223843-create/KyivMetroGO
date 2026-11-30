// ══ РОЗРИВ РУХУ НА ГІЛЦІ («тріщина») ══
// stations.json → service_breaks: [{ between: [slug, slug], note }] — між цими
// станціями потяги не курсують. На карті між ними проріз у формі тріщини, як на
// Арці Свободи: це справжній отвір у фігурах схеми (SVG mask), тож крізь нього
// видно фон карти зі штриховкою в обох темах. Тріщина не виходить за краї ліній.
// Дотик по тріщині показує note.

import { state }     from '../core/state.js';
import { showToast } from '../ui/toast.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const MASKED_ATTR = 'data-break-mask';
const HIT_CLASS   = 'map-break-hit';

// Осьова лінія тріщини в координатах схеми (viewBox KyivMetroScheme.svg) для
// кожної пари сусідніх станцій. Ключ — slug-и пари за абеткою через «|».
const CRACK_PATHS = {
  'G.Slavutych|G.Vydubychi': [[222.4, 172.2], [219.6, 174.9], [217.2, 174.3], [214.4, 176.9], [212.2, 176.2], [210.6, 178.9], [207.6, 182.0]],
};
const CRACK_WIDTH = 1.15; // найбільша напівширина посередині
const HIT_PAD     = 1.5;  // запас для дотику довкола тріщини

const _pairKey = pair => [...pair].sort().join('|');

/** Зигзаг, що звужується до кінців: полігон навколо осьової лінії. */
function _crackPolygon(pts, wmax) {
  const left = [], right = [];
  pts.forEach((pt, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    let dx = b[0] - a[0], dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1; dx /= len; dy /= len;
    const t = i / (pts.length - 1);
    const w = wmax * Math.sin(Math.PI * t) * (i % 2 ? 1 : 0.85);
    left.push([pt[0] - dy * w, pt[1] + dx * w]);
    right.push([pt[0] + dy * w, pt[1] - dx * w]);
  });
  return [...left, ...right.reverse()];
}

const _bbox = poly => poly.reduce((r, [x, y]) => ({
  x1: Math.min(r.x1, x), y1: Math.min(r.y1, y), x2: Math.max(r.x2, x), y2: Math.max(r.y2, y),
}), { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity });

const _pointsAttr = poly => poly.map(p => p.map(n => n.toFixed(2)).join(',')).join(' ');

function _clear(svg) {
  svg.querySelectorAll(`[${MASKED_ATTR}]`).forEach(el => { el.removeAttribute('mask'); el.removeAttribute(MASKED_ATTR); });
  svg.querySelectorAll('.map-break-mask, .' + HIT_CLASS).forEach(el => el.remove());
}

/** Малює (або прибирає) тріщини за state.serviceBreaks. */
export function updateServiceBreaksOnMap(root = document.getElementById('mapInner')) {
  const svg = root?.querySelector('svg');
  if (!svg) return;
  _clear(svg);
  const breaks = (state.serviceBreaks || []).filter(b => CRACK_PATHS[_pairKey(b.between || [])]);
  if (!breaks.length) return;

  const toUser = svg.getScreenCTM()?.inverse();
  if (!toUser) return;
  let defs = svg.querySelector('defs');
  if (!defs) { defs = document.createElementNS(SVG_NS, 'defs'); svg.prepend(defs); }

  // Фігури схеми з їхньою рамкою в координатах схеми
  const shapes = [...svg.querySelectorAll('path, rect, polygon, circle, g.ci-visited-hatch-overlay')]
    .filter(el => !/^[RGB]\./.test(el.id) && !el.hasAttribute('aria-label') && !el.closest('defs')
      && (el.tagName.toLowerCase() === 'g' || !el.closest('g.ci-visited-hatch-overlay')));

  let n = 0;
  breaks.forEach(b => {
    const poly = _crackPolygon(CRACK_PATHS[_pairKey(b.between)], CRACK_WIDTH);
    const box  = _bbox(poly);

    shapes.forEach(el => {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const p1 = new DOMPoint(r.left, r.top).matrixTransform(toUser);
      const p2 = new DOMPoint(r.right, r.bottom).matrixTransform(toUser);
      if (p2.x <= box.x1 || p1.x >= box.x2 || p2.y <= box.y1 || p1.y >= box.y2) return;
      if (el.hasAttribute(MASKED_ATTR)) return; // одна тріщина на фігуру — досить
      // Маска рахується в системі координат самої фігури (з її transform)
      const ctm = el.getScreenCTM?.();
      if (!ctm) return;
      const toEl = ctm.inverse().multiply(svg.getScreenCTM());
      const local = poly.map(([x, y]) => { const q = new DOMPoint(x, y).matrixTransform(toEl); return [q.x, q.y]; });
      const id = `map-break-mask-${n++}`;
      const mask = document.createElementNS(SVG_NS, 'mask');
      mask.setAttribute('id', id);
      mask.setAttribute('class', 'map-break-mask');
      mask.setAttribute('maskUnits', 'userSpaceOnUse');
      mask.setAttribute('x', '-10000'); mask.setAttribute('y', '-10000');
      mask.setAttribute('width', '20000'); mask.setAttribute('height', '20000');
      mask.innerHTML = `<rect x="-10000" y="-10000" width="20000" height="20000" fill="#fff"/>` +
        `<polygon points="${_pointsAttr(local)}" fill="#000"/>`;
      defs.appendChild(mask);
      el.setAttribute('mask', `url(#${id})`);
      el.setAttribute(MASKED_ATTR, '');
    });

    // Невидима ділянка для дотику — над зонами станцій, лише вздовж тріщини
    const hit = document.createElementNS(SVG_NS, 'polygon');
    hit.setAttribute('class', HIT_CLASS);
    hit.setAttribute('points', _pointsAttr(_crackPolygon(CRACK_PATHS[_pairKey(b.between)], CRACK_WIDTH + HIT_PAD)));
    hit.setAttribute('fill', 'transparent');
    hit.setAttribute('role', 'button');
    hit.setAttribute('aria-label', b.note || 'Рух перервано');
    hit.style.cursor = 'pointer';
    hit.addEventListener('click', e => { e.stopPropagation(); if (b.note) showToast(b.note, 3500); });
    svg.appendChild(hit);
  });
}

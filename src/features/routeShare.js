// ══ «Маршрут» → картинка, щоб надіслати (Linka, 2026-12-16) ══
// Малюємо власну картку на canvas (не скриншот DOM): звідки / через / куди, час,
// нотатки, блоки «пересядьте тут» / «вийдіть тут» з вагоном і дверима.
// Кольори й шрифт — з поточної теми. Надсилання — системне вікно «Поділитися»
// (нативно: Filesystem + Share, як резервна копія; веб: navigator.share або завантаження).

import { Capacitor }  from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share }      from '@capacitor/share';

/**
 * @typedef {{ wagon:any, doors?:any }} Pos
 * @typedef {{ label:string, positions:Pos[] }} SeatGroup
 * @typedef {{ action:string, name:string, color:string, groups:SeatGroup[] }} ShareStop
 * @typedef {{ label:string, name:string, color:string }} SharePoint
 * @typedef {{ points:SharePoint[], total:string, range:string, notes:string[], exit:string, stops:ShareStop[] }} ShareRoute
 */

const W = 360;      // ширина в CSS-пікселях (як телефон)
const SCALE = 3;    // чітко на будь-якому екрані
const PAD = 16;

/** Перетворює будь-який CSS-колір (зокрема var(--…)) на rgb(). */
function _resolve(color) {
  const el = document.createElement('span');
  el.style.color = color;
  el.style.display = 'none';
  document.body.appendChild(el);
  const c = getComputedStyle(el).color;
  el.remove();
  return c;
}

function _theme() {
  const css = getComputedStyle(document.documentElement);
  const v = name => css.getPropertyValue(name).trim();
  return {
    bg:    v('--bg-sheet') || '#2c2c2e',
    card:  v('--bg-card')  || '#3a3a3c',
    pill:  v('--bg-pill')  || '#1c1c1e',
    text:  _resolve('var(--text-muted)'),
    font:  getComputedStyle(document.body).fontFamily || 'Arial, sans-serif',
  };
}

/** Розбиває текст на рядки за шириною. */
function _wrap(ctx, text, maxW) {
  const out = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const word of para.split(' ')) {
      const t = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(t).width > maxW) { out.push(line); line = word; } else line = t;
    }
    out.push(line);
  }
  return out;
}

function _round(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * Малює (або лише міряє, коли draw=false) і повертає висоту.
 * @param {CanvasRenderingContext2D} ctx
 * @param {ShareRoute} r
 * @param {ReturnType<typeof _theme>} th
 * @param {boolean} draw
 */
function _layout(ctx, r, th, draw) {
  const font = (size, weight = 400) => `${weight} ${size}px ${th.font}`;
  const caps = on => { if ('fontVariantCaps' in ctx) /** @type {any} */ (ctx).fontVariantCaps = on ? 'small-caps' : 'normal'; };
  const center = W / 2;
  let y = PAD;
  ctx.textBaseline = 'alphabetic';

  // Звідки / через / куди — як поля у шторці
  for (const p of r.points) {
    const h = 44;
    if (draw) {
      ctx.fillStyle = th.card; _round(ctx, PAD, y, W - PAD * 2, h, 12); ctx.fill();
      ctx.fillStyle = th.text; ctx.font = font(13); caps(false); ctx.textAlign = 'left';
      ctx.fillText(p.label, PAD + 14, y + 27);
      ctx.fillStyle = p.color; _round(ctx, PAD + 72, y + 12, 4, 20, 2); ctx.fill();
      ctx.fillStyle = th.text; ctx.font = font(17, 600); caps(true);
      ctx.fillText(p.name, PAD + 86, y + 28);
      caps(false);
    }
    y += h + 6;
  }

  // Час
  y += 18;
  if (draw) { ctx.fillStyle = th.text; ctx.textAlign = 'center'; ctx.font = font(26, 700); ctx.fillText(r.total, center, y + 22); }
  y += 30;
  if (r.range) {
    if (draw) { ctx.font = font(13); ctx.fillText(r.range, center, y + 14); }
    y += 22;
  }
  if (r.exit) {
    if (draw) { ctx.font = font(13); ctx.fillText(r.exit, center, y + 14); }
    y += 20;
  }

  // Нотатки (останній поїзд тощо)
  ctx.font = font(13);
  for (const n of r.notes) {
    y += 8;
    for (const line of _wrap(ctx, n, W - PAD * 2)) {
      if (draw) { ctx.textAlign = 'center'; ctx.fillStyle = th.text; ctx.fillText(line, center, y + 14); }
      y += 18;
    }
  }

  // Блоки «пересядьте тут» / «вийдіть тут»
  const PILL_H = 46, GAP = 6, MIN_W = 64;
  for (const st of r.stops) {
    y += 12;
    const top = y;
    // спершу міряємо висоту блоку
    let h = 12 + 18 + 22;
    for (const [gi, g] of st.groups.entries()) {
      if (gi > 0) h += 10;
      if (g.label) { ctx.font = font(13); h += 10 + _wrap(ctx, g.label, W - PAD * 2 - 28).length * 18; }
      h += 8 + g.positions.length * PILL_H + (g.positions.length - 1) * 34;
    }
    h += 14;
    if (draw) { ctx.fillStyle = th.card; _round(ctx, PAD, top, W - PAD * 2, h, 12); ctx.fill(); }
    y = top + 12;
    if (draw) { ctx.fillStyle = th.text; ctx.textAlign = 'center'; ctx.font = font(13); ctx.fillText(st.action, center, y + 13); }
    y += 18;
    if (draw) { ctx.font = font(17, 600); caps(true); ctx.fillText(st.name, center, y + 16); caps(false); }
    y += 22;
    for (const [gi, g] of st.groups.entries()) {
      if (gi > 0) y += 10;
      if (g.label) {
        ctx.font = font(13);
        y += 10;
        for (const line of _wrap(ctx, g.label, W - PAD * 2 - 28)) {
          if (draw) { ctx.fillStyle = th.text; ctx.textAlign = 'center'; ctx.fillText(line, center, y + 13); }
          y += 18;
        }
      }
      y += 8;
      // Стовпчики вагон / двері рівняються по найширшій пілюлі (як у шторці)
      ctx.font = font(26, 700);
      const colW = key => Math.max(MIN_W, ...g.positions.map(p => p[key] != null && p[key] !== '' ? ctx.measureText(String(p[key])).width + 28 : 0));
      const wW = colW('wagon'), dW = colW('doors');
      g.positions.forEach((p, i) => {
        if (i > 0) {
          if (draw) { ctx.font = font(13); ctx.fillStyle = th.text; ctx.textAlign = 'center'; ctx.fillText('або', center, y + 21); }
          y += 34;
        }
        const hasDoors = p.doors != null && p.doors !== '';
        const total = hasDoors ? wW + GAP + dW : wW;
        let x = center - total / 2;
        const cells = [['ВАГОН', p.wagon, wW]];
        if (hasDoors) cells.push(['ДВЕРІ', p.doors, dW]);
        for (const [lab, num, cw] of cells) {
          if (draw) {
            ctx.fillStyle = th.pill; _round(ctx, x, y, cw, PILL_H, 8); ctx.fill();
            ctx.textAlign = 'center';
            ctx.fillStyle = th.text; ctx.font = font(9); ctx.fillText(lab, x + cw / 2, y + 14);
            ctx.fillStyle = st.color; ctx.font = font(26, 700); ctx.fillText(String(num), x + cw / 2, y + 40);
          }
          x += cw + GAP;
        }
        y += PILL_H;
      });
    }
    y = top + h;
  }

  // Підпис
  y += 16;
  if (draw) { ctx.fillStyle = th.text; ctx.textAlign = 'center'; ctx.font = font(11); ctx.fillText('KyivMetroGO', center, y + 11); }
  y += 11 + PAD;
  return y;
}

/**
 * Малює картинку маршруту.
 * @param {ShareRoute} r
 * @returns {HTMLCanvasElement}
 */
export function drawRouteImage(r) {
  const th = _theme();
  // Кольори ліній приходять як var(--line-…) — canvas їх не розуміє
  r = { ...r,
    points: r.points.map(p => ({ ...p, color: _resolve(p.color) })),
    stops: r.stops.map(st => ({ ...st, color: _resolve(st.color) })) };
  const probe = document.createElement('canvas').getContext('2d');
  const H = Math.ceil(_layout(probe, r, th, false));
  const canvas = document.createElement('canvas');
  canvas.width = W * SCALE;
  canvas.height = H * SCALE;
  const ctx = canvas.getContext('2d');
  ctx.scale(SCALE, SCALE);
  ctx.fillStyle = th.bg;
  ctx.fillRect(0, 0, W, H);
  _layout(ctx, r, th, true);
  return canvas;
}

/**
 * Відкриває системне «Поділитися» з картинкою маршруту.
 * @param {ShareRoute} r
 * @param {string} filename  без розширення
 */
export async function shareRouteImage(r, filename) {
  const canvas = drawRouteImage(r);
  const name = `${filename}.png`;
  const title = r.points.map(p => p.name).join(' → ');
  try {
    if (Capacitor.isNativePlatform()) {
      const data = canvas.toDataURL('image/png').split(',')[1];
      await Filesystem.writeFile({ path: name, data, directory: Directory.Cache });
      const { uri } = await Filesystem.getUri({ directory: Directory.Cache, path: name });
      await Share.share({ title, files: [uri], dialogTitle: 'Поділитися маршрутом' });
      return;
    }
    const blob = await new Promise(res => canvas.toBlob(res, 'image/png'));
    if (!blob) return;
    const file = new File([blob], name, { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title });
      return;
    }
    // Немає «Поділитися» (комп'ютер) — просто завантажуємо картинку
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  } catch (err) {
    // Закрили вікно «Поділитися» — не помилка
    if (err?.name === 'AbortError' || /cancel/i.test(err?.message || '')) return;
    throw err;
  }
}

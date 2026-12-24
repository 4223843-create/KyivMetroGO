// ══ FEEDBACK API ══
// Відповідальність: зберегти зміни локально + відправити на Formspree.
// Не знає про DOM. Спілкується з іншими модулями через bus.

import { getPref } from '../../core/prefs.js';
import { state as appState }        from '../../core/state.js';
import { bus }                      from '../../core/eventBus.js';
import { isDevMode, appendDevLog }  from '../devFlags.js';
import {
  saveLocalEdit, removeLocalEdit,
  applyLocalLayer, saveExitLabel,
} from '../../data/localEdits.js';
import { fbState, resetFbState }    from './fbState.js';
import { extractFinalValues, buildChangeText } from './fbUtils.js';

import { sendStationEdit, queueStationEdit } from '../../services/feedbackOutbox.js';
let _isSubmitting   = false;

/**
 * Зберігає змінені у формі підписи (fbState.changedLabels) у Storage.
 * Викликається під час submit — єдина точка запису.
 * @returns {string[]} рядки для Formspree
 */
export function flushLabelChanges(slug) {
  const s = appState.stationsData?.[slug];
  const changes = Object.entries(fbState.changedLabels).map(([idx, text]) => {
    const p   = s?.positions?.[idx];
    const loc = [p?.dir, p?.exit].filter(Boolean).join(' · ');
    saveExitLabel(slug, Number(idx), text);
    return `${loc}: НОВИЙ ОПИС [${text}]`;
  });
  fbState.changedLabels = {};
  return changes;
}

export async function submitFeedback(background = false) {
  if (_isSubmitting) return;
  _isSubmitting = true;

  const slug = fbState.slug;
  if (!slug) { _isSubmitting = false; return; }

  const s = appState.stationsData[slug];

  // ── Збираємо зміни позицій ──────────────────────────────
  const posChanges = [];
  s.positions?.forEach((p, i) => {
    const orig = fbState.original[i];
    const cur  = fbState.current[i];
    if (!orig || !cur) return;
    if (cur.isClosed && !orig.isClosed) { posChanges.push({ i, p, closed: true }); return; }
    const reopened = !!orig.isClosed && !cur.isClosed;
    const vals     = extractFinalValues(cur);
    const origVals = extractFinalValues({ ...orig, isClosed: cur.isClosed });
    if (!vals || !origVals) return;
    if (vals.finalW !== origVals.finalW || vals.finalD !== origVals.finalD) {
      posChanges.push({ i, p, nw: vals.finalW, nd: vals.finalD, reopened });
    } else if (reopened) {
      posChanges.push({ i, p, reopened });   // лише знято позначку — позиція знову така, як у даних
    }
  });

  const newExits = Object.keys(fbState.current)
    .filter(idx => fbState.current[idx].isNew)
    .map(idx => {
      const st   = fbState.current[idx];
      const vals = extractFinalValues(st);
      return vals ? { idx, st, vals } : null;
    }).filter(Boolean);

  const labelChanges = flushLabelChanges(slug);
  const comment = fbState.comment.trim();

  // ── Нічого не змінилось ─────────────────────────────────
  if (!posChanges.length && !newExits.length && !labelChanges.length && !comment) {
    _isSubmitting = false;
    return;
  }

  // ── Зберігаємо локально ─────────────────────────────────
  posChanges.forEach(c => {
    if (c.reopened && c.nw === undefined) { removeLocalEdit(slug, c.i); return; }
    saveLocalEdit(slug, c.i,
      c.closed ? { wagon: c.p.wagon, doors: c.p.doors, closed: true }
               : { wagon: c.nw,      doors: c.nd });
  });
  newExits.forEach(({ idx, st, vals }) =>
    saveLocalEdit(slug, idx, {
      wagon: vals.finalW, doors: vals.finalD,
      dir: st.dir, label: fbState.labels[idx], isNew: true,
      ...(st.vestibule ? { vestibule: st.vestibule } : {}),
    })
  );

  // ── Dev log ─────────────────────────────────────────────
  if (isDevMode()) {
    posChanges.forEach(c => {
      const base = { station: s.name, slug, dir: c.p.dir || '—', exit: c.p.exit || '—', posIdx: c.i };
      if (c.closed) appendDevLog({ ...base, field: 'closed', from: 'відкритий', to: 'закритий' });
      else {
        if (c.reopened) appendDevLog({ ...base, field: 'closed', from: 'закритий', to: 'відкритий' });
        if (c.nw === undefined) return;
        if (String(c.nw) !== String(c.p.wagon)) appendDevLog({ ...base, field: 'wagon', from: c.p.wagon, to: c.nw });
        if (String(c.nd) !== String(c.p.doors)) appendDevLog({ ...base, field: 'doors', from: c.p.doors, to: c.nd });
      }
    });
    newExits.forEach(({ idx, st, vals }) =>
      appendDevLog({ station: s.name, slug, dir: st.dir || '—', exit: fbState.labels[idx] || '—', posIdx: idx, field: 'new_exit', from: null, to: `вагон ${vals.finalW}, двері ${vals.finalD}` })
    );
  }

  // ── Застосовуємо локально та повідомляємо шини ──────────
  applyLocalLayer();
  resetFbState();                               // ← стан чистий ДО station:refresh
  bus.emit('station:refresh');

  // ── Відправка на Formspree ───────────────────────────────
  if (getPref('localOnlyFeedback')) {
    _isSubmitting = false;
    bus.emit('feedback:submit-ui', { status: 'local-only', background });
    return;
  }

  bus.emit('feedback:submit-ui', { status: 'sending', background });

  const formspreeLines = [
    ...posChanges.map(c => buildChangeText(c.p, c.nw ?? c.p.wagon, c.nd ?? c.p.doors, !!c.closed, !!c.reopened)),
    ...newExits.map(({ st, vals }) => st.vestibule
      ? `${st.dir}: ВЕСТИБЮЛЬ ${st.vestibule} ВІДКРИТО (вагон ${vals.finalW}, двері ${vals.finalD})`
      : `${st.dir}: НОВИЙ ВИХІД (вагон ${vals.finalW}, двері ${vals.finalD})`),
    ...labelChanges,
    ...(comment ? [`КОМЕНТАР: ${comment}`] : []),
  ];
  const body = { station: s.name, changes: formspreeLines.join('\n') };

  try {
    const result = await sendStationEdit(body);
    if (result === 'sent') {
      bus.emit('feedback:submit-ui', { status: 'success', background });
    } else if (result === 'rejected') {
      // Formspree лист не прийме і пізніше — у черзі він би лише висів
      console.error('[KyivMetroGO] Formspree відхилив правку');
      bus.emit('feedback:submit-ui', { status: 'rejected', background });
      if (background) bus.emit('form:rejected', { station: s.name });
    } else {
      // Лист чекає в черзі й піде сам, щойно з'явиться мережа
      queueStationEdit(body);
      console.warn('[KyivMetroGO] Formspree недоступний, правку поставлено в чергу');
      bus.emit('feedback:submit-ui', { status: 'network-error', background });
    }
  } finally {
    _isSubmitting = false;
  }
}
// ui/review.js: the daily review screen (SPECS S11 F2). Route: #/review.
//
//   render(el, route) -> cleanup
// The landing shows the due cards (or, with none due, when the next one falls due and "Practise
// anyway"), then the mistakes list with "Practise these". A run is drawn by ui/lesson.js
// (renderReview) exactly as a lesson is: re-queue once, feedback sheet, report, resume, summary.
// A review resume ({lessonId: 'review', kind, ids, seed, results}) reopens that run; it is dropped
// when one of its ids is no longer in the compiled content.
// Which cards a run takes: reviewpick.js (pure).

import * as store from '../store.js';
import * as content from '../content.js';
import * as session from '../session.js';
import { dueText } from '../streak.js';
import { SESSION_MAX, dueIds, anywayIds, mistakeIds, nextDue, anyCards as hasCards } from '../reviewpick.js';
import { renderReview } from './lesson.js';
import { teNode } from './te.js';
import { h, ensureStyles, makeCtx, audioButtons, teWords, icon } from '../ex/common.js';

let styled = false;
function reviewStyles() {
  ensureStyles();
  if (styled || typeof document === 'undefined') return;
  styled = true;
  const href = new URL('../../css/review.css', import.meta.url).href;
  if ([...document.querySelectorAll('link[rel="stylesheet"]')].some(l => l.href === href)) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  document.head.append(link);
}

// ---- the screen -------------------------------------------------------------------------------

export async function render(el, route) {
  reviewStyles();
  let runCleanup = null;
  const cleanup = () => { if (typeof runCleanup === 'function') { try { runCleanup(); } catch { /* gone */ } } runCleanup = null; };

  let index, units, letters;
  try {
    index = await content.loadIndex();
    units = (await Promise.all((index.units || []).map(u => content.loadUnit(u.id).catch(() => null)))).filter(Boolean);
    letters = await content.loadLetters().catch(() => null);
  } catch {
    el.replaceChildren(h('section', { class: 'state-error', role: 'alert' },
      h('h1', { class: 'screen-title', text: 'Review' }),
      h('p', { text: 'Review could not be loaded. Check your connection and try again.' }),
      h('a', { class: 'btn btn-quiet', href: '#/', text: 'Go to Learn' })));
    return cleanup;
  }
  const ids = content.contentIds(units, letters);
  const items = new Map();
  for (const u of units) for (const it of u.items || []) items.set(it.id, it);
  const letterById = new Map(((letters && letters.letters) || []).map(l => [l.id, l]));

  async function startRun(kind, list) {
    const shell = document.getElementById('shell');
    if (shell) shell.dataset.layout = 'focus';   // inside a run: no navigation (DESIGN 5)
    el.replaceChildren();
    window.scrollTo(0, 0);
    runCleanup = await renderReview(el, { kind, ids: list.slice() });
  }

  // A saved review run comes back first (S11: rebuilt from its ids and seed, never from what is due now).
  const saved = store.get('resume');
  if (saved && saved.lessonId === 'review' && Array.isArray(saved.results)) {
    if (Array.isArray(saved.ids) && saved.ids.length && saved.ids.every(id => ids.has(id))) {
      await startRun(saved.kind || 'due', saved.ids);
      return cleanup;
    }
    session.clearResume();   // a card left the content: the saved run is dropped
  }

  const cards = store.get('cards');
  const now = new Date();
  const due = dueIds(cards, ids, now);
  const anyCards = hasCards(cards, ids);

  const page = h('section', { class: 'review', 'data-due': String(due.length) },
    h('h1', { class: 'screen-title', text: 'Review' }));

  // ---- due / nothing due ----
  if (due.length) {
    const start = h('button', { type: 'button', class: 'btn btn-main rv-start', text: 'Start review' });
    start.addEventListener('click', () => startRun('due', due));
    page.append(h('section', { class: 'rv-card rv-due', 'aria-labelledby': 'rv-due-h' },
      h('h2', { class: 'rv-h', id: 'rv-due-h' }, h('span', { class: 'rv-count', text: String(due.length) }),
        h('span', { text: due.length === 1 ? ' card to review' : ' cards to review' })),
      h('p', { class: 'rv-sub', text: 'Words and letters you learned, back at the right time so they stick.' }),
      start));
  } else if (anyCards) {
    const when = nextDue(cards, ids);
    const anyway = h('button', { type: 'button', class: 'btn btn-secondary rv-anyway', text: 'Practise anyway' });
    anyway.addEventListener('click', () => startRun('anyway', anywayIds(cards, ids)));
    page.append(h('section', { class: 'rv-card rv-none', 'aria-labelledby': 'rv-none-h' },
      h('h2', { class: 'rv-h', id: 'rv-none-h', text: 'Nothing to review right now' }),
      when ? h('p', { class: 'rv-next', text: `Next card due ${dueText(when, now)}.` }) : null,
      h('p', { class: 'rv-sub', text: 'Practise anyway runs your 10 weakest cards. It counts like any review.' }),
      anyway));
  } else {
    page.append(h('section', { class: 'rv-card rv-empty', 'aria-labelledby': 'rv-empty-h' },
      h('h2', { class: 'rv-h', id: 'rv-empty-h', text: 'Nothing to review yet' }),
      h('p', { class: 'rv-sub', text: 'Finish a lesson and its words come back here to review.' }),
      h('a', { class: 'btn btn-main', href: '#/', text: 'Go to Learn' })));
  }

  // ---- mistakes ----
  const mistakes = store.get('mistakes') || {};
  const list = mistakeIds(mistakes, ids);
  const cx = makeCtx({ item: x => items.get(x) || null });
  const rows = list.map(id => mistakeRow(id, mistakes[id], cx)).filter(Boolean);
  const sec = h('section', { class: 'rv-mistakes', 'aria-labelledby': 'rv-m-h', 'data-n': String(rows.length) },
    h('h2', { class: 'rv-h2', id: 'rv-m-h', text: 'Your mistakes' }));
  if (rows.length) {
    const practise = h('button', { type: 'button', class: 'btn btn-secondary rv-practise',
      text: rows.length > SESSION_MAX ? `Practise the newest ${SESSION_MAX}` : 'Practise these' });
    practise.addEventListener('click', () => startRun('mistakes', list.slice(0, SESSION_MAX)));
    sec.append(h('p', { class: 'rv-sub', text: 'Cards you missed, newest first. A right answer on the first try takes one off.' }),
      practise, h('ul', { class: 'rv-list' }, rows));
  } else {
    sec.append(h('p', { class: 'rv-sub rv-m-empty', text: 'No mistakes waiting. Words you miss in lessons and reviews show up here.' }));
  }
  page.append(sec);
  el.replaceChildren(page);
  // S27 B: #/review?show=mistakes (the lesson summary's "Words to revisit") lands on the mistakes list
  if (route && route.query && route.query.show === 'mistakes') {
    sec.dataset.focus = '';
    const target = sec.querySelector('.rv-practise') || sec.querySelector('#rv-m-h');
    if (target && target.id === 'rv-m-h') target.setAttribute('tabindex', '-1');
    setTimeout(() => {
      if (!sec.isConnected) return;
      let reduce = false;
      try { reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { /* ignore */ }
      try { sec.scrollIntoView({ block: 'start', behavior: reduce ? 'instant' : 'smooth' }); } catch { /* ignore */ }
      try { if (target) target.focus({ preventScroll: true }); } catch { /* ignore */ }
    }, 0);
  }
  return cleanup;

  function missed(n) {
    const k = Number(n) || 1;
    return k === 1 ? 'Missed once' : `Missed ${k} times`;
  }

  function mistakeRow(id, m, cx) {
    if (id.startsWith('L:')) {
      const l = letterById.get(id.slice(2));
      if (!l) return null;
      const onCarrier = l.type === 'sign' || l.type === 'mark' || l.type === 'final';
      return h('li', { class: 'rv-item rv-letter', 'data-card': '', 'data-id': id },
        h('div', { class: 'stack-row' }, audioButtons(l, cx, { label: `Play ${l.rom || 'letter'}` }),
          h('div', { class: 'stack' }, teNode(onCarrier ? (l.say || l.glyph) : (l.glyph || l.say), { class: 'te-md' }),
            l.rom && cx.settings.rom !== 'off' ? h('span', { class: 'rom', text: l.rom }) : null,   // the letter's name
            h('p', { class: 'en', text: 'Letter' }))),
        h('p', { class: 'rv-missed' }, icon('cross', 'rv-missed-icon'), h('span', { text: missed(m.n) })));
    }
    const it = items.get(id);
    if (!it) return null;
    return h('li', { class: 'rv-item', 'data-card': '', 'data-id': id },
      h('div', { class: 'stack-row' }, audioButtons(it, cx),
        h('div', { class: 'stack' }, teWords(it, cx, 'md'), h('p', { class: 'en', text: it.en }))),
      h('p', { class: 'rv-missed' }, icon('cross', 'rv-missed-icon'), h('span', { text: missed(m.n) })));
  }
}

// ui/review.js: the daily review screen (SPECS S11 F2). Route: #/review.
//
//   render(el, route) -> cleanup
// The landing shows the due cards (or, with none due, when the next one falls due and "Practise
// anyway"), then the mistakes list with "Practise these". A run is drawn by ui/lesson.js
// (renderReview) exactly as a lesson is: re-queue once, feedback sheet, report, resume, summary.
// A review resume ({lessonId: 'review', kind, ids, seed, results}) reopens that run; it is dropped
// when one of its ids is no longer in the compiled content.
// Which cards a run takes: reviewpick.js (pure).
// S39: #/review?go=1 (Home's button) starts the run at once, #/review?go=mistakes the mistakes; the start screen is
// for the menu, and is what is shown when there is nothing to start.
// S44: &n=10 a review of at most 10; ?go=over the words known least; ?read=1 (&new=letter ids) "Read your own words".

import * as store from '../store.js';
import * as content from '../content.js';
import * as session from '../session.js';
import { dueText, localDate, addDays } from '../streak.js';
import { SESSION_MAX, dueIds, dueCount, trickyIds, anywayIds, mistakeIds, nextDue, learntOn, anyCards as hasCards } from '../reviewpick.js';
import { countWords, dayNo } from '../today.js';
import { ownWords } from '../reading.js';
import { renderReview } from './lesson.js';
import { loadFailed, partMissing, retryPart } from './load-failed.js';   // S37, S38 V3
import { teNode } from './te.js';
import { meaning } from './meaning.js';   // S44 D6: how a meaning looks in a list
import { emptyKolam } from './kolam.js';
import { backLink, kolamGround } from './back.js';
import { h, ensureStyles, addStyles, makeCtx, audioButtons, teWords, icon } from '../ex/common.js';

let styled = null;
function reviewStyles() {
  return (styled = styled || Promise.all([ensureStyles(), addStyles(new URL('../../css/review.css', import.meta.url))]));
}

// ---- the screen -------------------------------------------------------------------------------

export async function render(el, route) {
  await reviewStyles();
  let runCleanup = null;
  let left = false;
  // leaving the screen; also what "Try again" put in this place
  const leave = () => { left = true; cleanup(); };
  const redraw = async () => { const c = await render(el, route); if (left) { if (typeof c === 'function') c(); } else runCleanup = c; };
  const cleanup = () => { if (typeof runCleanup === 'function') { try { runCleanup(); } catch { /* gone */ } } runCleanup = null; };

  let index, units, letters;
  try {
    index = await content.loadIndex();
    units = await Promise.all((index.units || []).map(u => content.loadUnit(u.id).catch(() => null)));
    letters = await content.loadLetters().catch(() => null);
  } catch {
    el.replaceChildren(loadFailed(async () => {
      await redraw();
      const b = el.querySelector('.load-retry');
      if (b) b.focus();   // still not loaded: the focus stays on the button
    }, { title: 'Review' }));
    return leave;
  }
  // S38 V3: a file that did not arrive: its words are not gone, so nothing is counted and nothing is thrown away
  const missing = units.some(u => !u) || !letters;
  units = units.filter(Boolean);
  const ids = content.contentIds(units, letters);
  const items = new Map();
  for (const u of units) for (const it of u.items || []) items.set(it.id, it);
  const letterById = new Map(((letters && letters.letters) || []).map(l => [l.id, l]));

  async function startRun(kind, list) {
    const shell = document.getElementById('shell');
    if (shell) shell.dataset.layout = 'focus';   // inside a run: no navigation (DESIGN 5)
    cleanup();   // the run before it ("Do 15 more")
    el.replaceChildren();
    window.scrollTo(0, 0);
    runCleanup = await renderReview(el, { kind, ids: list.slice(), run: startRun });
  }

  // A saved review run comes back first (S11: rebuilt from its ids and seed, never from what is due now).
  const saved = session.savedRun('review');
  const waits = missing && !!(saved && Array.isArray(saved.results) && saved.results.length);
  if (saved && Array.isArray(saved.results) && !missing) {
    if (Array.isArray(saved.ids) && saved.ids.length && saved.ids.every(id => ids.has(id))) {
      await startRun(saved.kind || 'due', saved.ids);
      return leave;
    }
    session.clearResume('review');   // a card left the content: the saved run is dropped
  }

  // S32 rule 26: "Go again on the ones you missed", from the end of a lesson
  const again = String((route && route.query && route.query.again) || '').split(',').filter(id => ids.has(id)).slice(0, SESSION_MAX);
  if (again.length && !waits) {
    history.replaceState(history.state, '', '#/review');   // a reload after the run lands on Review, not in it again
    await startRun('again', again);
    return leave;
  }

  const cards = store.get('cards');
  const now = new Date();

  // S44 B5: words the learner says already and can read now; with none of them the screen is the usual one
  if (route && route.query && route.query.read) {
    const own = ownWords([...items.values()], { cards, letters: (store.get('progress') || {}).letters, reads: !!(store.get('settings') || {}).reads,
      fresh: String(route.query.new || '').split(',').filter(Boolean), turn: dayNo(localDate(now)) });
    if (own.length && await (await import('./write.js')).readRun(el, own)) return leave;
  }
  const due = dueIds(cards, ids, now);
  const total = dueCount(cards, ids, now);
  const anyCards = hasCards(cards, ids);

  // S39: one tap from Home. With a file missing the screen says so first.
  const go = String((route && route.query && route.query.go) || '');
  if (go) history.replaceState(history.state, '', '#/review');   // a reload after the run lands on Review
  if (go && !missing) {
    const most = Number(route.query.n);   // S44 B2: the number Home said is the number that opens
    const now = most >= 1 ? dueIds(cards, ids, new Date(), Math.floor(most)) : due;
    const newest = go === 'mistakes' ? mistakeIds(store.get('mistakes') || {}, ids).slice(0, SESSION_MAX) : [];
    const [kind, take] = newest.length ? ['mistakes', newest] : now.length && go !== 'over' ? ['due', now] : ['anyway', anywayIds(cards, ids)];
    if (take.length) {
      await startRun(kind, take);
      return leave;
    }
  }

  const lead = h('div', { class: 'rv-lead' }), side = h('div', { class: 'rv-side' });   // S41 N4: side by side on a wide window
  const page = h('section', { class: 'review has-ground', 'data-due': String(due.length), 'data-total': missing ? '' : String(total.total) },
    backLink('#/practice', 'Practice'), h('h1', { class: 'screen-title', text: 'Review' }));
  if (missing) {
    const part = partMissing(retryPart(() => Promise.all([content.loadLetters(), ...(index.units || []).map(u => content.loadUnit(u.id))]), redraw));
    if (part) page.append(part);
  }

  // ---- due / nothing due ----
  if (waits) {
    lead.append(h('section', { class: 'rv-card rv-waits', 'aria-labelledby': 'rv-waits-h' },
      h('h2', { class: 'rv-h', id: 'rv-waits-h', text: 'Your half-done review is saved' }),
      h('p', { class: 'rv-sub', text: 'It goes on when everything has loaded.' })));
  } else if (missing) {
    if (due.length) {
      const start = h('button', { type: 'button', class: 'btn btn-main rv-start', text: 'Start review' });
      start.addEventListener('click', () => startRun('due', due));
      lead.append(h('section', { class: 'rv-card rv-due', 'aria-labelledby': 'rv-due-h' },
        h('h2', { class: 'rv-h', id: 'rv-due-h', text: 'Some of your review is here' }),
        h('p', { class: 'rv-sub', text: 'You can start with what has loaded. The rest is safe.' }), start));
    }
  } else if (due.length) {
    const start = h('button', { type: 'button', class: 'btn btn-main rv-start', text: 'Start review' });
    start.addEventListener('click', () => startRun('due', due));
    lead.append(h('section', { class: 'rv-card rv-due', 'aria-labelledby': 'rv-due-h' },
      h('h2', { class: 'rv-h', id: 'rv-due-h' }, h('span', { class: 'rv-count', text: String(total.total) }),
        h('span', { text: ` ${countWords(total).replace(/^\d+ /, '')} to review` })),
      // S32 rule 28: the true number, and how much of it is this review
      total.total > due.length ? h('p', { class: 'rv-sub', text: `${due.length} now, ${total.total - due.length} more after that.` })
        // S39: said only when it is so for every one of them
        : learntOn(cards, due) === addDays(localDate(now), -1) ? h('p', { class: 'rv-sub', text: 'You met these yesterday.' }) : null,
      start));
  } else if (anyCards) {
    const when = nextDue(cards, ids);
    const anyway = h('button', { type: 'button', class: 'btn btn-secondary rv-anyway', text: 'Practise anyway' });
    anyway.addEventListener('click', () => startRun('anyway', anywayIds(cards, ids)));
    lead.append(h('section', { class: 'rv-card rv-none', 'aria-labelledby': 'rv-none-h' }, emptyKolam('rest'),
      h('h2', { class: 'rv-h', id: 'rv-none-h', text: 'Nothing to review right now' }),
      when ? h('p', { class: 'rv-next', text: `Next review ${dueText(when, now)}.` }) : null,
      h('p', { class: 'rv-sub', text: 'You can still practise the 10 you know least.' }),
      anyway));
  } else {
    lead.append(h('section', { class: 'rv-card rv-empty', 'aria-labelledby': 'rv-empty-h' }, emptyKolam('review'),
      h('h2', { class: 'rv-h', id: 'rv-empty-h', text: 'Nothing to review yet' }),
      h('p', { class: 'rv-sub', text: 'Finish a lesson and its words come back here to review.' }),
      h('a', { class: 'btn btn-main', href: '#/', text: 'Go to Learn' })));
  }

  // ---- mistakes ----
  const mistakes = store.get('mistakes') || {};
  // S32 rule 14: the ones that keep slipping, in a list of their own; they are not shown twice
  const tricky = trickyIds(cards, ids).filter(id => id.startsWith('L:') ? letterById.has(id.slice(2)) : items.has(id));
  const list = mistakeIds(mistakes, ids).filter(id => !tricky.includes(id));
  const cx = makeCtx({ item: x => items.get(x) || null });
  const rows = list.map(id => mistakeRow(id, missed(mistakes[id].n), cx)).filter(Boolean);
  const canRun = !waits;   // a new run would replace the half-done one
  if (tricky.length) {
    const go = h('button', { type: 'button', class: 'btn btn-secondary rv-tricky-go',
      text: tricky.length > SESSION_MAX ? `Practise the first ${SESSION_MAX}` : 'Practise these' });
    go.addEventListener('click', () => startRun('tricky', tricky.slice(0, SESSION_MAX)));
    side.append(h('section', { class: 'rv-mistakes rv-tricky', 'aria-labelledby': 'rv-t-h', 'data-n': String(tricky.length) },
      h('h2', { class: 'rv-h2', id: 'rv-t-h', text: 'Tricky words' }),
      h('p', { class: 'rv-sub', text: 'These keep slipping. You see the card first, then the question.' }), canRun ? go : null,
      h('ul', { class: 'rv-list' }, tricky.map(id => mistakeRow(id, `Forgotten ${Number(cards[id].lapses) || 0} times`, cx)))));
  }
  const sec = h('section', { class: 'rv-mistakes', 'aria-labelledby': 'rv-m-h', 'data-n': String(rows.length) },
    h('h2', { class: 'rv-h2', id: 'rv-m-h', text: 'Your mistakes' }));
  if (rows.length) {
    const practise = h('button', { type: 'button', class: 'btn btn-secondary rv-practise',
      text: rows.length > SESSION_MAX ? `Practise the newest ${SESSION_MAX}` : 'Practise these' });
    practise.addEventListener('click', () => startRun('mistakes', list.slice(0, SESSION_MAX)));
    sec.append(h('p', { class: 'rv-sub', text: 'Newest first. Get one right on the first try and it leaves this list.' }),
      canRun ? practise : null, h('ul', { class: 'rv-list' }, rows));
  } else {
    sec.append(h('p', { class: 'rv-sub rv-m-empty', text: 'No mistakes waiting. Words you miss in lessons and reviews show up here.' }));
  }
  if (rows.length || !missing) side.append(sec);
  const both = [lead, side].filter(x => x.childElementCount);
  page.append(h('div', { class: both.length > 1 ? 'rv-cols' : null }, both), kolamGround());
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
  return leave;

  function missed(n) {
    const k = Number(n) || 1;
    return k === 1 ? 'Missed once' : `Missed ${k} times`;
  }

  function mistakeRow(id, says, cx) {
    if (id.startsWith('L:')) {
      const l = letterById.get(id.slice(2));
      if (!l) return null;
      const onCarrier = l.type === 'sign' || l.type === 'mark' || l.type === 'final';
      return h('li', { class: 'rv-item rv-letter', 'data-card': '', 'data-id': id },
        h('div', { class: 'stack-row' }, audioButtons(l, cx, { one: true, label: `Play ${l.rom || 'letter'}` }),
          h('div', { class: 'stack' }, teNode(onCarrier ? (l.say || l.glyph) : (l.glyph || l.say), { class: 'te-md' }),
            l.rom && cx.settings.rom !== 'off' ? h('span', { class: 'rom', text: l.rom }) : null,   // the letter's name
            h('p', { class: 'en', text: 'Letter' }))),
        h('p', { class: 'rv-missed' }, icon('cross', 'rv-missed-icon'), h('span', { text: says })));
    }
    const it = items.get(id);
    if (!it) return null;
    return h('li', { class: 'rv-item', 'data-card': '', 'data-id': id },
      h('div', { class: 'stack-row' }, audioButtons(it, cx, { one: true, label: `Play ${it.en}` }),
        h('div', { class: 'stack' }, teWords(it, cx, 'md'), h('p', { class: 'en', text: meaning(it) }))),
      h('p', { class: 'rv-missed' }, icon('cross', 'rv-missed-icon'), h('span', { text: says })));
  }
}

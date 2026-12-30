// ui/notes.js: the Unit notes screen (task E12; SPECS S7 "Grammar note", S10 "Grammar note
// screen", "Confidence labels elsewhere"; DESIGN 7).
// Route: #/notes/<unitId>, ?at=<item id or heading> opens the part about it, ?from=<lessonId> (S11 F4).
//
//   render(el, route) -> cleanup
// Draws the unit's compiled `note` block list:
//   {t:'h', spans} heading · {t:'p', spans} paragraph · {t:'ul', items:[spans]} bullet list ·
//   {t:'item', id} item card (te-stack with audio, English and the item's confidence label).
// Spans: {s} text · {b} bold · {i} emphasis (weight 500, never slanted) · {ref: itemId} a tappable
// chip; tapping it plays the item and opens (or closes) a small item card under its block.
// The unit's `note_confidence` label sits under the title. A unit with no note (none written, or
// left out by the build because it is not in use / marked wrong) shows the empty state.
// S35 (UX-21): one fold per heading, the first open; blocks before the first heading (or a note with
// none) are not folded. The sound spelling is always whole here (UX-02); one play button per item.
// Telugu goes in only through teNode (via ex/common.js teWords); none is typed here.

import * as content from '../content.js';
import * as store from '../store.js';
import { teNode } from './te.js';
import { emptyKolam } from './kolam.js';
import { h, ensureStyles, romMode, audioButtons, teWords, icon, hasTelugu } from '../ex/common.js';
import { checkLine } from './check-line.js';
import { wholeCx, fold, sheetReady } from './one-play.js';
import { backLink, notFound } from './back.js';
import { noteWords } from './note-words.js';
import { savedRuns } from '../session.js';
import { meaning } from './meaning.js';

function toLearn() {
  const a = backLink('#/', 'Learn');
  a.classList.add('notes-back');
  return a;
}

function noteStyles() {
  ensureStyles(); // ex.css: audio buttons, te sizes, te-words, confidence labels
  return Promise.all([sheetReady('notes.css'), sheetReady('fold.css')]);
}

function unitNumber(id) {
  const m = /^u0*(\d+)$/.exec(String(id));
  return m ? Number(m[1]) : null;
}

// S11 F4: "Back to the lesson" when a resume exists for a lesson of this unit (or a review holding
// one of its cards), or when the link came from a lesson's first step (`?from=<lessonId>`).
const NOTES_BACK_KEY = 'telugu.notes-back';   // read by ui/lesson.js: carry on without asking
function lessonBack(unit, route) {
  const inUnit = id => typeof id === 'string' && id.startsWith(unit.id + '.');
  const hrefOf = id => (/\.a\d+$/.test(id) ? '#/letters/' : '#/lesson/') + encodeURIComponent(id);
  let target = null;
  const own = new Set((unit.items || []).map(it => it.id));
  for (const r of savedRuns()) {   // S37: newest first; the first one of this unit
    if (target) break;
    if (!Array.isArray(r.results) || !r.results.length) continue;
    if (inUnit(r.lessonId)) target = { id: r.lessonId, href: hrefOf(r.lessonId), text: 'Back to the lesson' };
    else if (r.lessonId === 'review' && Array.isArray(r.ids) && r.ids.some(id => own.has(id))) {
      target = { id: 'review', href: '#/review', text: 'Back to the review' };
    }
  }
  const from = route && route.query && route.query.from;
  if (!target && inUnit(from)) target = { id: from, href: hrefOf(from), text: 'Back to the lesson' };
  if (!target) return null;
  const a = h('a', { class: 'btn btn-main notes-lesson-back', href: target.href, 'data-lesson': target.id },
    icon('back'), h('span', { text: target.text }));
  a.addEventListener('click', () => { try { sessionStorage.setItem(NOTES_BACK_KEY, target.id); } catch { /* storage blocked */ } });
  return a;
}

/** Text that should hold no Telugu (rule 9); any that slips through still goes through teNode. */
function textNode(text) {
  return hasTelugu(text) ? teNode(text, { class: 'te-sm' }) : document.createTextNode(text);
}

const plain = s => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Pure: which part of the note `at` names. An item: the part with its card, else the first that uses
    it. Otherwise a heading, whole or its start (case and punctuation aside). -1 = none. */
export function partAt(parts, at) {
  if (!at) return -1;
  const uses = (blk, id) => (blk.t === 'item' ? blk.id === id
    : [...(blk.spans || []), ...(blk.items || []).flat()].some(sp => sp && sp.ref === id));
  for (const cards of [true, false]) {
    const i = parts.findIndex(p => p.blocks.some(b => (b.t === 'item') === cards && uses(b, at)));
    if (i >= 0) return i;
  }
  const want = plain(at);
  if (!want) return -1;
  const exact = parts.findIndex(p => plain(p.title) === want);
  return exact >= 0 ? exact : parts.findIndex(p => p.title && plain(p.title).startsWith(want));
}

/** Pure: the note's blocks by heading: [{title, spans, blocks}]; the first may have no heading. */
export function noteParts(blocks) {
  const out = [];
  for (const b of blocks) {
    if (!b || typeof b !== 'object') continue;
    if (b.t === 'h') out.push({ title: (b.spans || []).map(x => (x && (x.s ?? x.b ?? x.i)) || '').join(''), spans: b.spans, blocks: [] });
    else { if (!out.length) out.push({ title: '', spans: null, blocks: [] }); out[out.length - 1].blocks.push(b); }
  }
  return out;
}

const WALL = 320;   // characters: Unit 1 opens with more than 700, Unit 2 with some 240
const spanText = list => (list || []).map(x => String((x && (x.s ?? x.b ?? x.i)) || '')).join('');

/** Pure: a paragraph's spans cut after its first n sentences: [first, rest]; rest is empty when it has no more. */
export function sentences(spans, n) {
  const first = [], rest = [];
  let left = n;
  for (const sp of spans || []) {
    if (!left) { rest.push(sp); continue; }
    const s = sp && typeof sp === 'object' && typeof sp.s === 'string' ? sp.s : null;
    let cut = -1;
    if (s) for (const m of s.matchAll(/[.!?][”’)]*(?=\s|$)/g)) if (!--left) { cut = m.index + m[0].length; break; }
    if (cut < 0) { first.push(sp); continue; }
    first.push({ ...sp, s: s.slice(0, cut) });
    if (s.slice(cut).trim()) rest.push({ ...sp, s: s.slice(cut).trimStart() });
  }
  return [first, rest];
}

/**
 * Pure, S44 D5: a part that opens with a wall of text opens with an example instead: {card, first, more}, or null.
 * The example is the last of the cards right after the paragraph, so its words about "the first word below" stay true.
 */
export function opening(blocks) {
  const [p, ...after] = blocks;
  if (!p || p.t !== 'p' || spanText(p.spans).length <= WALL) return null;
  const n = after.findIndex(b => b.t !== 'item'), cards = n < 0 ? after.length : n;
  if (!cards) return null;
  const [first, rest] = sentences(p.spans, 2);
  if (!rest.length) return null;
  return { card: after[cards - 1], first: { ...p, spans: first }, more: [{ ...p, spans: rest }, ...after.filter((b, i) => i !== cards - 1)] };
}

export async function render(el, route) {
  await noteStyles();
  const unitId = route.params.unitId;
  let unit = null;
  try {
    unit = await content.loadUnit(unitId);
  } catch (e) {
    // S37: a unit the course has did not arrive: main.js shows the shared view with "Try again"
    const ix = await content.loadIndex().catch(() => null);
    if (e && e.load && (!ix || (ix.units || []).some(u => u.id === unitId))) throw e;
    unit = null;
  }
  if (!unit) {
    el.append(notFound({ title: "We can’t find those notes" }));
    return;
  }

  const cx = wholeCx();
  const byId = new Map((unit.items || []).map(it => [it.id, it]));
  const n = unitNumber(unit.id);
  const blocks = Array.isArray(unit.note) ? unit.note : [];

  const head = h('header', { class: 'notes-head' },
    toLearn(),
    h('h1', { class: 'screen-title notes-title', text: unit.title || 'Unit notes' }),   // S39 S8: the title at the height every screen has it
    h('p', { class: 'notes-unit', text: n ? `Unit ${n} · Unit notes` : 'Unit notes' }));
  const back = lessonBack(unit, route);
  if (back) head.querySelector('.notes-back').after(back);

  if (!blocks.length) {
    el.append(h('section', { class: 'ex notes' }, head,
      h('div', { class: 'state-empty notes-empty' }, emptyKolam(),
        h('p', { text: 'This unit has no notes yet. Its lessons teach whole phrases you can use straight away.' }),
        h('a', { class: 'btn btn-secondary', href: '#/', text: 'Go to Learn' }))));
    return;
  }

  const conf = checkLine(unit.note_confidence);
  if (conf) head.append(h('div', { class: 'notes-conf' }, conf));

  // S40: the review badge stands once, under the title. A card has its own only when it is less sure than the page says
  // (or the page says nothing), so nothing looks more checked than it is.
  const RANK = ['low', 'checked', 'attested', 'native'];
  const ownBadge = it => (conf && RANK.indexOf(it.confidence) >= RANK.indexOf(unit.note_confidence) ? null : checkLine(it.confidence, it.source));

  // ---- item card (an `item` block, and the card a chip opens) ----
  const itemCard = (it, cls) => h('div', { class: `notes-item ${cls}`, 'data-card': '', 'data-item': it.id },
    h('div', { class: 'stack-row' },
      audioButtons(it, cx, { one: true, label: `Play ${it.en}` }),
      h('div', { class: 'stack notes-stack' },
        teWords(it, cx, 'lg'),
        h('p', { class: 'en', text: meaning(it) }),
        ownBadge(it))));

  const missing = () => h('span', { class: 'notes-missing', text: '(a word not in the app yet)' });

  let open = null; // {chip, card}
  const closeOpen = () => {
    if (!open) return;
    open.card.remove();
    open.chip.setAttribute('aria-expanded', 'false');
    open = null;
  };

  let refCount = 0;
  const chip = (it, place) => {
    const id = `note-ref-${++refCount}`;
    const mode = romMode(it, cx);
    const b = h('button', { type: 'button', class: 'notes-chip', 'data-ref': it.id,
      'aria-expanded': 'false', 'aria-controls': id, 'aria-label': `${it.en}: play and show` },
    teNode(it.te, { class: 'te-sm' }),
    mode === 'show' ? h('span', { class: 'rom notes-chip-rom', text: it.rom }) : null);
    b.addEventListener('click', () => {
      const same = open && open.chip === b;
      closeOpen();
      if (same) return;
      const card = itemCard(it, 'notes-ref-card');
      card.id = id;
      place(card);
      b.setAttribute('aria-expanded', 'true');
      open = { chip: b, card };
      const pair = card.querySelector('.audio-pair');
      if (pair && typeof pair.playNow === 'function') pair.playNow();
    });
    return b;
  };

  const spans = (list, place) => {
    const out = [];
    for (const sp of list || []) {
      if (!sp || typeof sp !== 'object') continue;
      if ('ref' in sp) {
        const it = byId.get(sp.ref);
        out.push(it ? chip(it, place) : missing());
      } else if ('b' in sp) {
        out.push(h('strong', { class: 'notes-b' }, textNode(String(sp.b))));
      } else if ('i' in sp) {
        out.push(h('em', { class: 'notes-i' }, textNode(String(sp.i))));
      } else if ('s' in sp) {
        out.push(textNode(String(sp.s)));
      }
    }
    return out;
  };

  // S39 S5: the words a paragraph or a list row names in Latin letters stand under it in script, each with its clip
  // (unit.note_forms, made by the build), once in a part and not when the part has the word as a card or a chip.
  let shown = new Set();
  const heard = list => {
    const words = {};
    for (const sp of list || []) {
      const key = sp && typeof sp === 'object' && 'i' in sp ? String(sp.i).replace(/^[ .,!]+|[ .,!]+$/g, '') : null;
      const f = key && (unit.note_forms || {})[key];
      if (!f || shown.has(f.te.replace('?', ''))) continue;
      shown.add(f.te.replace('?', ''));
      words[key] = f;
    }
    return noteWords(words, cx);
  };

  const drawBlock = blk => {
    let node = null;
    if (blk.t === 'p') {
      node = h('p', { class: 'notes-p' });
      const said = heard(blk.spans);
      const p = node;
      if (said) node = h('div', { class: 'notes-with' }, p, said);
      p.append(...spans(blk.spans, card => p.after(card)));
    } else if (blk.t === 'ul') {
      node = h('ul', { class: 'notes-ul' });
      for (const li of blk.items || []) {
        const liEl = h('li', {});
        const said = heard(li);
        liEl.append(...spans(li, card => liEl.append(card)));
        if (said) liEl.append(said);
        node.append(liEl);
      }
    } else if (blk.t === 'item') {
      const it = byId.get(blk.id);
      node = it ? itemCard(it, 'notes-item-block') : h('p', { class: 'notes-p' }, missing());
    }
    if (node) node.dataset.block = blk.t;
    return node;
  };

  /** A heading is a button now, so a word in it is shown, not tapped. */
  // a heading keeps its bold and emphasis; a word chip (a button) can't sit in the fold's button: words only
  const headNodes = list => ((list || []).some(sp => sp && typeof sp === 'object' && 'ref' in sp) ? headText(list) : spans(list));
  const headText = list => (list || []).filter(sp => sp && typeof sp === 'object').map(sp => {
    const it = 'ref' in sp ? byId.get(sp.ref) : null;
    return it ? teNode(it.te, { class: 'te-sm' }) : textNode(String(sp.s ?? sp.b ?? sp.i ?? ''));
  });

  const body = h('div', { class: 'notes-body' });
  const parts = noteParts(blocks);
  const at = partAt(parts, route.query && route.query.at);
  const openAt = at >= 0 ? at : parts.findIndex(p => p.spans);
  let target = null;
  const asked = plain(route.query && route.query.at);
  // the example, two sentences, and the rest under "More"; it is open when the link names something inside it
  const openPart = (o, title, isAsked) => {
    const card = drawBlock(o.card), first = drawBlock(o.first);
    const inside = isAsked && !plain(title).startsWith(asked) && partAt([{ title: '', blocks: o.more }], route.query.at) === 0;
    const more = fold({ title: 'More', level: 'h3', cls: 'notes-more', open: inside }, h('div', { class: 'notes-in' }, o.more.map(drawBlock).filter(Boolean)));
    return [h('div', { class: 'notes-open' }, card, first), more];
  };
  parts.forEach((p, i) => {
    shown = new Set(p.blocks.flatMap(b => (b.t === 'item' ? [b.id] : [...(b.spans || []), ...(b.items || []).flat()].map(sp => sp && sp.ref)))
      .map(id => byId.get(id)).filter(Boolean).map(it => it.te.replace('?', '')));
    const o = i === 0 ? opening(p.blocks) : null;
    const nodes = o ? openPart(o, p.title, i === at) : p.blocks.map(drawBlock).filter(Boolean);
    if (!p.spans) { body.append(h('div', { class: 'notes-part' }, nodes)); return; }
    const f = fold({ title: headNodes(p.spans), cls: 'notes-part', open: i === openAt }, h('div', { class: 'notes-in' }, nodes));
    f.querySelector('.fold-h').dataset.block = 'h';
    if (i === at) target = f;
    body.append(f);
  });

  el.append(h('article', { class: 'ex notes', 'data-unit': unit.id }, head, body));
  // opened from a lesson: the part asked for is in view, and a screen reader starts at its heading
  if (target) {
    setTimeout(() => {
      if (!target.isConnected) return;
      target.scrollIntoView({ block: 'start', behavior: 'instant' });
      target.button.focus({ preventScroll: true });
    }, 0);
  }
  return () => closeOpen();
}

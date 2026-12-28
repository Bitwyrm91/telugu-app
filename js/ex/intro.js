// ex/intro.js: the intro card (S4 `intro`, DESIGN 7 "Intro card"). Not graded; audio plays on show.
// The card lists the item's forms, its literary form ("Written / formal: …") and its hyd form
// ("In Hyderabad you’ll also hear: …") with their notes when it has them.

import { teNode } from '../ui/te.js';
import { noteWords } from '../ui/note-words.js';
import * as store from '../store.js';
import { h, ensureStyles, makeCtx, teWords, audioButtons, cardMain, autoplay, confidenceMark, politenessChip, revealRom, shortcutOk, romMode } from './common.js';

function noteText(note) {
  if (!note) return '';
  if (typeof note === 'string') return note;
  if (Array.isArray(note)) {
    return note.map(b => (b.spans || []).map(s => s.s ?? s.b ?? s.i ?? '').join('')).join(' ');
  }
  return String(note.text ?? '');
}

// S42 T7: the first sentence of a note and the rest, cut only where a sentence ends.
export function splitNote(text) {
  const t = String(text || '').trim();
  const m = /[.!?][”’")]*\s+(?=[“‘"'(]?[\p{Lu}\p{Lo}ĀĪŪ])/u.exec(t);
  const at = m ? m.index + m[0].length : t.length;
  return [t.slice(0, at).trim(), t.slice(at).trim()];
}

// the words a sentence names: [named in it, the others]
function splitForms(forms, first) {
  const all = Object.entries(forms || {});
  const has = ([rom, f]) => first.includes(rom) || !!(f && f.te && first.includes(f.te));
  return [Object.fromEntries(all.filter(has)), Object.fromEntries(all.filter(x => !has(x)))];
}

function variant(label, v, cls, it, cx) {
  if (!v || !v.te) return null;
  // S39 S2: each form plays its own clip (the written one's is compiled with it)
  const clip = cls === 'hyd' ? it && it.audio_hyd : v.audio;
  const said = it && clip && (clip.f || clip.m) ? { ...it, te: v.te, audio: clip } : null;
  // S26 rule 6: the form's romanization follows the main word's (shown, on tap, or none)
  const mode = it ? romMode(it, cx) : 'show';
  const r = v.rom && mode !== 'none' ? h('span', { class: 'rom', text: v.rom }) : null;
  const box = h('div', { class: `intro-variant intro-${cls}`, 'data-variant': cls },
    h('p', { class: 'en intro-variant-label', text: label }),
    h('div', { class: 'stack-row' },
      said ? audioButtons(said, cx, { one: true, label: cls === 'hyd' ? 'Play the Hyderabad form' : 'Play the written form' }) : null,
      h('div', { class: 'stack' }, teNode(v.te, { class: 'te-md' }), r)),
    v.note ? h('p', { class: 'intro-variant-note', text: noteText(v.note) }) : null);   // S39 S8: every paragraph of the card is centred
  if (r && mode === 'tap') { r.hidden = true; box.addEventListener('click', () => { r.hidden = false; }); }
  return box;
}

export function render(exercise, el, onAnswer, ctx = {}) {
  ensureStyles();
  const cx = makeCtx(ctx);
  const it = exercise.item || cx.item(exercise.itemIds && exercise.itemIds[0]);
  const root = h('section', { class: 'ex ex-intro', 'data-type': 'intro' });
  if (!it) { el.replaceChildren(root); return { showResult() {}, destroy() {} }; }

  const size = String(it.te).trim().includes(' ') ? 'lg' : 'xl';
  const hints = (it.tokens || []).filter(t => t.hint);
  const hintRow = hints.length && (it.tokens || []).length > 1
    ? h('div', { class: 'intro-hints' }, (it.tokens || []).map(t =>
        h('span', { class: 'intro-hint' }, teNode(t.te, { class: 'te-sm' }), h('span', { class: 'en', text: t.hint || '' }))))
    : null;

  // S26 rule 6 (S10): a related form shows its romanization the way the main word does.
  const forms = (it.forms || []).length
    ? h('ul', { class: 'intro-forms' }, it.forms.map(f =>
        h('li', { class: 'intro-form' },
          audioButtons({ ...f, id: f.id || it.id }, cx, { one: true }),
          h('div', { class: 'stack' }, teWords(f, cx, 'md'), h('p', { class: 'en', text: f.en })))))
    : null;

  // S42 T7: one sentence of the note, the rest behind "More". In the very first lesson (no card yet) the other forms wait there too.
  const [note, rest] = splitNote(noteText(it.note));
  const calm = /#0$/.test(String(exercise.id)) && !Object.keys(store.get('cards') || {}).length;
  const [named, others] = rest || calm ? splitForms(it.note_forms, note) : [it.note_forms, null];
  const extras = [forms, variant('Written / formal:', it.literary, 'literary', it, cx),
    variant("In Hyderabad you’ll also hear:", it.hyd, 'hyd', it, cx)];
  const hiddenKids = [rest ? h('p', { class: 'intro-note', text: rest }) : null, noteWords(others, cx), ...(calm ? [politenessChip(it.register, { cx }), hintRow, ...extras] : [])].filter(Boolean);
  let more = null, box = null;
  if (hiddenKids.length) {
    box = h('div', { class: 'intro-rest', tabindex: '-1', hidden: true }, ...hiddenKids);
    more = h('button', { type: 'button', class: 'btn btn-quiet intro-more', 'aria-label': 'More about this word', text: 'More' });
    more.addEventListener('click', () => { box.hidden = false; more.remove(); card.removeAttribute('data-calm'); box.focus({ preventScroll: true }); });
  }
  const card = h('div', { class: 'intro-card', 'data-card': '', 'data-calm': calm && more ? '' : null },
    calm ? null : politenessChip(it.register, { cx }),   // S26 rule 6; the very first card is calm (S42 T7)
    cardMain(it, cx, size, 'intro-main').node,
    calm ? null : hintRow,
    note ? h('p', { class: 'intro-note', text: note }) : null,
    noteWords(named, cx),   // S40: the words the note names, in script, to hear
    more, box,
    ...(calm ? [] : extras));

  const next = h('button', { type: 'button', class: 'btn btn-main ex-check ex-continue', text: 'Continue' });
  next.addEventListener('click', () => {
    next.disabled = true;
    onAnswer({ seen: true });
    if (typeof cx.onContinue === 'function') cx.onContinue({ correct: true });
  });
  const bar = h('div', { class: 'ex-actions' }, next);
  // S38 V9: the mark stands in the title row; the card keeps one axis
  root.append(h('div', { class: 'ex-head' }, h('p', { class: 'ex-title-small', tabindex: '-1', text: exercise.tricky ? 'A tricky one. Look again' : String(it.te).trim().includes(' ') ? 'New phrase' : 'New word' }),
    confidenceMark(it.confidence, it.source)), card, bar);   // S26 rule 12; S32 rule 22 (a word that keeps slipping)
  el.replaceChildren(root);
  autoplay(it, cx);
  const onKey = e => { if (e.key === 'Enter' && !next.disabled && shortcutOk(e, root)) { e.preventDefault(); next.click(); } };
  document.addEventListener('keydown', onKey);

  return {
    root,
    showResult() { revealRom(root); },
    destroy() { document.removeEventListener('keydown', onKey); },
  };
}

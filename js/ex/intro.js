// ex/intro.js: the intro card (S4 `intro`, DESIGN 7 "Intro card"). Not graded; audio plays on show.
// The card lists the item's forms, its literary form ("Written / formal: …") and its hyd form
// ("In Hyderabad you’ll also hear: …") with their notes when it has them.

import { teNode } from '../ui/te.js';
import { noteWords } from '../ui/note-words.js';
import { h, ensureStyles, makeCtx, teWords, audioButtons, cardMain, autoplay, confidenceMark, politenessChip, revealRom, shortcutOk, romMode } from './common.js';

function noteText(note) {
  if (!note) return '';
  if (typeof note === 'string') return note;
  if (Array.isArray(note)) {
    return note.map(b => (b.spans || []).map(s => s.s ?? s.b ?? s.i ?? '').join('')).join(' ');
  }
  return String(note.text ?? '');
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

  const note = noteText(it.note);
  const card = h('div', { class: 'intro-card', 'data-card': '' },
    politenessChip(it.register, { cx }),   // S26 rule 6
    cardMain(it, cx, size, 'intro-main').node,
    hintRow,
    note ? h('p', { class: 'intro-note', text: note }) : null,
    noteWords(it.note_forms, cx),   // S40: the words the note names, in script, to hear
    forms,
    variant('Written / formal:', it.literary, 'literary', it, cx),
    variant("In Hyderabad you’ll also hear:", it.hyd, 'hyd', it, cx));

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

// ui/note-words.js: the words a note names in Latin letters, in their own script (S39 S5, S40). One look on every
// page that has a note: the unit notes, and the note of a card (item.note_forms, pattern.note_forms from the build).
//
//   noteWords({printed: {te, audio?, id?}}, cx) -> <ul> | null
//
// A word with a clip is a button that plays it; one without says so (S42: the struck-out icon and "no audio yet").
// Styles: app.css (.notes-said, .notes-word).
import { h, icon, audioButtons } from '../ex/common.js';
import { teNode } from './te.js';

const hasClip = f => !!(f.audio && (f.audio.f || f.audio.m));

function word(f, rom, cx) {
  const text = h('span', { class: 'notes-word-text' }, teNode(f.te, { class: 'te-sm' }), h('span', { class: 'rom', text: rom }));
  if (!hasClip(f)) {
    text.append(h('span', { class: 'notes-word-none', text: 'no audio yet' }));
    return h('span', { class: 'notes-word is-still' }, icon('noaudio'), text);
  }
  const pair = audioButtons({ id: f.id, te: f.te, rom, audio: f.audio }, cx, { one: true });
  const b = h('button', { type: 'button', class: 'notes-word', 'aria-label': `${rom}: play` }, icon('play'), text);
  b.addEventListener('click', () => pair.playNow());
  return h('span', { class: 'notes-word-box' }, b, pair.msg);
}

export function noteWords(forms, cx) {
  const all = Object.entries(forms || {}).filter(([, f]) => f && f.te);
  return all.length ? h('ul', { class: 'notes-said', role: 'list', 'aria-label': all.some(([, f]) => hasClip(f)) ? 'Hear these words' : 'These words in Telugu' },
    all.map(([rom, f]) => h('li', {}, word(f, rom, cx)))) : null;
}

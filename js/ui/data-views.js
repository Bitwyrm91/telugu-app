// ui/data-views.js: small ready-made pieces about saved progress (S37 "data"), used by several screens.
//
//   unsavedView({onSaved, onLeave})  ENG-04: shown instead of praise, XP and goal when s.saved is false
//   copiesSection()                  ENG-02: "Go back to an earlier copy" for Settings (fills itself)
//   welcomeOffer() -> Promise        ENG-02: "Go back to <date>" for an empty phone that has copies; null = no copy
//   importAsk(slot, obj, onYes, {opener, settings})   ENG-12: says what the file adds, and asks; onYes(preview) does it
//   reportDone()                     ENG-08: what the report dialog says after report.add()
//   unsentLine()                     ENG-08: the quiet line for Practice; null when nothing waits
//   healthSection()                  item 9: "Copy details" for Settings
//   dayName(date), dataStyles()

import * as store from '../store.js';
import * as copies from '../copies.js';
import * as report from '../report.js';
import { localDate } from '../streak.js';
import { errors } from '../errlog.js';
import { offlineState, lastChecked } from '../pwa.js';
import { h, addStyles } from '../ex/common.js';
import { saveProgress, saidAfter } from './save-file.js';

export const dataStyles = () => addStyles(new URL('../../css/data.css', import.meta.url));

const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const button = (cls, text, onclick) => h('button', { type: 'button', class: `btn ${cls}`, text, onclick });
const status = () => h('p', { class: 'data-say', role: 'status' });
const focus = n => { if (n) { if (!n.matches('a, button')) n.tabIndex = -1; n.focus({ preventScroll: true }); } };

/** "today", "yesterday" or "12 December". */
export function dayName(at, now = new Date()) {
  const d = new Date(at), day = localDate(d);
  if (day === localDate(now)) return 'today';
  if (day === localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return 'yesterday';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
}
const clock = at => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const cap = s => s[0].toUpperCase() + s.slice(1);

/** A question in place, right under the button that was pressed; "no" gives the focus back to it. */
function ask(slot, opener, text, yes, onYes) {
  const box = h('div', { class: 'data-confirm', role: 'group', 'aria-label': text }, h('p', { text }),
    h('div', { class: 'data-row' },
      button('btn-secondary data-yes', yes, () => { box.remove(); onYes(); }),
      button('btn-quiet data-no', 'No, keep it', () => { box.remove(); focus(opener); })));
  slot.replaceChildren(box);
  focus(box.querySelector('.data-yes'));
  box.scrollIntoView({ block: 'nearest' });
}

// ---- a run that could not be saved ----------------------------------------------------------

const hasBad = () => { try { return Object.keys(localStorage).some(k => k.startsWith('telugu.bad.')); } catch { return false; } };

async function freeSpace() {
  try { await caches.delete('telugu-audio'); } catch { /* no saved audio */ }
  try { for (const k of Object.keys(localStorage)) if (k.startsWith('telugu.bad.')) localStorage.removeItem(k); } catch { /* blocked */ }
  return store.flush();
}

export function unsavedView({ onSaved = null, onLeave = null } = {}) {
  dataStyles();
  const say = status(), slot = h('div');
  const title = h('h1', { class: 'screen-title', id: 'unsaved-h', tabindex: '-1', text: 'This lesson could not be saved' });
  const free = button('btn-main unsaved-free', 'Free some space', () => ask(slot, free, `This removes the saved audio. You can save it again later.${hasBad() ? ' Old damaged data goes too.' : ''}`, 'Remove audio', async () => {
    const ok = await freeSpace();
    say.textContent = ok ? 'Saved now.' : 'There is still no room. Save a file, then delete something on this device.';
    if (!ok) { focus(free); return; }
    free.remove(); why.remove();
    title.textContent = 'Your lesson is saved';
    focus(title);
    if (onSaved) onSaved();
  }));
  const file = button('btn-secondary unsaved-file', 'Save a file', async () => { say.textContent = saidAfter[await saveProgress()]; });
  const why = h('p', { class: 'data-soft', text: 'This device has no room for it. Do not close the app yet.' });
  return h('section', { class: 'data-view unsaved', 'aria-labelledby': 'unsaved-h', 'data-unsaved': '' }, title, why,
    h('div', { class: 'data-row' }, free, file), slot, say,
    onLeave ? h('div', { class: 'data-row' }, button('btn-quiet unsaved-leave', 'Go to Learn', onLeave)) : null);
}

// ---- earlier copies ---------------------------------------------------------------------------

async function goBack(copy, say) {
  // what is here now is kept first; without that, going back could not be undone
  if (await store.keepCopy('before') === false) { say.textContent = 'This could not be done: there is no room to keep today’s progress first.'; return false; }
  if (!store.restore(copy.data)) { say.textContent = 'This could not be done: there is no room on this device.'; return false; }
  location.hash = '#/';
  location.reload();
  return true;
}

const holds = c => `${plural(c.lessons || 0, 'lesson')}, ${plural(c.words || 0, 'word')}`;

export function copiesSection() {
  dataStyles();
  const list = h('ul', { class: 'copies', role: 'list' }), say = status();
  const intro = h('p', { class: 'data-soft', text: 'The app keeps a copy of your last three days of learning.' });
  const box = h('section', { class: 'set-card data-view', 'aria-labelledby': 'copies-h', 'data-copies': '' },
    h('h2', { class: 'set-h2', id: 'copies-h', text: 'Go back to an earlier copy' }), intro, list, say);
  copies.list().catch(() => []).then(all => {
    if (!all.length) { intro.textContent = 'No copies yet. The first comes after your next lesson.'; return; }
    for (const c of all) {
      const when = `${cap(dayName(c.at))}, ${clock(c.at)}`, slot = h('div', { style: 'display:contents' });
      const go = h('button', { type: 'button', class: 'data-link', 'aria-label': `Go back to ${when}`, text: 'Go back' });
      go.addEventListener('click', () => ask(slot, go, `Go back to ${when}? It has ${holds(c)}. What you have now is kept as a copy.`, 'Go back',
        async () => { if (!await goBack(c, say)) focus(go); }));
      list.append(h('li', { class: 'copy', 'data-copy': c.id }, h('span', { class: 'copy-text' },
        h('span', { class: 'copy-day', text: when }), ' ',
        h('span', { class: 'data-soft', text: holds(c) + (c.tag === 'before' ? ' (before you went back)' : '') })), go, slot));
    }
  });
  return box;
}

export async function welcomeOffer() {
  const p = store.get('progress');
  if (Object.values(p.lessons || {}).some(l => l && l.done) || Object.keys(store.get('cards')).length) return null;
  const c = (await copies.list().catch(() => [])).find(x => x.lessons || x.words);
  if (!c) return null;
  await dataStyles();
  const say = status();
  const go = button('btn-secondary welcome-back', `Go back to ${dayName(c.at)}`, async () => { if (!await goBack(c, say)) focus(go); });
  return h('section', { class: 'data-view', 'aria-label': 'Your earlier progress', 'data-welcome-copy': '' },
    h('p', { text: `This device still has a copy of your progress: ${holds(c)}.` }), h('div', { class: 'data-row' }, go), say);
}

// ---- a progress file ----------------------------------------------------------------------------

export function importAsk(slot, obj, onYes, { opener = null, settings = false } = {}) {
  dataStyles();
  let p;
  try { p = store.importPreview(obj, { settings }); } catch (e) {
    const text = e && e.code === 'newer' ? 'Update the app first. This file is from a newer version.'
      : "That file couldn't be read. Choose a progress file saved from this app.";
    slot.replaceChildren(h('p', { class: 'data-say', role: 'status', text }));
    return null;
  }
  if (!p.changes) { slot.replaceChildren(h('p', { class: 'data-say', role: 'status', text: p.text })); return p; }
  const box = h('div', { class: 'data-confirm', role: 'group', 'aria-label': 'Add this progress' }, h('p', { class: 'import-text', role: 'status', text: p.text }),
    h('div', { class: 'data-row' }, button('btn-main import-yes', 'Add', () => { box.remove(); onYes(p); }),
      button('btn-quiet import-no', 'Cancel', () => { box.remove(); focus(opener); })));
  slot.replaceChildren(box);
  focus(box.querySelector('.import-yes'));
  return p;
}

// ---- reports ------------------------------------------------------------------------------------

const SENT = { shared: 'Thank you.', copied: 'Copied. Paste it into a message.', failed: 'It could not be sent. It is still saved here.', cancelled: '' };

function sendButton(cls, text, say) {
  const b = h('button', { type: 'button', class: cls, text });
  b.addEventListener('click', async () => {
    const out = await report.sendText();
    say.textContent = SENT[out] || say.textContent;
    if (out === 'shared' || out === 'copied') { say.tabIndex = -1; focus(say); b.remove(); }
  });
  return b;
}

export function reportDone() {
  dataStyles();
  if (report.canPost()) return h('p', { class: 'data-say', role: 'status', text: 'Saved. Thank you.' });
  const say = h('p', { class: 'data-say', role: 'status', text: 'Saved on this device' });
  return h('div', { class: 'data-view report-saved' }, say, h('div', { class: 'data-row' }, sendButton('btn btn-secondary report-send', 'Send it', say)));
}

export function unsentLine() {
  const n = report.unsent().length;
  if (!n) return null;
  dataStyles();
  const say = h('span', { role: 'status', text: `${plural(n, 'report')} not sent yet.` });
  return h('p', { class: 'unsent', 'data-unsent': String(n) }, say, ' ', sendButton('data-link', 'Send', say));
}

// ---- details for finding a problem ----------------------------------------------------------------

export async function details() {
  const lines = [];
  const add = async (name, fn) => { let v; try { v = await fn(); } catch { v = 'not known'; } lines.push(`${name}: ${v}`); };
  await add('Version', async () => { const s = await offlineState(); return s.version || 'not saved offline'; });
  await add('Last update check', () => { const d = lastChecked(); return d ? d.toISOString().slice(0, 16).replace('T', ' ') : 'never'; });
  await add('Storage used', async () => {
    const e = await navigator.storage.estimate(), mb = n => (n / 1048576).toFixed(1);
    return `${mb(e.usage)} MB of ${mb(e.quota)} MB`;
  });
  await add('Data kept by the browser', () => { const p = (store.get('meta') || {}).persisted; return p === true ? 'yes' : p === false ? 'not promised' : 'not known'; });
  await add('Saved audio', async () => plural(await caches.has('telugu-audio') ? (await (await caches.open('telugu-audio')).keys()).length : 0, 'file'));
  await add('Copies', async () => (await copies.list()).length);
  const list = errors();
  lines.push(list.length ? `Errors (${list.length}):` : 'Errors: none');
  for (const e of list) lines.push(`${String(e.at).slice(0, 16).replace('T', ' ')} ${e.screen} ${e.version || '-'} ${e.message}`);
  return lines.join('\n');
}

export function healthSection() {
  dataStyles();
  const say = status(), slot = h('div');
  const copy = button('btn-secondary health-copy', 'Copy details', async () => {
    const text = await details();
    try { await navigator.clipboard.writeText(text); say.textContent = 'Copied. Paste it into a message.'; } catch {
      const area = h('textarea', { class: 'health-text', readonly: true, rows: '8', 'aria-label': 'Details', style: 'width:100%' });
      area.value = text;
      slot.replaceChildren(area);
      say.textContent = 'Select the text and copy it.';
      area.focus(); area.select();
    }
  });
  return h('section', { class: 'set-card data-view', 'aria-labelledby': 'health-h', 'data-health': '' },
    h('h2', { class: 'set-h2', id: 'health-h', text: 'If something goes wrong' }),
    h('p', { class: 'data-soft', text: 'Copy the version and the last errors, and send them to the person who helps you. Nothing you typed is in it.' }),
    h('div', { class: 'data-row' }, copy), slot, say);
}

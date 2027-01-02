// ui/settings.js: the Settings screen, #/settings (task E14; SPECS S10 "Settings", S3).
//
//   render(el) -> cleanup
// Every control writes `settings` through store.set at once (no Save button); lessons read
// the stored settings when they start. Export downloads store.exportAll() as one JSON file
// (shared: meta.exported, downloaded: meta.downloaded); import reads a file, says what it adds, asks,
// and merges it with store.importAll (settings from the file only when "Also use the settings in this file" is ticked).
// Phase 4 (S12): the theme (F5), the reports list and export (F6), the offline copy block (F7).
// S35 (UX-15): short groups, a line of help only where the name is not enough, every download in one
// row, a daily reminder as a calendar file (the app itself cannot ring), and the rest (version, labels,
// Classic mode, checking tools) closed under "About and more". Reports show outside it once there are any.
// Telugu appears only in the reports list, through teNode.

import * as store from '../store.js';
import { h, icon, confidenceLabel } from '../ex/common.js';
import * as diag from '../write/diag.js';
import { shownLetter } from '../aksharas.js';
import * as content from '../content.js';
import * as pwa from '../pwa.js';
import { teNode } from './te.js';
import { updateLine } from './home-notices.js';
import { saveProgress, saidAfter, saveReports, downloadText } from './save-file.js';
import { importAsk, copiesSection, healthSection, unsentLine } from './data-views.js';
import { canPost } from '../report.js';
import { downloadRow } from './download.js';
import { reminderIcs, validTime } from '../ics.js';

// The stylesheet is loaded once; the screen waits for it so it never shows unstyled.
let styled = null;
function styles() {
  if (styled) return styled;
  const href = new URL('../../css/settings.css', import.meta.url).href;
  if ([...document.querySelectorAll('link[rel="stylesheet"]')].some(l => l.href === href)) return (styled = Promise.resolve());
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  styled = new Promise(res => { link.onload = res; link.onerror = res; });
  document.head.append(link);
  return styled;
}

// key -> [label, help, options [value, label]]
const CHOICES = {
  rom: ['Sound spelling', 'Auto hides it once you know the letters.', [
    ['on', 'On'], ['auto', 'Auto'], ['off', 'Off'],
  ]],
  voice: ['Voice', null, [
    ['f', 'Female'], ['m', 'Male'], ['alt', 'Both'],
  ]],
  typing: ['Build answers with', null, [
    ['tiles', 'Word tiles'], ['keyboard', 'Keyboard'],
  ]],
  goal: ['Daily goal', 'A lesson, a conversation or 8 review cards count as 1.', [   // S11 F3
    [1, '1'], [2, '2'], [3, '3'],
  ]],
  theme: ['Theme', null, [   // F5 (S12): index.html applies it before the first paint
    ['system', 'Auto'], ['light', 'Light'], ['dark', 'Dark'],
  ]],
};

// key -> [label, help]
const SWITCHES = {
  reads: ['I can already read Telugu', null],
  slow: ['Play slowly', null],
  strict: ['Strict spelling', 'Nearly right counts as wrong.'],
  speak: ['Speaking exercises', null],
  leftHanded: ['Left-handed', null],
  writeSounds: ['Answer sounds', null],   // the writing pad's sounds; S46: also the chime of a right answer in lessons
  writeInReviews: ['Writing in reviews', 'When you go through a finished lesson again, write up to two of its letters from memory at the end. Not scored.'],
  classic: ['Classic Sky Shield', 'The game starts in its older, plainer mode.'],
};

const GROUPS = [
  ['Reading', ['reads', 'rom']],
  ['Listening', ['voice', 'slow', 'writeSounds']],
  ['Answering', ['typing', 'strict', 'speak']],
  ['Writing', ['leftHanded']],
  ['Every day', ['goal'], reminderRow],
  ['Display', ['theme']],
];

const KEYS = ['meta', 'settings', 'progress', 'cards', 'streak', 'reports'];
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

// S27 F: every change shows "Saved" next to its control for about 2 s; one live line announces it
let liveLine = null;
function savedMark() {
  return h('span', { class: 'set-saved', 'aria-hidden': 'true' }, icon('tick'), h('span', { text: 'Saved' }));
}
function flashSaved(mark) {
  if (mark) {
    clearTimeout(mark._t);
    mark.classList.add('set-saved-on');
    mark._t = setTimeout(() => mark.classList.remove('set-saved-on'), 2000);
  }
  if (liveLine) {
    const line = liveLine;
    line.textContent = '';
    clearTimeout(line._t);
    line._t = setTimeout(() => { line.textContent = 'Saved'; }, 50);
  }
}

function save(key, value, mark) {
  const s = store.get('settings');
  s[key] = value;
  store.set('settings', s);
  if (key === 'theme') pwa.applyTheme(value);
  flashSaved(mark);
}

function fmtDate(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

let uid = 0;

function choiceGroup(key, value) {
  const [label, help, opts] = CHOICES[key];
  const name = `set-${key}-${++uid}`;
  const helpId = help ? `${name}-help` : null;
  const mark = savedMark();
  const fs = h('fieldset', { class: 'set-row set-choice', 'data-setting': key, 'aria-describedby': helpId },
    h('legend', { class: 'set-label' }, h('span', { text: label }), mark),
    help ? h('p', { class: 'set-help', id: helpId, text: help }) : null);
  const list = h('div', { class: 'set-options' });
  for (const [v, text] of opts) {
    const input = h('input', { type: 'radio', name, value: String(v), class: 'set-radio' });
    input.checked = v === value;
    input.addEventListener('change', () => { if (input.checked) save(key, v, mark); });
    list.append(h('label', { class: 'set-option', 'data-value': String(v) },
      input,
      h('span', { class: 'set-option-label', text })));
  }
  fs.append(list);
  return fs;
}

const DEFAULT_ON = new Set(['writeSounds']);

function switchRow(key, value, write = null) {
  const [label, help] = SWITCHES[key];
  const id = `set-${key}-${++uid}`;
  const input = h('input', { type: 'checkbox', role: 'switch', id, class: 'set-switch-input',
    'aria-describedby': help ? `${id}-help` : null });
  value = DEFAULT_ON.has(key) ? value !== false : !!value;   // a switch that is on until turned off is not stored until then
  input.checked = value;
  const mark = savedMark();
  input.addEventListener('change', () => {
    if (write) { write(input.checked); flashSaved(mark); } else save(key, input.checked, mark);
  });
  return h('div', { class: 'set-row set-switch', 'data-setting': key },
    h('label', { class: 'set-switch-label', for: id },
      h('span', { class: 'set-switch-text' },
        h('span', { class: 'set-label' }, h('span', { text: label }), mark),
        help ? h('span', { class: 'set-help', id: `${id}-help`, text: help }) : null),
      input,
      h('span', { class: 'set-track', 'aria-hidden': 'true' }, h('span', { class: 'set-thumb' }))));
}

// S35: the reminder is a repeating event in the phone's own calendar; the app only makes the file.
function reminderRow() {
  const id = `set-remind-${++uid}`;
  const kept = validTime((store.get('settings') || {}).remindAt) || '19:00';
  const time = h('input', { type: 'time', class: 'set-time', id, value: kept, required: '', 'aria-describedby': `${id}-help` });
  const add = h('button', { type: 'button', class: 'btn btn-secondary set-remind', text: 'Add to my calendar' });
  const status = h('div', { class: 'set-status-slot', role: 'status' });
  add.addEventListener('click', () => {
    const at = validTime(time.value);
    if (!at) { status.replaceChildren(statusRow('error', 'Pick a time first.')); time.focus(); return; }
    save('remindAt', at, null);
    downloadText('telugu-reminder.ics', reminderIcs({ time: at, url: location.origin + location.pathname }), 'text/calendar;charset=utf-8');
    status.replaceChildren(statusRow('ok', 'Open the file to add it.'));
  });
  return h('div', { class: 'set-row set-reminder', 'data-setting': 'reminder' },
    h('label', { class: 'set-label', for: id, text: 'Daily reminder' }),
    h('p', { class: 'set-help', id: `${id}-help`, text: 'To stop it, delete it in your calendar app.' }),
    h('div', { class: 'set-remind-row' }, time, add), status);
}

// S35: every download in one place, a row per unit; filled once the content list is read
function downloadsCard() {
  const card = h('section', { class: 'set-card set-downloads', 'aria-labelledby': 'set-g-downloads', hidden: true },
    h('h2', { class: 'set-h2', id: 'set-g-downloads', text: 'Audio for offline' }));
  content.loadIndex().then((index) => {
    const rows = (index.units || []).map((u, i) => downloadRow(u.id, u.audio, { title: `Unit ${Number(String(u.id).replace(/\D/g, '')) || i + 1}` }));
    rows.push(downloadRow('letters', index.letters && index.letters.audio, { title: 'Letters' }));
    const shown = rows.filter(Boolean);
    if (shown.length) { card.append(h('div', { class: 'set-dl-rows' }, shown)); card.hidden = false; }
  }).catch(() => {});
  return card;
}

const setClassic = on => {
  const g = store.get('game') || {};
  store.set('game', { ...g, last: { ...(g.last || {}), type: on ? 'classic' : 'arcade' } });
};

/** What the small marks beside a word mean (moved here from onboarding, S35). */
function labelsRow() {
  return h('div', { class: 'set-row set-labels' }, h('h3', { class: 'set-label', text: 'How sure we are of a word' }),
    h('ul', { class: 'set-label-list' }, ['native', 'attested', 'checked', 'low'].map((conf) => {
      const lab = confidenceLabel(conf);
      const name = lab.querySelector('.conf');
      const help = lab.querySelector('.conf-help');
      return h('li', { 'data-confidence': conf },
        h('span', { class: 'set-label-name' }, ...(name ? [...name.childNodes] : [])),
        h('span', { class: 'set-help', text: help ? help.textContent : '' }));
    })));
}

// S18: the writing diagnostics (local only) copied as text, to paste into a message
function diagRow() {
  const n = diag.entries().length;
  const b = h('button', { type: 'button', class: 'btn btn-secondary set-diag', 'data-diag-copy': '', text: 'Copy writing diagnostics' });
  const slot = h('div', { class: 'set-status-slot', role: 'status', 'data-diag-status': '' });
  b.addEventListener('click', async () => {
    const text = diag.json();
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch { ok = false; }
    if (!ok) {
      // no clipboard access: put the text where it can be selected and copied by hand
      const ta = h('textarea', { class: 'set-diag-text', readonly: '', rows: '6', 'aria-label': 'Writing diagnostics' });
      ta.value = text;
      slot.replaceChildren(statusRow('error', 'Copy did not work here. Select the text below and copy it.'), ta);
      try { ta.focus(); ta.select(); } catch { /* ignore */ }
      return;
    }
    slot.replaceChildren(statusRow('ok', `Copied ${diag.entries().length} entries.`));
  });
  return h('div', { class: 'set-row set-actions' },
    h('p', { class: 'set-help', text: `Notes on hard writing tries (${n} kept, newest 50), stored only on this device. Copy them to send with a question.` }),
    b, slot);
}

function setLink(href, ic, title, help, data) {
  return h('a', { class: 'set-link', href, [data]: '' }, icon(ic),
    h('span', { class: 'set-link-text' }, h('span', { class: 'set-link-title', text: title }), help ? h('span', { class: 'set-help', text: help }) : null));
}

// S21: the stroke review (for a native writer) and the optional handwriting samples, each its own page
function writeToolsRow() {
  return h('div', { class: 'set-row set-links', 'data-write-tools': '' },
    setLink('#/write/review-strokes', 'shield', 'Check stroke order (for a native writer)',
      'A Telugu writer looks at each letter and says if the order is right. Kept on this device until shared.', 'data-review-link'),
    setLink('#/write/samples', 'pen', 'Help tune the handwriting checker',
      'Optional. Copy a few letters and words; nothing is scored. Kept on this device until shared.', 'data-samples-link'));
}

function statusRow(kind, text) {
  return h('p', { class: `set-status set-status-${kind}`, 'data-status': kind },
    icon(kind === 'ok' ? 'tick' : 'info'), h('span', { text }));
}

// What the import changed, in plain words.
function counts() {
  const p = store.get('progress') || {};
  return {
    lessons: Object.values(p.lessons || {}).filter(l => l && l.done).length,
    cards: Object.keys(store.get('cards') || {}).length,
    letters: Object.keys(store.get('cards') || {}).filter(id => id.startsWith('L:')).length,
  };
}

function plural(n, one, many) { return `${n} ${n === 1 ? one : many}`; }

export async function render(el) {
  await styles();
  draw(el);
  return () => { if (offUpdate) offUpdate(); };
}

let offUpdate = null;   // the page's 'sw-update' listener; draw() also runs again after an import

// S37 ENG-17: a section that breaks (an odd stored value) never takes the others with it, least of all the progress file.
function part(name, make) {
  try { return make(); } catch (e) {
    console.warn('settings:', name, e);
    return h('section', { class: 'set-card', 'data-broken': name }, h('p', { class: 'set-help', text: `${name}: this part could not be shown.` }));
  }
}

function draw(el) {
  const settings = store.get('settings');

  const page = h('section', { class: 'settings' },
    h('h1', { class: 'screen-title', text: 'Settings' }));
  // F7 (S12): "Update ready: reload" under the title (Home and Settings only)
  if (pwa.updateReady()) page.append(updateLine('set-update'));
  const onUpdate = () => {
    if (!page.querySelector('[data-update]')) page.querySelector('.screen-title').after(updateLine('set-update'));
  };
  if (offUpdate) offUpdate();
  document.addEventListener('sw-update', onUpdate);
  offUpdate = () => { document.removeEventListener('sw-update', onUpdate); offUpdate = null; };

  for (const [title, keys, more] of GROUPS) page.append(part(title, () => {
    const gid = `set-g-${title.toLowerCase().replace(' ', '-')}`;
    const card = h('section', { class: 'set-card', 'aria-labelledby': gid },
      h('h2', { class: 'set-h2', id: gid, text: title }));
    for (const k of keys) card.append(CHOICES[k] ? choiceGroup(k, settings[k]) : switchRow(k, settings[k]));
    if (more) card.append(more());
    return card;
  }));
  liveLine = h('p', { class: 'visually-hidden set-saved-live', role: 'status' });
  page.append(liveLine);

  // ---- export and import ----
  const lastLine = h('p', { class: 'set-help set-last' });
  const showLast = () => {
    const meta = store.get('meta');
    // a shared copy ('exported') or a downloaded file, whichever is newer
    const at = [meta && meta.exported, meta && meta.downloaded].filter(Boolean).sort().pop() || '';
    const d = fmtDate(at);
    lastLine.textContent = d ? `Last saved to a file: ${d}` : 'Not saved yet.';
    lastLine.dataset.exported = at;
  };
  showLast();

  const exportBtn = h('button', { type: 'button', class: 'btn btn-main set-export', text: 'Save progress to a file' });
  const exportStatus = h('div', { class: 'set-status-slot', role: 'status' });
  exportBtn.addEventListener('click', async () => {
    const out = await saveProgress();
    showLast();
    exportStatus.replaceChildren(statusRow(out === 'cancelled' ? 'info' : 'ok', saidAfter[out]));
  });

  const fileId = `set-file-${++uid}`;
  const fileInput = h('input', { type: 'file', id: fileId, class: 'set-file', accept: '.json,.txt,application/json,text/plain' });
  const fileLabel = h('label', { class: 'btn btn-secondary set-import', for: fileId, text: 'Add progress from a file' });
  const takeId = `set-take-${++uid}`;
  const take = h('input', { type: 'checkbox', id: takeId, class: 'set-take' });
  const importStatus = h('div', { class: 'set-status-slot', role: 'status' });

  fileInput.addEventListener('change', async () => {
    const f = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (!f) return;
    let obj = null;
    try { obj = JSON.parse(await f.text()); } catch { obj = null; }
    if (!isObj(obj) || !KEYS.some(k => k in obj)) {
      importStatus.replaceChildren(statusRow('error', "That file couldn’t be read. Choose a progress file saved from this app."));
      return;
    }
    // S37 ENG-12: first what it would add, then the question
    let p = null;
    try { p = store.importPreview(obj, { settings: take.checked }); } catch (e) {
      importStatus.replaceChildren(statusRow('error', e && e.code === 'newer' ? 'Update the app first. This file is from a newer version.'
        : "That file couldn’t be read. Choose a progress file saved from this app."));
      return;
    }
    if (!p.changes) { importStatus.replaceChildren(statusRow('ok', p.text)); return; }
    importAsk(importStatus, obj, () => addFile(obj), { opener: fileInput, settings: take.checked });
  });
  const addFile = (obj) => {
    const before = counts();
    if (!store.importAll(obj, { settings: take.checked })) {
      importStatus.replaceChildren(statusRow('error', 'There is no room on this device for it.'));
      return;
    }
    const after = counts();
    const added = [];
    if (after.lessons > before.lessons) added.push(plural(after.lessons - before.lessons, 'lesson', 'lessons'));
    if (after.cards > before.cards) {
      // (e) letter cards are counted too: say so
      const withLetters = after.letters > before.letters;
      added.push(withLetters
        ? plural(after.cards - before.cards, 'word or letter', 'words and letters')
        : plural(after.cards - before.cards, 'word', 'words'));
    }
    const msg = added.length
      ? `Added ${added.join(' and ')}. Your own progress was kept.`
      : 'Added. No new lessons or words; your own progress was kept.';
    // Re-draw so the controls show the settings now stored, then report the result.
    const took = take.checked;
    draw(el);
    const slot = el.querySelector('.set-import-status');
    if (slot) slot.replaceChildren(statusRow('ok', msg));
    const t = el.querySelector('.set-take');
    if (t) t.checked = took;
    const inp = el.querySelector('.set-file');
    if (inp) { try { inp.focus({ preventScroll: true }); } catch { /* ignore */ } }
  };
  importStatus.classList.add('set-import-status');

  page.append(part('Downloads', downloadsCard), h('section', { class: 'set-card set-data', 'aria-labelledby': 'set-g-data' },
    h('h2', { class: 'set-h2', id: 'set-g-data', text: 'Your progress' }),
    h('p', { class: 'set-help', text: 'Kept only on this device.' }),
    h('div', { class: 'set-row set-actions' }, exportBtn, lastLine, exportStatus),
    h('div', { class: 'set-row set-actions' },
      fileInput, fileLabel,
      h('label', { class: 'set-take-row', for: takeId }, take,
        h('span', { class: 'set-check', 'aria-hidden': 'true' }, icon('tick')),
        h('span', { text: 'Also use the settings in this file' })),
      importStatus)), part('Earlier copies', copiesSection));

  const reports = part('Your reports', reportsCard);
  const anyReports = (store.get('reports') || []).length > 0;
  if (anyReports) page.append(reports); else reports.classList.replace('set-card', 'set-sub');
  const g = store.get('game') || {};
  // S27 F, S35: what is seldom needed, closed, at the bottom
  page.append(part('About and more', () => h('details', { class: 'set-card set-advanced', 'data-advanced': '' },
    h('summary', { class: 'set-advanced-summary' }, h('span', { class: 'set-h2', text: 'About and more' })),
    h('div', { class: 'set-row set-links' }, setLink('#/letters?view=marks', 'book', 'How to read the sound marks', null, 'data-marks-link')),
    labelsRow(),
    switchRow('classic', (g.last && g.last.type) === 'classic', setClassic),
    switchRow('writeInReviews', settings.writeInReviews), writeToolsRow(), diagRow(),
    anyReports ? null : reports, offlineCard(), part('Problems', () => { const c = healthSection(); c.classList.replace('set-card', 'set-sub'); return c; }))));
  el.replaceChildren(page);
}

// An inline "are you sure" box (the write-samples pattern): Keep is the main button.
function confirmBox(slot, label, say, yesText, onYes, back) {
  const keep = h('button', { type: 'button', class: 'btn btn-main set-keep', text: 'Keep' });
  const yes = h('button', { type: 'button', class: 'btn btn-secondary set-yes', text: yesText });
  keep.addEventListener('click', () => { slot.replaceChildren(); back(); });
  yes.addEventListener('click', onYes);
  slot.replaceChildren(h('div', { class: 'set-confirm', role: 'alertdialog', 'aria-label': label },
    h('p', { class: 'set-confirm-say', text: say }), h('div', { class: 'set-confirm-row' }, keep, yes)));
  keep.focus();
}

// ---- F6 (S12): the reports list and export ----
const KIND_TEXT = {
  'wrong-telugu': 'The Telugu is wrong',
  'wrong-english': 'The English is wrong',
  'my-answer-should-count': 'My answer should count',
  audio: 'Something is wrong with the audio',
  other: 'Something else',
};
const reportState = r => (r.sent ? 'sent' : r.failed ? 'refused' : 'waiting');
const STATE_TEXT = { sent: 'Sent', waiting: 'Not sent yet', refused: 'Refused by the PC' };

// The item's Telugu, looked up in the content; the id when the item is not in the app.
async function itemTe(id) {
  if (!id) return null;
  try {
    if (String(id).startsWith('L:')) {
      const L = await content.loadLetters();
      const l = (L.letters || []).find(x => x.id === String(id).slice(2));
      return l ? (shownLetter(l) || null) : null;   // design 2 A1: a sign on its carrier
    }
    const index = await content.loadIndex();
    const uid = String(id).split('.')[0];
    if (!(index.units || []).some(u => u.id === uid)) return null;
    const it = ((await content.loadUnit(uid)).items || []).find(x => x.id === id);
    return it ? it.te : null;
  } catch { return null; }
}

function reportsCard() {
  const card = h('section', { class: 'set-card set-reports', 'aria-labelledby': 'set-g-reports' },
    h('h2', { class: 'set-h2', id: 'set-g-reports', text: 'Your reports' }));
  const fill = () => {
    card.querySelectorAll(':scope > :not(.set-h2)').forEach(n => n.remove());
    const list = [...(store.get('reports') || [])].sort((a, b) => String(b.at).localeCompare(String(a.at)));
    if (!list.length) {
      card.append(h('p', { class: 'set-help set-reports-empty', text: 'No reports yet. Use “Report” in a lesson when something looks wrong.' }));
      return;
    }
    // S37 ENG-08: only a copy of the app on the home network has a PC to send to
    if (canPost()) card.append(h('p', { class: 'set-help', text: 'Reports go to the PC when it is reachable. Export them to send by hand.' }));
    else card.append(unsentLine() || h('p', { class: 'set-help', text: 'All reports are sent.' }));
    const ul = h('ul', { class: 'set-report-list' });
    for (const r of list) {
      const st = reportState(r);
      const what = h('span', { class: 'set-report-item' }, h('span', { text: r.itemId || 'No word' }));
      itemTe(r.itemId).then((te) => { if (te) what.replaceChildren(teNode(te)); });
      const slot = h('div', { class: 'set-status-slot' });
      const li = h('li', { class: 'set-report', 'data-report': r.id, 'data-state': st },
        h('div', { class: 'set-report-main' },
          h('span', { class: 'set-report-kind', text: KIND_TEXT[r.kind] || KIND_TEXT.other }),
          what,
          h('span', { class: 'set-report-meta' },
            h('span', { class: 'set-report-date', text: fmtDate(r.at) || '' }),
            h('span', { class: `set-report-state set-report-${st}` },
              icon(st === 'sent' ? 'tick' : st === 'refused' ? 'cross' : 'info'),
              h('span', { text: STATE_TEXT[st] })))),
        slot);
      if (st === 'refused') {
        const del = h('button', { type: 'button', class: 'btn btn-quiet set-report-delete', text: 'Delete',
          'aria-label': `Delete report: ${KIND_TEXT[r.kind] || KIND_TEXT.other}` });
        del.addEventListener('click', () => {
          del.hidden = true;
          confirmBox(slot, 'Delete report', 'Delete this report? The PC refused it, so it will not be sent.', 'Delete',
            () => {
              store.set('reports', (store.get('reports') || []).filter(x => x.id !== r.id));
              fill();
              const h2 = card.querySelector('.set-h2');
              if (h2) { h2.tabIndex = -1; h2.focus({ preventScroll: true }); }
            },
            () => { del.hidden = false; del.focus(); });
        });
        li.querySelector('.set-report-main').append(del);
      }
      ul.append(li);
    }
    const exp = h('button', { type: 'button', class: 'btn btn-secondary set-reports-export', text: 'Export reports' });
    exp.addEventListener('click', () => saveReports());
    card.append(ul, h('div', { class: 'set-row set-actions' }, exp));
  };
  fill();
  return card;
}

// ---- F7 (S12): the offline copy, in words ----
function offlineCard() {
  const card = h('section', { class: 'set-sub set-offline', 'aria-labelledby': 'set-g-offline' },
    h('h2', { class: 'set-h2', id: 'set-g-offline', text: 'App on this device' }));
  const stateLine = h('p', { class: 'set-offline-state', 'data-offline': '' });
  const help = h('p', { class: 'set-help' });
  const actions = h('div', { class: 'set-row set-actions' });
  const status = h('div', { class: 'set-status-slot', role: 'status' });
  card.append(stateLine, help, actions, status);

  const check = h('button', { type: 'button', class: 'btn btn-secondary set-sw-check', text: 'Check now' });
  const remove = h('button', { type: 'button', class: 'btn btn-quiet set-sw-remove', text: 'Remove offline copy' });
  const confirmSlot = h('div', { class: 'set-confirm-slot' });

  async function refresh() {
    const s = await pwa.offlineState();
    stateLine.dataset.offline = s.kind;
    if (s.kind === 'saved') {
      stateLine.replaceChildren(icon('tick'), h('span', { text: pwa.offlineWords(s) }));
      help.textContent = 'The app opens without the internet. Download audio above to hear it offline too.';
      if (check.parentNode !== actions) actions.replaceChildren(check, remove, confirmSlot);   // left in place: a button keeps its focus
    } else if (s.kind === 'none') {
      stateLine.replaceChildren(icon('info'), h('span', { text: pwa.offlineWords(s) }));
      help.textContent = 'The app saves itself for offline use while it is open with the internet.';
      if (check.parentNode !== actions) actions.replaceChildren(check, remove, confirmSlot);   // left in place: a button keeps its focus
    } else {
      stateLine.replaceChildren(icon('info'), h('span', { text: 'Not available on this address' }));
      help.textContent = 'Saving for offline use needs the app’s https address.';
      actions.replaceChildren();
    }
    const d = pwa.lastChecked();
    if (d && s.kind !== 'unavailable') help.append(` Last checked ${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}.`);
    if (s.saving && card.isConnected) setTimeout(refresh, 1500);
  }

  check.addEventListener('click', async () => {
    check.disabled = true;
    status.replaceChildren(statusRow('ok', 'Checking…'));
    const r = await pwa.checkForUpdate();
    check.disabled = false;
    const say = {
      ready: ['ok', 'A new version is ready. Use Reload above.'],
      latest: ['ok', 'You have the latest version.'],
      saved: ['ok', 'Saved for offline use.'],
      failed: ['error', 'Could not check. Try again when you are online.'],
      unavailable: ['error', 'Not available on this address.'],
    }[r] || ['error', 'Could not check.'];
    status.replaceChildren(statusRow(...say));
    if (r === 'saved') { try { await navigator.serviceWorker.ready; } catch { /* ignore */ } }
    await refresh();
  });

  remove.addEventListener('click', () => {
    remove.hidden = true;
    confirmBox(confirmSlot, 'Remove offline copy',
      'Remove the offline copy and downloaded audio? The app will need the internet until it saves itself again.',
      'Remove', async () => {
        confirmSlot.replaceChildren();
        remove.hidden = false;
        await pwa.removeOfflineCopy();
        document.querySelectorAll('[data-update]').forEach(n => n.remove());
        status.replaceChildren(statusRow('ok', 'Removed. The app saves a fresh copy next time it opens.'));
        await refresh();
        remove.focus();
      },
      () => { remove.hidden = false; remove.focus(); });
  });

  refresh();
  return card;
}

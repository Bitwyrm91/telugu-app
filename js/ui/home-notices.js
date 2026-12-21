// ui/home-notices.js: what F5/F7 add to Home (SPECS S12).
//
//   homeExtras(el, index)
// Under the header strip: "Update ready: reload" (when a new version waits). Below the path (design 3 #9),
// slim: the save-progress reminder. On each unit header: "Download audio (n MB)".

import * as store from '../store.js';
import { h, icon } from '../ex/common.js';
import { updateReady, applyUpdate } from '../pwa.js';
import { saveProgress } from './save-file.js';
import { downloadRow } from './download.js';

const WEEK = 7 * 24 * 3600 * 1000;
let notNow = false;   // "Not now": hidden until the app starts again

export function updateLine(cls = '') {
  const b = h('button', { type: 'button', class: 'btn btn-quiet update-reload', text: 'Reload' });
  b.addEventListener('click', () => applyUpdate());
  return h('div', { class: `update-line ${cls}`.trim(), role: 'status', 'data-update': '' },
    icon('info'), h('span', { class: 'update-text', text: 'Update ready:' }), ' ', b);   // a11y phase 4: a space, so it reads "Update ready: Reload"
}

export function reminderDue() {
  if (notNow) return false;
  const meta = store.get('meta') || {};
  if (meta.persisted === true) return false;
  const t = Date.parse(meta.exported);
  if (Number.isFinite(t) && Date.now() - t <= WEEK) return false;
  const lessons = (store.get('progress') || {}).lessons || {};
  return Object.values(lessons).some(l => l && l.done);
}

function reminder(onGone) {
  const save = h('button', { type: 'button', class: 'btn btn-secondary save-remind-save', text: 'Save a copy' });
  const later = h('button', { type: 'button', class: 'btn btn-quiet save-remind-later', text: 'Not now' });
  const card = h('section', { class: 'save-remind', 'aria-labelledby': 'save-remind-title', 'data-save-remind': '' },
    h('h2', { class: 'save-remind-title', id: 'save-remind-title', text: 'Save a copy of your progress' }),
    h('p', { class: 'save-remind-text',
      text: 'Your progress lives only in this browser, which can clear it. A saved file keeps it safe.' }),
    h('div', { class: 'save-remind-actions' }, save, later));
  save.addEventListener('click', () => { saveProgress(); card.remove(); onGone(); });
  later.addEventListener('click', () => { notNow = true; card.remove(); onGone(); });
  return card;
}

export function homeExtras(el, index) {
  const anchor = el.querySelector('.home-strip') || el.querySelector('.home-head');
  if (anchor) {
    const box = h('div', { class: 'home-notices' });
    const focusTitle = () => { const t = el.querySelector('.screen-title'); if (t) { t.tabIndex = -1; t.focus({ preventScroll: true }); } };
    if (updateReady()) box.append(updateLine());
    anchor.after(box);
    // design 3 #9: the reminder never pushes the path down: a slim card after it
    const path = el.querySelector('.home-path');
    if (reminderDue()) {
      if (path) path.after(h('div', { class: 'home-notices home-notices-end' }, reminder(focusTitle)));
      else box.append(reminder(focusTitle));
    }
    const onUpdate = () => {
      if (!box.isConnected) { document.removeEventListener('sw-update', onUpdate); return; }
      if (!box.querySelector('[data-update]')) box.prepend(updateLine());
    };
    document.addEventListener('sw-update', onUpdate);
  }
  const units = (index && index.units) || [];
  for (const card of el.querySelectorAll('.path-unit > .unit-card[data-unit]')) {
    const u = units.find(x => x.id === card.dataset.unit);
    const row = u && downloadRow(u.id, u.audio);
    if (row) { card.classList.add('has-dl'); card.append(row); }
  }
}

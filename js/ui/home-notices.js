// ui/home-notices.js: what F5/F7 and S37 add to Home (SPECS S12, S37).
//
//   homeExtras(el, units)   units: Home's path model, for "a unit was finished yesterday"
// Under the Today card: "Update ready: reload" (when a new version waits) and, after damaged progress was put
// back, what happened. Inside the card, after the rows: one quiet row to save a copy (never the filled button).

import * as store from '../store.js';
import { localDate, addDays, current, practised } from '../streak.js';
import { h, icon } from '../ex/common.js';
import { updateReady, applyUpdate } from '../pwa.js';
import { saveProgress, saidAfter } from './save-file.js';
import { dayName } from './data-views.js';

const TWO_WEEKS = 14 * 864e5;
const LONG_RUN = [7, 14, 30, 50, 100];   // then every 100
const SHOWN = 'telugu.save-asked';       // the days the row stood on Home, on this device only

export function updateLine(cls = '') {
  const b = h('button', { type: 'button', class: 'btn btn-quiet update-reload', text: 'Reload' });
  b.addEventListener('click', () => applyUpdate());
  return h('div', { class: `update-line ${cls}`.trim(), role: 'status', 'data-update': '' },
    icon('info'), h('span', { class: 'update-text', text: 'Update ready:' }), ' ', b);   // a11y phase 4: a space, so it reads "Update ready: Reload"
}

/** S37 ENG-05: after 3 lessons with no copy; then every 14 days, when there is something new to save. */
export function reminderDue(now = Date.now()) {
  const meta = store.get('meta') || {};
  const lessons = Object.values((store.get('progress') || {}).lessons || {}).filter(l => l && l.done).length;
  const at = Math.max(...[meta.exported, meta.downloaded].map(x => Date.parse(x) || 0));
  if (!at) return lessons >= 3;
  if (now - at < TWO_WEEKS) return false;
  const xp = Object.values((store.get('streak') || {}).xp || {}).reduce((s, n) => s + (Number(n) || 0), 0);
  return lessons > 0 && (meta.copyLessons === undefined || lessons !== meta.copyLessons || xp !== meta.copyXp);
}

/** S41 N10: a unit finished yesterday, or a streak that reached a long mark yesterday: there is something to lose. */
export function bigYesterday(units, now = Date.now()) {
  const today = localDate(new Date(now)), last = addDays(today, -1);
  const lessons = (store.get('progress') || {}).lessons || {};
  const dayOf = id => { const at = Date.parse((lessons[id] || {}).done || ''); return at ? localDate(new Date(at)) : null; };
  const unit = (units || []).some(u => {
    const days = u.nodes.filter(n => n.kind === 'lesson').map(n => dayOf(n.id));
    return days.length > 0 && days.every(Boolean) && days.reduce((a, b) => (a > b ? a : b)) === last;
  });
  if (unit) return true;
  const streak = store.get('streak') || {}, run = current(streak, last);
  return practised(streak, last) > practised(streak, addDays(last, -1)) && (LONG_RUN.includes(run) || (run > 100 && run % 100 === 0));
}

/** Two days in any seven at most, unless yesterday was big; a day it stood on Home, it stays there all day. */
export function showReminder(units, now = Date.now()) {
  const meta = store.get('meta') || {}, today = localDate(new Date(now));
  const copied = Math.max(0, ...[meta.exported, meta.downloaded].map(x => Date.parse(x) || 0));
  const big = bigYesterday(units, now) && !(copied && localDate(new Date(copied)) >= today);
  if (!big && !reminderDue(now)) return false;
  let days = [];
  try { days = JSON.parse(localStorage.getItem(SHOWN) || '[]').filter(d => d > addDays(today, -7) && d <= today); } catch { /* storage blocked, or not ours */ }
  if (days.includes(today)) return true;
  if (!big && days.length >= 2) return false;
  try { localStorage.setItem(SHOWN, JSON.stringify([...days, today])); } catch { /* storage blocked */ }
  return true;
}

function reminder() {
  const btn = h('button', { type: 'button', class: 'data-link today-save-btn', text: 'Save a copy' });
  const touch = matchMedia('(pointer: coarse)').matches;
  const say = h('span', { class: 'today-text', role: 'status', text: touch ? 'Your progress is only on this phone.' : 'Your progress is only in this browser.' });
  const mark = h('span', { class: 'today-icon' });
  mark.innerHTML = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const row = h('div', { class: 'today-save', 'data-save-remind': '' }, mark, say, ' ', btn);
  btn.addEventListener('click', async () => {
    const out = await saveProgress();
    if (out === 'cancelled') return;
    say.textContent = saidAfter[out];   // the button stays, so the focus does too; the next visit has no row
    btn.textContent = 'Save again';
  });
  return row;
}

function damaged(onGone) {
  const r = store.get('repaired');
  if (!r) return null;
  const said = r.from ? `Some progress was damaged. We went back to ${dayName(r.from)}.`
    : 'Some progress was damaged and could not be read.';
  const ok = h('button', { type: 'button', class: 'btn btn-quiet damaged-ok', text: 'OK' });
  const box = h('div', { class: 'update-line damaged', role: 'status', 'data-damaged': '' }, icon('info'), h('span', { class: 'update-text', text: said }), ' ', ok);
  ok.addEventListener('click', () => { store.set('repaired', null); box.remove(); onGone(); });
  return box;
}

export function homeExtras(el, units = []) {
  const today = el.querySelector('.today'), anchor = today || el.querySelector('.home-head');
  if (!anchor) return;
  const box = h('div', { class: 'home-notices' });
  const focusTitle = () => { const t = el.querySelector('.screen-title') || document.querySelector('#main .screen-title'); if (t) { t.tabIndex = -1; t.focus({ preventScroll: true }); } };
  const hurt = damaged(focusTitle);
  if (hurt) box.append(hurt);
  if (updateReady()) box.append(updateLine());
  anchor.after(box);
  if (today && showReminder(units)) today.insertBefore(reminder(), today.querySelector(':scope > .home-strip'));   // null: at the end
  const onUpdate = () => {
    if (!box.isConnected) { document.removeEventListener('sw-update', onUpdate); return; }
    if (!box.querySelector('[data-update]')) box.append(updateLine());
  };
  document.addEventListener('sw-update', onUpdate);
}

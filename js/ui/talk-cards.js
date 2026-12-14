// ui/talk-cards.js: the two doorways into conversations (SPECS S23), kept out of home.js and lesson.js
// so those files only gain one import and one line each.
//
//   homeTalkCard(index, progress) -> <a.home-play> "Talk · 2 conversations ready" | null (none open)
//   summaryTalkCard(unit, lessonId, progress) -> <section.sum-meet> "New conversation: <title>" | null

import { homeText, summaryOffer } from '../talk.js';

const SVG = 'http://www.w3.org/2000/svg';
const S = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
const BUBBLES = `<path d="M4 5h11v8H9l-3 3v-3H4z" ${S}/><path d="M17 9h3v8h-2v3l-3-3h-4v-2" ${S}/>`;

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids) if (kid) n.append(kid);
  return n;
}

function bubbles() {
  const s = document.createElementNS(SVG, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', 'icon');
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('focusable', 'false');
  s.innerHTML = BUBBLES;
  return s;
}

const rowsOf = index => ((index && index.units) || []).flatMap(u => (Array.isArray(u.dialogues) ? u.dialogues : []));

export function homeTalkCard(index, progress) {
  const text = homeText(rowsOf(index), progress || {});
  if (!text) return null;
  const [title, note] = text.split(' · ');
  return el('a', { class: 'home-play home-talk', href: '#/talk', 'data-talk': '', 'aria-label': text },
    el('span', { class: 'home-play-icon' }, bubbles()),
    el('span', { class: 'home-play-text' },
      el('span', { class: 'home-play-title', text: title }),
      el('span', { class: 'home-play-note', text: note })));
}

export function summaryTalkCard(unit, lessonId, progress) {
  const d = summaryOffer(unit && unit.dialogues, lessonId, progress || {});
  if (!d) return null;
  return el('section', { class: 'sum-meet sum-talk', 'data-talk-offer': d.id, 'aria-labelledby': 'sum-talk-h' },
    el('h2', { class: 'sum-meet-h', id: 'sum-talk-h', text: `New conversation: ${d.title}` }),
    el('p', { class: 'sum-meet-note', text: 'Listen to a short exchange with the lines you know, then take a part.' }),
    el('a', { class: 'btn btn-secondary sum-meet-go', href: `#/talk/${encodeURIComponent(d.id)}`, text: 'Start it' }));
}

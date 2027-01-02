// today.js: what Home offers today (SPECS S33 1-4, S35 Home). Pure: no DOM, no store, no clock.
//
//   plan(facts) -> {rows, main, mins, title, lead, comeback, allDone, goal, streak}
//     rows    at most 3: {key, title, note, te, href, go, mins, done}; finished ones first, then what is left
//     main    index in `rows` of the one main button (the first unfinished row); there is always one
//     mins    minutes for everything unfinished, whole, at least 1 (the screen says "about")
//     title   the card's heading; lead = one line under it, or null
//     day     S44 B1: the plan of the day, to be stored once and given back as facts.day until midnight. The rows and
//             the lines are then drawn from it and only ticked off; `extra` = all of it is done, the row is one more
//     goal    {done, goal, met, text}; streak = {text, rest}, text null when there is no run (no reproach)
//   dayOf(day, today) -> the stored plan when it is today's, else null;  writeLeft(day, passed) -> items left to write
//   learnFacts(progress, order, today, dayOf, days) -> {since, wordToday, lately, doneToday, lettersEver, lettersLast, wordRecent}
//   weakToday(progress, order, today, dayOf, earned) -> the entry of `order` for `again`, or null (S46)
//   tonightOf(progress, lessons, today, dayOf) -> {id, ask, later, weak} | null   (S46, "Say it tonight")
//   daysAway(days, today) -> whole days since the last practised day (0 = today, or never practised)
//   writeTurn(facts) -> true on a day when writing keeps a row (S38: at least every third day)
//   talkTurn(facts) -> true on a day when a conversation is the main step (S39: every second or third day)
//   goalText(goal), streakText(run, total), countWords(due)
//   goalMore(goal, cards, waiting) -> "3 more review cards or a lesson for today’s goal", or null; cards are
//                        named only when enough are waiting
//
// facts (all optional):
//   run      {key:'lesson'|'letters'|'review', title, step, total, href}   the half-done one
//   due      {total, words, letters, now}   everything waiting, not capped; now = cards in the next review
//   anyCards bool                       something can be reviewed even when nothing waits
//   lesson   {title, can, steps, href} | null        the next word lesson
//   letters  {title, te, steps, href} | null         the next letter lesson
//   since    word lessons finished after the last letter lesson
//   wordToday, reads, allDone           bool (allDone: no word lesson is left)
//   lately   bool                       a lesson was finished today or yesterday (S40)
//   talk     {fresh, last, worst, turn, today}   the first three {title, href, best, of} | null (worst: the one to do
//                                       again now); turn = talkTurn(); today = [{title}] finished today
//   write    {run, words, letters, turn, passed} | null   writing that is ready: run = how many, words = how many of them are
//                                       words; turn = writeTurn(); passed = passed today
//   piled    days in a row, with today, that the pile stood above PILE when the day began (reviewpick.pileDays)
//            talk.known = a conversation that went well before, for a catch-up day
//   firstDayBack bool                   this day ends a break: no writing row on it
//   doneToday [{key, title}]            finished today, in order
//   reviewed cards answered in reviews today
//   away     days since the last practised day
//   reviewed cards reviewed today
//   goal     {done, goal};  run days: days, rest (bool);  practised = all days ever practised
//   phrases  how many words and phrases the learner has met; null when not every unit loaded
//   day      the stored plan of today (dayOf), or null;  today = its date
//   lettersEver, lettersLast (a letter lesson on the last practised day), wordRecent (a word lesson in the last 3 days)
//   lessonWaits  bool: the last plan offered a word lesson that was not done
//   gain     B4's line {text, key};  anyway = cards in "Go over your words"
//   again    {id, key, title, href, steps} | null   S46: a lesson finished today that ended "worth another round" (weakToday)
//   partial  bool: a unit did not load, so `due` is too low: its total is not said

import { CARDS_PER_GOAL, CLEAR_CARDS } from './streak.js';
import { WEAK_BELOW } from './earned.js';
import { validTonight } from './merge.js';

export const REVIEW_RUN = 15;      // cards in one review
export const CARD_SECS = 12;       // one review card
export const STEP_SECS = 15;       // one lesson step
const TALK_SECS = 120;
// S43 W5: writing with a finger, a letter and a word (the critic's timings). The one estimate: Home and Writing use it
export const WRITE_SECS = { letter: 35, word: 60 };
export const writeSecs = (letters, words) => letters * WRITE_SECS.letter + words * WRITE_SECS.word;
const GAME_SECS = 180;
export const AWAY_DAYS = 3;        // from here Home says "Welcome back"
export const LETTERS_WAIT = 15;    // S38: with more letters than this to review, no new ones are offered
export const PILE = 30;            // more cards than this are a pile: a second review, no lesson every day (S39, S40)
export const LETTERS_LEFT = 10;    // S43 W3: with no word lesson left, new letters come when no more than this is left to review
export const CATCH_UP_DAYS = 3;    // S43 W3: a pile for so many days gives a day with nothing new
export const LETTERS_DUE = 10;    // S44 B3: with fewer letters than this to review, new ones come, whatever number of words waits
const OVER = 10;                  // cards in "Go over your words" (reviewpick.ANYWAY_MAX)
const MAX_ROWS = 3;

const num = v => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
const minutes = secs => Math.max(1, Math.round(secs / 60));

/** "1 word", "12 letters", "15 words and letters": what a number of cards is, in the learner's words. */
export function countWords(due, n = null) {
  const words = num(due && due.words), letters = num(due && due.letters);
  const total = n === null ? num(due && due.total) : n;
  if (letters && words) return `${total} words and letters`;
  const one = letters ? 'letter' : 'word';
  return `${total} ${one}${total === 1 ? '' : 's'}`;
}

/** "15-day streak" from 2 days in a row on; else every day ever practised, "35 days practised", which never
 *  falls (S38). null for a beginner, and when the total is not given: a run of 1 is not "1 day practised". */
export function streakText(run, total = 0) {
  if (num(run) >= 2) return `${run}-day streak`;
  return num(total) ? `${total} ${total === 1 ? 'day' : 'days'} practised` : null;
}

/**
 * S38: is it writing's turn for a row today? wrote = days since the last writing (0 = today, null = never),
 * left = what is left of today's writing, freshTalk = a new conversation waits, practised = days practised
 * before today. Two days without writing give it the row; it shares with a new conversation, day about.
 */
export function writeTurn({ wrote = null, left = null, freshTalk = false, practised = 0 } = {}) {
  if (wrote === 0) return left === null || left > 0;   // begun today: the row stays until it is done
  if (wrote !== null && wrote < 2) return false;
  return !freshTalk || num(practised) % 2 === 1;
}

/**
 * S39: is a conversation the main step today? since = days since the last one (0 = today, null = never),
 * practised = days practised before today. Two days without one give it the place; a learner who passes it by is
 * asked every other day, not every day.
 */
export function talkTurn({ since = null, practised = 0 } = {}) {
  if (since !== null && since < 4) return since >= 2;
  return num(practised) % 2 === 1;
}

/** What is missing after a review that did not reach the goal; null when it is met or nothing was reviewed. */
export function goalMore({ done = 0, goal = 1 } = {}, cards = 0, waiting = Infinity) {
  const left = goal - done;
  if (left <= 0 || !num(cards)) return null;
  let n = left * CARDS_PER_GOAL - (cards % CARDS_PER_GOAL);
  if (waiting < n) {   // too few to review: only the last CLEAR_CARDS or more can still make it
    if (left > 1 || waiting < CLEAR_CARDS) return `${left === 1 ? 'A lesson' : `${left} lessons`} for today’s goal`;
    n = waiting;
  }
  return `${n} more review ${n === 1 ? 'card' : 'cards'} or ${left === 1 ? 'a lesson' : `${left} lessons`} for today’s goal`;
}

export function goalText({ done = 0, goal = 1 } = {}) {
  return done >= goal ? 'Goal met' : `Goal: ${done} of ${goal}`;
}

export const dayNo = d => { const m = /^(\d+)-(\d+)-(\d+)$/.exec(String(d)); return m ? Date.UTC(+m[1], m[2] - 1, +m[3]) / 86400000 : NaN; };

export function daysAway(days, today) {
  const t = dayNo(today);
  const past = (Array.isArray(days) ? days : []).map(dayNo).filter(n => n <= t);
  return past.length ? t - Math.max(...past) : 0;
}

/** What the finish dates say. order = [{id, key, title}], every word and letter lesson in course order;
 *  dayOf(iso) -> the learner's own date. A plain old-style date ('2026-11-12') works too. */
export function learnFacts(progress, order, today, dayOf = s => String(s).slice(0, 10), days = null) {
  const les = (progress && progress.lessons) || {};
  const done = (order || []).map((o, i) => ({ ...o, i, at: les[o.id] && les[o.id].done }))
    .filter(o => o.at).sort((a, b) => (String(a.at) < String(b.at) ? -1 : String(a.at) > String(b.at) ? 1 : a.i - b.i));
  const lastLetters = done.map(o => o.key).lastIndexOf('letters');
  const last = done.length ? dayNo(today) - dayNo(dayOf(done[done.length - 1].at)) : Infinity;
  const doneToday = done.filter(o => dayOf(o.at) === today).map(({ id, key, title }) => ({ id, key, title }));
  return {
    since: done.slice(lastLetters + 1).filter(o => o.key === 'lesson').length,
    wordToday: doneToday.some(o => o.key === 'lesson'),
    lately: last <= 1,
    doneToday,
    ...(Array.isArray(days) ? recent(done, today, dayOf, days) : {}),
  };
}

// S44 B3: what the last practised day before today brought
function recent(done, today, dayOf, days) {
  const last = days.filter(d => d < today).sort().pop() || null;
  return {
    lettersEver: done.some(o => o.key === 'letters'),
    lettersLast: !!last && done.some(o => o.key === 'letters' && dayOf(o.at) === last),
    wordRecent: done.some(o => o.key === 'lesson' && dayNo(today) - dayNo(dayOf(o.at)) <= 3),
  };
}

const lessonRow = (key, l) => ({
  key, title: l.title, note: key === 'letters' ? null : l.can ? `Then you can ${l.can}` : 'New lesson', next: key === 'lesson',
  te: l.te || null, href: l.href, go: 'Start', secs: num(l.steps || 24) * STEP_SECS,
});
const talkRow = (d, note) => ({ key: 'talk', title: d.title, note, href: d.href, go: 'Start', secs: TALK_SECS });

// S39: always the whole pile, unless a unit did not load and the total is not known
const pileNote = (due, n, partial) => (due.total > n && !partial ? `${n} now, ${due.total - n} more after` : countWords(due, n));

function runRow(run) {
  const left = Math.max(1, num(run.total) - num(run.step) + 1);
  const review = run.key === 'review';
  return {
    key: run.key, title: run.title, note: run.total ? (review ? `${run.step - 1} of ${run.total} done` : `Step ${run.step} of ${run.total}`) : null,
    href: run.href, go: 'Continue', secs: left * (review ? CARD_SECS : STEP_SECS),
  };
}

// ---- the day, decided once (S44 B1) ----

export const DAY_V = 1;
const KINDS = ['review', 'over', 'lesson', 'letters', 'talk', 'write', 'game'];
/** The stored decision, when it is one of this date that can be read; else null (Home decides then). */
export function dayOf(day, today) {
  return day && typeof day === 'object' && day.v === DAY_V && day.date === today && Array.isArray(day.items) && day.items.length
    && day.items.every(x => x && KINDS.includes(x.k) && (x.n === undefined || num(x.n) > 0)) ? day : null;
}

const chatOf = (f, id) => (f.talk.list || []).concat(f.talk.fresh || [], f.talk.worst || [], f.talk.last || [], f.talk.known || [])
  .find(d => d && (d.id === id || d.href === id)) || null;
const knows = d => !num(d.of) || d.best / d.of >= WEAK_BELOW;   // S43 W2: one that went badly is not said to be known

function chatRow(f, d) {
  return talkRow(d, d.isNew || (f.talk.fresh && d.href === f.talk.fresh.href) ? 'New conversation'
    : num(d.of) && d.best < d.of ? `Conversation, best ${d.best} of ${d.of}` : 'Conversation');
}

function writeRow(w, n) {
  const words = Math.min(n, num(w.words));
  const kind = words === n ? 'word' : words || w.letters === false ? null : 'letter';   // null: some of both
  return { key: 'write', title: `Write ${n} ${kind ? kind + (n === 1 ? '' : 's') : n === 1 ? 'word' : 'words and letters'}`,
    note: null, href: `#/write/practice?n=${n}`, go: 'Start', secs: writeSecs(n - words, words) };
}

/**
 * What the facts ask for now, most useful first: at the first opening of the day this is the day's plan; later it only
 * says what can follow when the plan is done. `day` = the plan already decided: what it settled is not asked again.
 */
function wish(f, due, reviewed, day) {
  const comeback = day ? !!day.comeback : num(f.away) >= AWAY_DAYS;
  const now = f.due.now === undefined ? REVIEW_RUN : num(f.due.now);
  const inReview = Math.min(now, due.total);   // cards in the next review
  const w = f.write && num(f.write.run) && !comeback && !f.firstDayBack ? f.write : null;
  const writing = w && { ...writeRow(w, w.run), n: w.run };
  const talked = (f.talk.today || []).length > 0 || !!(comeback && f.talk.last);   // S39: one conversation a day is enough
  const inLesson = !!(f.run && f.run.key !== 'review'), inRun = !!(f.run && f.run.key === 'review');
  const back = comeback || !!f.firstDayBack;
  const pile = due.total + reviewed > PILE;   // as it was when the day began
  // S44 B3: the two piles are counted apart. With few letters due, new ones come at least every second practised day,
  // however many words wait. They take the place of that day's second word review, so the day stays as long as it was.
  // Not on the day after a longer break: that one goes over what was there
  const few10 = due.letters < LETTERS_DUE;
  const letterDay = !!(f.letters && !comeback && !f.reads && !f.partial && few10 && f.lettersLast === false && !(day && day.held)
    && !(f.doneToday || []).some(d => d.key === 'letters') && (!f.lesson || num(f.since) >= 1 || (f.lettersEver && !f.lessonWaits)));
  // new words come every other day over PILE; a letter lesson yesterday is not what they wait for
  const busy = f.lettersLast && f.wordRecent !== undefined ? !!f.wordRecent : !!f.lately;
  // S43 W3: a pile for three days, and something new only just learnt: this day brings nothing new. Never two in a row
  const catchUp = day ? !!day.catchUp : num(f.piled) >= CATCH_UP_DAYS && busy && !letterDay && !(f.doneToday || []).length
    && !!(f.lesson || (f.letters && !f.reads)) && !f.partial && !back && !inLesson;
  // S46: one that was never played comes before one the learner knows, also on such a day
  const known = catchUp && !f.talk.fresh ? f.talk.known || null : null;
  const chat = talked ? null : f.talk.fresh || (catchUp ? null : f.talk.worst) || null;
  const talkFirst = !!(f.talk.turn && chat && !comeback && !catchUp);
  // the day has room for one of the two: writing waits a day, but not when it has waited longer
  // S46: on a day that new letters are due it waits too, or its row would push theirs off the card
  const turn = !!(writing && !catchUp && w.turn && !(talkFirst && (letterDay || !w.late)));
  // S39, S43 W3: with no word lesson left, new letters wait for a smaller pile on the days between
  const held = !!(f.letters && !f.lesson && !f.reads && ((day && day.held) || (!letterDay && due.total > LETTERS_LEFT)));
  // S40: over PILE cards a new lesson comes every other day; the day between, and the day after a break, has a second
  // short review in its place. With both reviews done the lesson is offered again.
  const waits = catchUp ? due.total > 0 && reviewed < 2 * REVIEW_RUN : !!(f.lesson && !f.reads && !f.partial && due.total && pile && reviewed < 2 * REVIEW_RUN
    && !letterDay && !inLesson && (back || busy));
  // S42 T1: no word lesson is left and a pile still waits after the day's first review: the second one comes next.
  // S43 W3: also when it brings the new letters. Never a third by itself.
  const second = !catchUp && !f.lesson && !f.partial && reviewed >= REVIEW_RUN && reviewed < 2 * REVIEW_RUN && (due.total > PILE || held) && !inRun;

  const review = (title, n, note) => ({ key: 'review', title, href: `#/review?go=1&n=${n}`, go: 'Start', secs: n * CARD_SECS, n, note });
  const more = () => review('One more review', inReview, pileNote(due, inReview, f.partial));
  const todo = [];
  if (comeback && f.talk.last && !(f.talk.today || []).length) {
    // S45: a known one opens the first comeback; heard twice already, it makes room for a new one
    const d = f.talk.fresh && num(f.talk.last.times) >= 2 ? f.talk.fresh : f.talk.last;
    todo.push(d !== f.talk.fresh && knows(d) ? talkRow(d, 'A conversation you know') : chatRow(f, d));
  }
  if (f.run && f.run.href) todo.push(runRow(f.run));
  if (talkFirst) todo.push(chatRow(f, chat));
  // one full review a day is enough: the rest waits for tomorrow, so the lesson comes next
  const few = !due.total || (f.goal.met && due.total < CLEAR_CARDS);   // S39: a few missed words can wait for tomorrow
  const reviewedToday = reviewed >= REVIEW_RUN || (reviewed > 0 && few);
  if (inReview && !reviewedToday && !inRun) todo.push(review(day && reviewed ? 'One more review' : 'Review', inReview, pileNote(due, inReview, f.partial)));
  if (waits && !inRun) {
    if (reviewedToday) { if (inReview) todo.push(more()); }
    else {
      const n = Math.min(REVIEW_RUN, due.total - inReview);
      if (n > 0) todo.push(review('One more review', n, `${n} more`));
    }
  } else if (!waits && !catchUp && !inLesson) {
    const since = num(f.since);
    // a pile of letters to review holds new ones back, as long as there is a word lesson instead (S38)
    const next = letterDay || (due.letters <= LETTERS_WAIT && (since >= 2 || (since >= 1 && f.wordToday)));
    if (f.letters && (next || !f.lesson) && !f.reads) { if (!held) todo.push(lessonRow('letters', f.letters)); }
    else if (f.lesson) todo.push(lessonRow('lesson', f.lesson));
  }
  // before writing and conversation; only a half-done lesson goes first
  // S44 B1: the day says so at once: the second review stands under the first when it brings the letters, else last
  const both = !catchUp && !f.lesson && !f.partial && !day && !inRun && !back && !reviewedToday && !letterDay && inReview === REVIEW_RUN
    && (held ? due.total - inReview > LETTERS_LEFT : due.total - inReview > PILE);
  const next2 = Math.min(REVIEW_RUN, due.total - inReview), brings = both && held && due.total - 2 * REVIEW_RUN <= LETTERS_LEFT;
  if (brings) todo.splice(todo.findIndex(r => r.key === 'review') + 1, 0, review('One more review', next2, `${next2} more`));
  if (second && inReview) todo.splice(todo[0] && todo[0].go === 'Continue' ? 1 : 0, 0, more());
  // on its day writing comes before a new conversation, and before a second lesson
  if (turn) {
    const last = todo[todo.length - 1];
    const extra = (talkFirst || (f.doneToday || []).length) && last && (last.key === 'lesson' || last.key === 'letters') && last.go !== 'Continue';
    todo.splice(extra ? todo.length - 1 : todo.length, 0, writing);
  }
  if (known && !talked) todo.push(talkRow(known, 'A conversation you know'));
  if (chat && !talkFirst && (chat === f.talk.fresh || f.allDone)) todo.push(chatRow(f, chat));
  if (writing && !turn && !catchUp) todo.push(writing);
  if (both && !brings) todo.push(review('One more review', next2, `${next2} more`));
  if (f.allDone || !todo.length) todo.push(gameRow());
  // the review is done, a pile is left and only a game would follow: a second review helps more
  if (todo[0].key === 'game' && !few && inReview && reviewed < 2 * REVIEW_RUN) todo.unshift(more());
  // nothing waits, but there are words: going over them beats a game as the only thing on offer
  // S39: once is enough, a day that is done does not ask again and again
  if (todo[0].key === 'game' && f.anyCards && !(reviewed && f.goal.met)) todo.unshift(overRow(f));
  const short = pile && due.total > PILE && !comeback && !turn && !talkFirst && !catchUp;   // a big pile keeps the day short
  return { todo, comeback, catchUp, held, waits, turn, letterDay, reviewedToday, inReview, room: short ? 2 : MAX_ROWS };
}

const gameRow = () => ({ key: 'game', title: 'Sky Shield', note: 'A quick game', href: '#/game', go: 'Play', secs: GAME_SECS });
const overRow = f => {
  const n = num(f.anyway) || OVER;
  return { key: 'review', over: true, title: 'Go over your words', note: null, href: '#/review?go=over', go: 'Start', secs: n * CARD_SECS, n };
};

/**
 * The reviews of the plan that are left: Map(index in day.items -> cards). They are ticked off by the cards answered
 * today, wherever that was; each says what it really opens, never more than was planned.
 */
function reviewsLeft(f, due, reviewed, day) {
  const out = new Map(), got = Math.max(0, reviewed - num(day.had));
  let upTo = 0, waiting = due.total, first = true;
  if (f.run && f.run.key === 'review') { waiting -= num(f.run.total); }
  day.items.forEach((x, i) => {
    if (x.k !== 'review') return;
    const before = upTo;
    upTo += num(x.n);
    const need = upTo - Math.max(got, before);
    if (need <= 0 || (got > 0 && need < CLEAR_CARDS)) return;   // a few missed words can wait for tomorrow
    if (first && f.run && f.run.key === 'review') { first = false; return; }   // its half-done run stands in the first row
    const n = Math.min(need, first ? due.now : waiting);
    first = false;
    if (n <= 0 || (got > 0 && n < CLEAR_CARDS)) return;
    waiting -= n;
    out.set(i, n);
  });
  return out;
}

/** One row of the stored plan as it stands now, or null when it is done (or can no longer be offered). */
function rowOf(x, i, f, due, reviewed, day, cards) {
  if (x.k === 'review') {
    const n = cards.get(i);
    if (!n) return null;
    const one = i === day.items.findIndex(y => y.k === 'review') && num(day.had) < REVIEW_RUN, next = i === [...cards.keys()][0] && !(f.run && f.run.key === 'review');
    return { key: 'review', title: one ? 'Review' : 'One more review', href: `#/review?go=1&n=${n}`, go: 'Start',
      secs: n * CARD_SECS, n, note: next ? pileNote(due, n, f.partial) : `${n} more` };
  }
  if (x.k === 'over') return reviewed > num(day.had) || !f.anyCards ? null : overRow(f);
  if (x.k === 'lesson' || x.k === 'letters') {
    if ((f.doneToday || []).filter(d => d.key === x.k).length > num(x.had) || !f[x.k] || (f.run && f.run.key === x.k)) return null;
    return lessonRow(x.k, f[x.k]);
  }
  if (x.k === 'talk') {
    const d = (f.talk.today || []).length ? null : chatOf(f, x.id);
    return d && (x.known ? talkRow(d, 'A conversation you know') : chatRow(f, d));
  }
  if (x.k === 'write') {
    const n = f.write ? Math.min(num(x.n) - (num(f.write.passed) - num(x.had)), num(f.write.run)) : 0;
    return n > 0 ? writeRow(f.write, n) : null;
  }
  return gameRow();
}

/** How many Home writes today at most: what is left of the plan's number, or null when the plan has no writing. */
export function writeLeft(day, passed = 0) {
  const x = day && day.items.find(y => y.k === 'write');
  return x ? Math.max(0, num(x.n) - (num(passed) - num(x.had))) : null;
}

export function plan(facts = {}) {
  const f = { talk: {}, doneToday: [], ...facts, due: { ...facts.due }, goal: { done: num((facts.goal || {}).done), goal: num((facts.goal || {}).goal) || 1 } };
  const due = { total: num(f.due.total), words: num(f.due.words), letters: num(f.due.letters) };
  const goal = f.goal;
  goal.met = goal.done >= goal.goal;
  goal.text = goalText(goal);
  goal.more = goalMore(goal, num(f.reviewed), f.partial ? Infinity : due.total);
  const reviewed = num(f.reviewed), old = f.day || null;
  const w = wish(f, due, reviewed, old);
  due.now = w.inReview;
  const { comeback, catchUp, held } = w;

  // ---- what is left of the day ----
  let left, extra = false, after = null, ticked = w.reviewedToday;
  if (old) {
    const cards = reviewsLeft(f, due, reviewed, old);
    left = old.items.map((x, i) => rowOf(x, i, f, due, reviewed, old, cards)).filter(Boolean);
    ticked = old.items.some((x, i) => x.k === 'review' && !cards.has(i)) && reviewed > num(old.had) && !(f.run && f.run.key === 'review' && !w.reviewedToday);
    // a half-done run goes first, except before the conversation that opens a comeback
    if (f.run && f.run.href) left.splice(comeback && left[0] && left[0].key === 'talk' ? 1 : 0, 0, runRow(f.run));
    after = old.after && !(f.doneToday || []).some(d => d.key === old.after) && f[old.after] && !left.some(r => r.key === old.after) ? old.after : null;
    // what was promised for after the reviews stands there when they are done
    if (after && !left.some(r => r.key === 'review')) left.splice(left[0] && left[0].go === 'Continue' ? 1 : 0, 0, lessonRow(after, f[after]));
    // all of it is done: one thing more, for who wants it
    if (!left.some(r => r.key !== 'game')) {
      // S45: the very first conversation stays on offer, also when the words of the first lesson fall due meanwhile
      const first = !f.talk.last && w.todo[0] && w.todo[0].key === 'review' && w.todo.find(r => r.key === 'talk');
      const next = first || w.todo.find(r => !(r.key === 'write' && old.items.some(x => x.k === 'write')) && !(r.key === 'letters' && old.held) && !(r.key === 'review' && (!r.n || (r.over && old.items.some(x => x.k === 'over')))));
      extra = old.items.some(x => x.k !== 'game');
      left = [next || gameRow()];
    }
    left = left.slice(0, MAX_ROWS);
  }
  const again = f.again && !(f.run && f.run.href === f.again.href) ? f.again : null;
  if (extra && again) extra = false;   // S46: a lesson that is worth another round is still to do
  const wrote = old && num((f.write || {}).passed || f.wrote) && old.items.some(x => x.k === 'write') && !left.some(r => r.key === 'write');
  const did = [...(ticked || (old && w.reviewedToday) ? [{ key: 'review', title: 'Review',
    // what is left of the pile is said here too, unless a row below says it
    note: due.total && !f.partial && !(left || w.todo).some(r => r.key === 'review') ? `${due.total} more waiting` : null }] : []),
    ...(f.talk.today || []).map(d => ({ key: 'talk', title: d.title })), ...(wrote ? [{ key: 'write', title: 'Writing' }] : []),
    ...f.doneToday.filter(d => !(f.again && d.id === f.again.id))];
  const space = old ? MAX_ROWS - left.length : w.turn && f.run ? 1 : MAX_ROWS - 1;   // a half-done lesson and writing both keep a row
  let finished = did.slice(Math.max(0, did.length - space))
    .map(d => ({ key: d.key, title: d.title, note: d.note || null, te: null, href: null, go: null, mins: 0, done: true }));
  if (!old) left = w.todo.slice(0, Math.min(MAX_ROWS - finished.length, w.room));
  const toReview = left.filter(r => r.key === 'review' && !r.over).length;

  // ---- the lines ----
  // S42 T1: the letters come today when the reviews that are left bring the pile down enough
  const runs = held && !old ? Math.max(0, 2 - Math.floor(reviewed / REVIEW_RUN)) : 0;
  const lettersAfter = runs && due.total - w.inReview <= LETTERS_LEFT ? 1 : runs > 1 && due.total - 2 * REVIEW_RUN <= LETTERS_LEFT ? 2 : 0;
  if (!old) after = w.waits && !catchUp && !(f.doneToday || []).length ? 'lesson' : lettersAfter ? 'letters' : null;
  const none = old ? old.held || null : held && !lettersAfter ? (due.letters >= LETTERS_DUE ? 'letters' : 'pile') : null;

  let title = comeback ? 'Welcome back' : 'Today', lead = null;
  // the true number and where to start; no forecast: reviewed cards come back (S38)
  const first = left.find(r => r.key === 'review' && r.go === 'Start' && !r.over);
  const pile = f.partial ? null : first && !again ? `${due.total} to review. Start with ${first.n}.` : `${due.total} to review.`;
  if (comeback) {
    if (first && due.total > first.n) lead = pile;
    else if (f.talk.last && !again && left[0] && left[0].key === 'talk') lead = left[0].note === 'A conversation you know' ? 'Start with something you know.' : 'Start with a short conversation.';
  } else if (!old && due.total > PILE && !w.reviewedToday && !left.some(r => r.key === 'review')) lead = pile;   // else its row says it
  if (catchUp) lead = (f.doneToday || []).length ? null : CATCH_UP[catchUpTalk(old, f)];
  else if (after === 'letters' && !comeback && toReview) lead = [lead, (old ? toReview : lettersAfter) > 1 ? 'New letters come after the reviews.' : 'New letters come after the review.'].filter(Boolean).join(' ');
  else if (none === 'letters' && !comeback) lead = [lead, 'No new letters today: first review the ones you have met.'].filter(Boolean).join(' ');
  const gain = old ? (old.gain && f.gain && old.gain.key === f.gain.key ? old.gain : null) : f.allDone && f.gain ? f.gain : null;
  if (extra) lead = 'Today’s plan is done. This is extra.';
  // S44 B4: with no word lesson left the day names the next gain, worked out from the learner's own words
  // It stays as the morning said it (a missed letter would move the count) and goes when a step towards it is done
  else if (gain && !comeback) lead = [lead, gain.text].filter(Boolean).join(' ');

  const day = old || { v: DAY_V, date: f.today || null, comeback, catchUp, held: none, after, had: reviewed, ...(gain ? { gain } : {}),
    items: left.map(r => itemOf(r, f)) };

  // ---- the rows as they are shown ----
  let open = shownRows(left, after === 'lesson' && toReview ? f.lesson : null);
  if (again) {
    const row = { ...lessonRow(again.key, again), title: `${again.title}, once more`, note: 'Worth another round', next: false };
    // only something half-done stands before it; a game is not needed beside it
    open = open.filter(r => r.key !== 'game');
    open.splice(open[0] && open[0].go === 'Continue' ? 1 : 0, 0, row);
    open = open.slice(0, MAX_ROWS);
  }
  finished = finished.slice(Math.max(0, finished.length - (MAX_ROWS - open.length)));
  // the second review is in the minutes: the first one's row says how many wait after it
  const planned = [...open, ...left.filter(r => r.key === 'review' && !open.includes(r))];
  const mins = minutes(planned.reduce((n, r) => n + r.secs, 0));
  // what a lesson teaches is said on the main row only: the other rows stay one short line
  const rows = [...finished, ...open.map(({ secs: s, n, over, next, ...r }, i) => ({ te: null, ...r,
    ...(next && i ? { title: `Next lesson: “${r.title}”`, note: null } : {}), mins: minutes(s), done: false }))];
  return {
    rows, main: finished.length, mins, title, lead, comeback, allDone: !!f.allDone, goal, day, extra,
    streak: { text: streakText(f.days, f.practised), rest: !!(f.rest && num(f.days) >= 2) },
  };
}

/**
 * S46: what stands on the card, from what is left of the day. One row for the reviews: the second one opens the same
 * page as the first, whose row says how many wait after it. `lesson` = the word lesson that comes after the reviews: it
 * can be started now, so it has its own row under the first review. No two rows with one address.
 */
function shownRows(left, lesson) {
  const at = left.findIndex(r => r.key === 'review' && !r.over);
  const rows = left.filter((r, i) => i <= at || r.key !== 'review' || r.over || (left[at].go === 'Continue' && !lesson));
  if (lesson && at >= 0 && !rows.some(r => r.key === 'lesson')) rows.splice(at + 1, 0, lessonRow('lesson', lesson));
  return rows.filter((r, i) => rows.findIndex(x => x.href === r.href) === i).slice(0, MAX_ROWS);
}

const CATCH_UP = {
  none: 'Nothing new today: two short reviews.',
  known: 'Nothing new today: two short reviews and a conversation you know.',
  fresh: 'No new lesson today: two short reviews and a new conversation.',
};
function catchUpTalk(old, f) {
  if (old) { const x = old.items.find(y => y.k === 'talk'); return x ? (x.known ? 'known' : 'fresh') : 'none'; }
  return (f.talk.today || []).length ? 'none' : f.talk.fresh ? 'fresh' : f.talk.known ? 'known' : 'none';
}

// ---- a lesson worth another round (S46) ----

/**
 * The newest lesson of today whose one run was a weak one (session.js keeps its share of right first tries as `best`).
 * Done a second time, or its words put right in a review since (`earned`), it is not asked for any more.
 */
export function weakToday(progress, order, today, dayOf = s => String(s).slice(0, 10), earned = () => false) {
  const les = (progress && progress.lessons) || {};
  return (order || []).filter(({ id }) => {
    const r = les[id];
    return r && r.done && dayOf(r.done) === today && !(num(r.runs) > 1) && typeof r.best === 'number' && r.best < WEAK_BELOW && !earned(id);
  }).sort((a, b) => (String(les[a.id].done) < String(les[b.id].done) ? 1 : -1))[0] || null;
}

// ---- "Say it tonight" (S46) ----
// progress.tonight = {id, day, a} (merge.js): only the last answer. The rest follows from the day the lesson was finished.

/**
 * The phrase Home shows now. lessons = [{id, tonight}], only those whose phrase can be shown.
 * ask: false on the day of the lesson and for the rest of a day it was answered with "Not yet"; true on the two days
 * after. later: "Not yet" was said today. weak: the end screen said "together with".
 */
export function tonightOf(progress, lessons, today, dayOf = s => String(s).slice(0, 10)) {
  const les = (progress && progress.lessons) || {};
  const done = (lessons || []).filter(l => l.tonight && les[l.id] && les[l.id].done && dayOf(les[l.id].done) <= today)
    .map((l, i) => ({ l, i, at: String(les[l.id].done) })).sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : b.i - a.i));
  if (!done.length) return null;
  const { l, at } = done[0], since = dayNo(today) - dayNo(dayOf(at)), id = l.tonight;
  if (!(since >= 0 && since <= 2)) return null;
  const rec = validTonight(progress.tonight) && progress.tonight.id === id && progress.tonight.day >= dayOf(at) ? progress.tonight : null;
  if (rec && rec.a !== 'later') return null;
  const best = les[l.id].best;
  return { id, ask: since > 0 && !(rec && rec.day === today), later: !!rec && rec.day === today, weak: typeof best === 'number' && best < WEAK_BELOW };
}

function itemOf(r, f) {
  if (r.key === 'review') return r.over ? { k: 'over', n: r.n } : { k: 'review', n: r.go === 'Continue' ? Math.max(1, num(f.run.total)) : r.n };
  if (r.key === 'talk') {
    const d = chatOf(f, r.id || r.href);
    return { k: 'talk', id: (d && d.id) || r.href, ...(r.note === 'A conversation you know' ? { known: true } : {}) };
  }
  if (r.key === 'write') return { k: 'write', n: r.n, had: num(f.write.passed) };
  if (r.key === 'lesson' || r.key === 'letters') return { k: r.key, had: (f.doneToday || []).filter(d => d.key === r.key).length };
  return { k: r.key };
}

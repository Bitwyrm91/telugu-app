// today.js: what Home offers today (SPECS S33 1-4, S35 Home). Pure: no DOM, no store, no clock.
//
//   plan(facts) -> {rows, main, mins, title, lead, comeback, allDone, goal, streak}
//     rows    at most 3: {key, title, note, te, href, go, mins, done}; finished ones first, then what is left
//     main    index in `rows` of the one main button (the first unfinished row); there is always one
//     mins    minutes for everything unfinished, whole, at least 1 (the screen says "about")
//     title   the card's heading; lead = one line under it, or null
//     goal    {done, goal, met, text}; streak = {text, rest}, text null when there is no run (no reproach)
//   learnFacts(progress, order, today) -> {since, wordToday, lately, doneToday}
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
//   write    {run, words, letters, turn} | null   writing that is ready: run = how many, words = how many of them are
//                                       words; turn = writeTurn()
//   piled    days in a row, with today, that the pile stood above PILE when the day began (reviewpick.pileDays)
//            talk.known = a conversation that went well before, for a catch-up day
//   firstDayBack bool                   this day ends a break: no writing row on it
//   doneToday [{key, title}]            finished today, in order
//   reviewed cards answered in reviews today
//   away     days since the last practised day
//   reviewed cards reviewed today
//   goal     {done, goal};  run days: days, rest (bool);  practised = all days ever practised
//   phrases  how many words and phrases the learner has met; null when not every unit loaded
//   partial  bool: a unit did not load, so `due` is too low: its total is not said

import { CARDS_PER_GOAL, CLEAR_CARDS } from './streak.js';
import { WEAK_BELOW } from './earned.js';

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

const dayNo = d => { const m = /^(\d+)-(\d+)-(\d+)$/.exec(String(d)); return m ? Date.UTC(+m[1], m[2] - 1, +m[3]) / 86400000 : NaN; };

export function daysAway(days, today) {
  const t = dayNo(today);
  const past = (Array.isArray(days) ? days : []).map(dayNo).filter(n => n <= t);
  return past.length ? t - Math.max(...past) : 0;
}

/** What the finish dates say. order = [{id, key, title}], every word and letter lesson in course order;
 *  dayOf(iso) -> the learner's own date. A plain old-style date ('2026-11-12') works too. */
export function learnFacts(progress, order, today, dayOf = s => String(s).slice(0, 10)) {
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
  };
}

const lessonRow = (key, l) => ({
  key, title: l.title, note: key === 'letters' ? null : l.can ? `Then you can ${l.can}` : 'New lesson',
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

export function plan(facts = {}) {
  const f = { due: {}, talk: {}, doneToday: [], goal: {}, ...facts };
  const due = { total: num(f.due.total), words: num(f.due.words), letters: num(f.due.letters) };
  const goal = { done: num(f.goal.done), goal: num(f.goal.goal) || 1 };
  goal.met = goal.done >= goal.goal;
  goal.text = goalText(goal);
  goal.more = goalMore(goal, num(f.reviewed), f.partial ? Infinity : due.total);
  const comeback = num(f.away) >= AWAY_DAYS;
  const inReview = Math.min(num(f.due.now) || REVIEW_RUN, due.total);   // cards in the next review
  const w = f.write && num(f.write.run) && !comeback && !f.firstDayBack ? f.write : null;
  const writing = w && { key: 'write', title: `Write ${w.run} ${w.letters === false ? (w.run === 1 ? 'word' : 'words and letters') : w.run === 1 ? 'letter' : 'letters'}`,
    note: null, href: '#/write/practice', go: 'Start', secs: writeSecs(Math.max(0, w.run - num(w.words)), Math.min(w.run, num(w.words))) };
  const talked = (f.talk.today || []).length > 0 || !!(comeback && f.talk.last);   // S39: one conversation a day is enough
  // S43 W3: a pile for three days, and something new only just learnt: this day brings nothing new. Never two in a row
  const catchUp = num(f.piled) >= CATCH_UP_DAYS && !!f.lately && !(f.doneToday || []).length && !!(f.lesson || (f.letters && !f.reads))
    && !f.partial && !comeback && !f.firstDayBack && !(f.run && f.run.key !== 'review');
  const known = catchUp ? f.talk.known || null : null;
  const chat = talked || catchUp ? null : f.talk.fresh || f.talk.worst || null;
  const chatRow = d => talkRow(d, d === f.talk.fresh ? 'New conversation'
    : num(d.of) && d.best < d.of ? `Conversation, best ${d.best} of ${d.of}` : 'Conversation');
  const talkFirst = !!(f.talk.turn && chat && !comeback);
  // the day has room for one of the two: writing waits a day, but not when it has waited longer
  const turn = !!(writing && !catchUp && w.turn && !(talkFirst && !w.late));
  // S39, S43 W3: no new letters while more than a few cards are left. With word lessons left the rule below does it
  const held = !!(f.letters && !f.lesson && !f.reads && due.total > LETTERS_LEFT);
  // S40: the pile steers the day. Over PILE cards a new lesson comes every other day; the day between, and the day
  // after a break, has a second short review in its place (the pile as it was when the day began). With both reviews done the lesson is offered again.
  const reviewed = num(f.reviewed);
  const waits = catchUp ? due.total > 0 && reviewed < 2 * REVIEW_RUN : !!(f.lesson && !f.reads && !f.partial && due.total && due.total + reviewed > PILE && reviewed < 2 * REVIEW_RUN
    && !(f.run && f.run.key !== 'review') && (comeback || f.firstDayBack || f.lately));

  // S42 T1: no word lesson is left and a pile still waits after the day's first review: the second one comes next.
  // S43 W3: also when it brings the new letters. Never a third by itself.
  const second = !catchUp && !f.lesson && !f.partial && reviewed >= REVIEW_RUN && reviewed < 2 * REVIEW_RUN && (due.total > PILE || held)
    && !(f.run && f.run.key === 'review');

  // ---- what is left, most useful first ----
  const todo = [];
  const knows = d => !num(d.of) || d.best / d.of >= WEAK_BELOW;   // S43 W2: one that went badly is not said to be known
  if (comeback && f.talk.last) todo.push(knows(f.talk.last) ? talkRow(f.talk.last, 'A conversation you know') : chatRow(f.talk.last));
  if (f.run && f.run.href) todo.push(runRow(f.run));
  if (talkFirst) todo.push(chatRow(chat));
  // one full review a day is enough: the rest waits for tomorrow, so the lesson comes next
  const few = !due.total || (goal.met && due.total < CLEAR_CARDS);   // S39: a few missed words can wait for tomorrow
  const reviewedToday = reviewed >= REVIEW_RUN || (reviewed > 0 && few);
  if (due.total && !reviewedToday && !(f.run && f.run.key === 'review')) {
    const n = inReview;
    todo.push({
      key: 'review', title: 'Review', href: '#/review', go: 'Start', secs: n * CARD_SECS,
      note: pileNote(due, n, f.partial),
    });
  }
  if (waits && !(f.run && f.run.key === 'review')) {
    todo.push({ key: 'review', title: 'One more review', href: '#/review', go: 'Start', secs: REVIEW_RUN * CARD_SECS,
      note: reviewedToday ? pileNote(due, inReview, f.partial) : `${Math.min(REVIEW_RUN, due.total - inReview)} more` });
  } else if (!waits && !catchUp && !(f.run && f.run.key !== 'review')) {
    const since = num(f.since);
    // a pile of letters to review holds new ones back, as long as there is a word lesson instead (S38)
    const next = due.letters <= LETTERS_WAIT && (since >= 2 || (since >= 1 && f.wordToday));
    if (f.letters && (next || !f.lesson) && !f.reads) { if (!held) todo.push(lessonRow('letters', f.letters)); }
    else if (f.lesson) todo.push(lessonRow('lesson', f.lesson));
  }
  // before writing and conversation; only a half-done lesson goes first
  if (second) {
    todo.splice(todo[0] && todo[0].go === 'Continue' ? 1 : 0, 0, { key: 'review', title: 'One more review', href: '#/review', go: 'Start',
      secs: inReview * CARD_SECS, note: pileNote(due, inReview, f.partial) });
  }
  // on its day writing comes before a new conversation, and before a second lesson
  if (turn) {
    const last = todo[todo.length - 1];
    const extra = (talkFirst || (f.doneToday || []).length) && last && (last.key === 'lesson' || last.key === 'letters') && last.go !== 'Continue';
    todo.splice(extra ? todo.length - 1 : todo.length, 0, writing);
  }
  if (known && !talked) todo.push(talkRow(known, 'A conversation you know'));
  if (chat && !talkFirst && (chat === f.talk.fresh || f.allDone)) todo.push(chatRow(chat));
  if (writing && !turn && !catchUp) todo.push(writing);
  if (f.allDone || !todo.length) todo.push({ key: 'game', title: 'Sky Shield', note: 'A quick game', href: '#/game', go: 'Play', secs: GAME_SECS });
  // the review is done, a pile is left and only a game would follow: a second review helps more
  if (todo[0].key === 'game' && !few && reviewed < 2 * REVIEW_RUN) {
    todo.unshift({ key: 'review', title: 'One more review', href: '#/review', go: 'Start', secs: inReview * CARD_SECS, note: pileNote(due, inReview, f.partial) });
  }
  // nothing waits, but there are words: going over them beats a game as the only thing on offer
  // S39: once is enough, a day that is done does not ask again and again
  if (todo[0].key === 'game' && f.anyCards && !(reviewed && goal.met)) {
    todo.unshift({ key: 'review', title: 'Go over your words', note: null, href: '#/review', go: 'Start', secs: 10 * CARD_SECS });
  }

  // ---- at most three rows, always one unfinished; a big pile keeps the day short ----
  const did = [...(reviewedToday ? [{ key: 'review', title: 'Review',
    // what is left of the pile is said here too, unless a row below says it
    note: due.total && !f.partial && !todo.some(r => r.key === 'review') ? `${due.total} more waiting` : null }] : []),
    ...(f.talk.today || []).map(d => ({ key: 'talk', title: d.title })), ...f.doneToday];
  const finished = did.slice(-(turn && f.run ? 1 : MAX_ROWS - 1))   // a half-done lesson and writing both keep a row
    .map(d => ({ key: d.key, title: d.title, note: d.note || null, te: null, href: null, go: null, mins: 0, done: true }));
  const room = Math.min(MAX_ROWS - finished.length, due.total > PILE && !comeback && !turn && !talkFirst && !catchUp ? 2 : MAX_ROWS);
  const left = todo.slice(0, room);
  // what a lesson teaches is said on the main row only: the other rows stay one short line
  for (const r of left.slice(1)) if (r.key === 'lesson') r.note = 'New lesson';
  const mins = minutes(left.reduce((n, r) => n + r.secs, 0));
  const rows = [...finished, ...left.map(({ secs, ...r }) => ({ te: null, ...r, mins: minutes(secs), done: false }))];

  let title = 'Today', lead = null;
  // the true number and where to start; no forecast: reviewed cards come back (S38)
  const pile = f.partial ? null : left.some(r => r.key === 'review' && r.go === 'Start')
    ? `${due.total} to review. Start with ${inReview}.` : `${due.total} to review.`;
  if (comeback) {
    title = 'Welcome back';
    if (due.total > inReview) lead = pile;
    else if (f.talk.last) lead = knows(f.talk.last) ? 'Start with something you know.' : 'Start with a short conversation.';
  } else if (f.allDone && num(f.phrases)) {
    // S39: "every lesson" only when no letter lesson is left either
    title = `You have met ${f.phrases} ${f.phrases === 1 ? 'word' : 'words and phrases'}`;
    lead = f.letters ? 'You have done every word lesson.' : 'You have done every lesson.';
  } else if (due.total > PILE && !reviewedToday && !left.some(r => r.key === 'review')) lead = pile;   // else its row says it
  if (waits && !catchUp && !(f.doneToday || []).length) lead = [lead, 'A new lesson comes after the reviews.'].filter(Boolean).join(' ');
  // S42 T1: what really happens: the letters come today when the reviews that are left bring the pile down enough
  const runs = held ? Math.max(0, 2 - Math.floor(reviewed / REVIEW_RUN)) : 0;
  const after = runs && due.total - inReview <= LETTERS_LEFT ? 'New letters come after the review.'
    : runs > 1 && due.total - 2 * REVIEW_RUN <= LETTERS_LEFT ? 'New letters come after the reviews.' : 'New letters wait until you have less to review.';
  if (catchUp) lead = known ? 'Nothing new today: two short reviews and a conversation you know.' : 'Nothing new today: two short reviews.';
  else if (held && !comeback) lead = [lead, after].filter(Boolean).join(' ');
  return {
    rows, main: finished.length, mins, title, lead, comeback, allDone: !!f.allDone, goal,
    streak: { text: streakText(f.days, f.practised), rest: !!(f.rest && num(f.days) >= 2) },
  };
}

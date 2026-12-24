// ics.js: the "Daily reminder" calendar file (SPECS S33 item 7). Pure: no DOM, no store, no imports.
//
//   reminderIcs({time: 'HH:MM', now: Date, url, uid}) -> the text of one .ics file (RFC 5545)
//   validTime(text) -> 'HH:MM' or null
//   nextStart(time, now) -> 'YYYYMMDDTHHMM00'   today, or tomorrow when that time has passed
//   fold(line)                                  lines of at most 75 bytes (UTF-8), CRLF + space between
//
// One event that repeats every day, with an alarm at its start. The start is "floating" local time
// (no Z, no time zone): 19:00 stays 19:00 when the learner travels or the clocks change.

const two = (n) => String(n).padStart(2, '0');

export function validTime(text) {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(String(text ?? '').trim());
  if (!m || +m[1] > 23 || +m[2] > 59) return null;
  return `${two(+m[1])}:${m[2]}`;
}

export function nextStart(time, now = new Date()) {
  const [hh, mm] = time.split(':').map(Number);
  const past = now.getHours() * 60 + now.getMinutes() >= hh * 60 + mm;
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + (past ? 1 : 0));
  return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}T${two(hh)}${two(mm)}00`;
}

const utcStamp = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');

/** Text values: backslash, comma, semicolon and line breaks are escaped (RFC 5545 3.3.11). */
const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

const bytes = (ch) => { const c = ch.codePointAt(0); return c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4; };

export function fold(line) {
  const out = [];
  let cur = '', n = 0;
  for (const ch of line) {
    const b = bytes(ch);
    if (n + b > 75) { out.push(cur); cur = ' '; n = 1; }   // the leading space counts
    cur += ch;
    n += b;
  }
  out.push(cur);
  return out.join('\r\n');
}

export function reminderIcs({ time, now = new Date(), url = '', uid }) {
  const t = validTime(time);
  if (!t) return null;
  // The same id every time: a calendar that knows it moves the old reminder instead of adding a second.
  const id = uid || 'daily-reminder@telugu-app.invalid';
  const stamp = utcStamp(now);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Telugu app//Daily reminder//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${id}`,
    `DTSTAMP:${stamp}`,
    `SEQUENCE:${Math.floor(now.getTime() / 1000)}`,   // later file = newer version of the same event
    `DTSTART:${nextStart(t, now)}`,
    'DURATION:PT10M',
    'RRULE:FREQ=DAILY',
    'SUMMARY:Telugu practice',
    url ? `DESCRIPTION:${esc(`Ten minutes of Telugu.\n${url}`)}` : `DESCRIPTION:${esc('Ten minutes of Telugu.')}`,
    url ? `URL:${url}` : null,
    'TRANSP:TRANSPARENT',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'DESCRIPTION:Telugu practice',
    'TRIGGER:PT0S',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.filter((l) => l !== null).map(fold).join('\r\n') + '\r\n';
}

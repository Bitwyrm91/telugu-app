// write/share.js: exporting the learner's own writing data (SPECS S21). Nothing leaves the device unless the
// learner presses a Share / Download / Copy button: these functions only run from those buttons.
//
//   APP_BUILD                          the app build id written into every export
//   resample(pts, max, ts?) -> [[x, y(, t)]...]   at most `max` points, even along the stroke, ends kept, integers
//   shareFile(name, text) -> Promise<'shared'|'cancelled'|'unsupported'>   Web Share with a file, where supported
//   download(name, text)               saves the file through an <a download> (no network)
//   copyText(text) -> Promise<bool>    the clipboard, else a hidden textarea and execCommand('copy')

export const APP_BUILD = '2026-12-11.w5';

const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** At most `max` points, evenly spaced along the stroke (first and last kept). With `ts` (one time per point,
 *  ms) each point gets its time as a third value, interpolated. Integers. */
export function resample(pts, max = 48, ts = null) {
  const P = (pts || []).filter(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]));
  const T = ts && ts.length === (pts || []).length ? ts : null;
  const out = (p, t) => (T ? [Math.round(p[0]), Math.round(p[1]), Math.round(t)] : [Math.round(p[0]), Math.round(p[1])]);
  if (!P.length) return [];
  if (P.length <= max) return P.map((p, i) => out(p, T ? T[i] : 0));
  const cum = [0];
  for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + d(P[i - 1], P[i]));
  const L = cum[cum.length - 1];
  if (L <= 0) return [out(P[0], T ? T[0] : 0)];
  const res = [];
  let j = 1;
  for (let k = 0; k < max; k++) {
    const s = (L * k) / (max - 1);
    while (j < P.length - 1 && cum[j] < s) j++;
    const a = cum[j - 1], b = cum[j], f = b > a ? Math.min(1, Math.max(0, (s - a) / (b - a))) : 0;
    const p = [P[j - 1][0] + f * (P[j][0] - P[j - 1][0]), P[j - 1][1] + f * (P[j][1] - P[j - 1][1])];
    const t = T ? T[j - 1] + f * (T[j] - T[j - 1]) : 0;
    res.push(out(p, t));
  }
  return res;
}

/** The share sheet with the file attached, where the browser can share files. */
export async function shareFile(name, text, type = 'application/json') {
  try {
    if (typeof File !== 'function' || !navigator.share || typeof navigator.canShare !== 'function') return 'unsupported';
    const file = new File([text], name, { type });
    if (!navigator.canShare({ files: [file] })) return 'unsupported';
    await navigator.share({ files: [file], title: name });
    return 'shared';
  } catch (e) {
    return e && e.name === 'AbortError' ? 'cancelled' : 'unsupported';
  }
}

/** Saves the text as a file on the device (no network: an object URL). */
export function download(name, text, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.rel = 'noopener';
  a.style.display = 'none';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return true;
}

export async function copyText(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* the textarea below */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', '');
    ta.style.position = 'fixed'; ta.style.opacity = '0'; ta.style.top = '0';
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return !!ok;
  } catch { return false; }
}

/** A date for file names: 2026-12-11. */
export const stamp = () => new Date().toISOString().slice(0, 10);

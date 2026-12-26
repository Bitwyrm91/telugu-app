// ui/write-share.js: the Share block of the stroke review and writing samples pages (SPECS S21).
// Share opens the phone's share sheet with the JSON file where the browser can share files; elsewhere (or when
// the sheet fails) it shows the fallback: "Download file" and "Copy as text". Nothing is sent anywhere else.
//
//   shareBlock({label, file, build, empty, cls, main}) -> element   main: false = a secondary button
//     file: () => file name · build: () => the export object · empty: () => true when there is nothing to share

import { h, icon } from '../ex/common.js';
import { shareFile, download, copyText } from '../write/share.js';

/** S36 item 12: "Share" for a picture (a canvas): the phone's share sheet, else it is saved as a file. */
export function pictureBlock(canvas, name) {
  const said = h('p', { class: 'sh-msg', role: 'status', 'aria-live': 'polite' });
  const go = h('button', { type: 'button', class: 'btn btn-main', text: 'Share picture' });
  // made ready now: Safari only opens the share sheet straight from the tap
  const ready = new Promise(res => { try { canvas.toBlob(res, 'image/png'); } catch { res(null); } });
  let blob = null;
  ready.then(b => { blob = b; });
  go.addEventListener('click', async () => {
    const b = blob || await ready;
    if (!b) { said.textContent = 'The picture could not be made.'; return; }
    const r = await shareFile(name, b, 'image/png');
    if (r === 'unsupported') { download(name, b, 'image/png'); said.textContent = 'Picture saved in your downloads.'; }
  });
  return h('div', { class: 'ww-share' }, go, said);
}

export function shareBlock({ label = 'Share results', file, build, empty = () => false, cls = '', main = true }) {
  const slot = h('div', { class: 'sh-slot', role: 'status', 'aria-live': 'polite' });
  const btn = h('button', { type: 'button', class: `btn ${main ? 'btn-main' : 'btn-secondary'} sh-share ${cls}`.trim() }, icon('bubbles'), h('span', { text: label }));
  const say = (kind, text) => h('p', { class: `sh-say sh-say-${kind}` }, icon(kind === 'ok' ? 'tick' : 'info'), h('span', { text }));
  function fallback(text, why) {
    const dl = h('button', { type: 'button', class: 'btn btn-secondary sh-download', text: 'Download file' });
    const cp = h('button', { type: 'button', class: 'btn btn-secondary sh-copy', text: 'Copy as text' });
    const msg = h('div', { class: 'sh-msg' });
    dl.addEventListener('click', () => { download(file(), text); msg.replaceChildren(say('ok', `Saved ${file()}. Send that file to the app’s maker.`)); });
    cp.addEventListener('click', async () => {
      if (await copyText(text)) { msg.replaceChildren(say('ok', 'Copied. Paste it into a message.')); return; }
      const ta = h('textarea', { class: 'sh-text', readonly: '', rows: '5', 'aria-label': 'The results as text' });
      ta.value = text;
      msg.replaceChildren(say('err', 'Copy did not work here. Select the text below and copy it.'), ta);
      try { ta.focus(); ta.select(); } catch { /* ignore */ }
    });
    return h('div', { class: 'sh-fallback', 'data-share-fallback': '' },
      h('p', { class: 'sh-why', text: why }),
      h('div', { class: 'sh-row' }, dl, cp), msg);
  }
  btn.addEventListener('click', async () => {
    if (empty()) { slot.replaceChildren(say('err', 'Nothing to share yet.')); return; }
    const text = JSON.stringify(build());
    btn.disabled = true;
    const r = await shareFile(file(), text);
    btn.disabled = false;
    if (r === 'shared') slot.replaceChildren(say('ok', 'Shared. Thank you.'));
    else if (r === 'cancelled') slot.replaceChildren();
    else slot.replaceChildren(fallback(text, 'This browser cannot share a file. Save it, or copy it as text:'));
  });
  return h('div', { class: 'sh' }, btn, slot);
}

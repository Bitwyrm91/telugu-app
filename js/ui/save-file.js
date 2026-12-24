// ui/save-file.js: file downloads shared by Settings and Home (SPECS S12 F5, F6).

import * as store from '../store.js';
import { h } from '../ex/common.js';

export function localDate(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function downloadText(filename, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: filename, hidden: true });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// The progress file (S37 ENG-05). -> 'shared' (the date is set) | 'cancelled' | 'downloaded' (the browser took
// it; say saidAfter.downloaded, because nobody knows whether it arrived). Without a share sheet the whole
// function runs at once, so a caller that does not wait sees the new date too.
export async function saveProgress() {
  const text = JSON.stringify(store.exportAll(), null, 1), name = `telugu-progress-${localDate()}`;
  if (typeof navigator.share === 'function' && typeof navigator.canShare === 'function') {
    // Chrome shares no .json files, so the same text goes as .txt there (the import takes both)
    for (const [ext, type] of [['json', 'application/json'], ['txt', 'text/plain']]) {
      const files = [new File([text], `${name}.${ext}`, { type })];
      let can = false;
      try { can = navigator.canShare({ files }); } catch { can = false; }
      if (!can) continue;
      try { await navigator.share({ files }); store.markExported(); return 'shared'; }
      catch (e) { if (e && e.name === 'AbortError') return 'cancelled'; break; }
    }
  }
  downloadText(`${name}.json`, text, 'application/json');
  store.markExported('downloaded');
  return 'downloaded';
}
export const saidAfter = {
  shared: 'Saved. Keep the file somewhere safe.',
  downloaded: 'Check that the file is in Downloads.',
  cancelled: 'Not saved.',
};

// Every report, one JSON object per line.
export function saveReports() {
  const list = store.get('reports') || [];
  downloadText(`telugu-reports-${localDate()}.jsonl`, list.map(r => JSON.stringify(r) + '\n').join(''),
    'application/x-ndjson');
}

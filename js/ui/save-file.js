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

// The progress file (sets meta.exported through store.exportAll).
export function saveProgress() {
  downloadText(`telugu-progress-${localDate()}.json`, JSON.stringify(store.exportAll(), null, 1), 'application/json');
}

// Every report, one JSON object per line.
export function saveReports() {
  const list = store.get('reports') || [];
  downloadText(`telugu-reports-${localDate()}.jsonl`, list.map(r => JSON.stringify(r) + '\n').join(''),
    'application/x-ndjson');
}

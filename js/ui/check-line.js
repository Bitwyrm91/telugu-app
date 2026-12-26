// S41 N7: who has checked this Telugu, as a line to read (the chips "AI-checked" and "Awaiting native review" looked
// like something left behind). The fact stays on the page; a checked or sourced one keeps its label from ex/common.js.
import { h, icon, confidenceLabel } from '../ex/common.js';

const LINES = {
  checked: 'Checked by AI only, not by a native speaker yet.',
  low: 'Not checked by a native speaker yet. It may contain mistakes.',
};

export function checkLine(conf, source = null, text = LINES[conf]) {
  if (!text) return confidenceLabel(conf, source);
  return h('p', { class: 'check-line', 'data-confidence': conf }, icon('ask'), h('span', { text }));
}

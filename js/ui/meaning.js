// ui/meaning.js: one way to write a meaning in a list (S44 D6).
//
// One Telugu word has a small first letter: "hello (polite)", "goodbye". More than one word, or a question, reads as a
// sentence and has a capital: "See you again", "How are you? (polite)". It is only how a meaning looks: the course's
// texts, what the search finds and what is accepted as an answer stay as they are.

/** it: {te, en, kind?}; en: another text to show for it, such as its short one. */
export function meaning(it, en = it.en) {
  const s = String(en ?? '');
  const sentence = it.kind === 'sentence' || /\S\s+\S/.test(String(it.te ?? '')) || /\?\s*(\(|$)/.test(s);
  return sentence ? s.replace(/\p{L}/u, c => c.toUpperCase()) : s;
}

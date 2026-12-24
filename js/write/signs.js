// write/signs.js: consonant + sign syllables whose shape is not "the letter with its sign added" (S36 item 6,
// WRT-09). "See it" says "different shape" for these. A plain list, so the partner can correct it without code.
// Keys are the writing ids of the syllables (S:<consonant>+<sign>). Not yet confirmed by a native writer.
export const IRREGULAR = [
  'S:pa+sign-u',   // పు
  'S:va+sign-u',   // వు
  'S:ma+sign-o',   // మొ
  'S:ya+sign-o',   // యొ
  'S:ya+sign-i',   // యి
];
export const isIrregular = id => IRREGULAR.includes(id);

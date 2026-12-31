// write/rivals.js: look-alike letters for the shape grader's rival check (SPECS S17 "Grader").
//   rivalIds(id, letters) -> [id]   letters sharing a `confusable` group, plus the hand list (both ways) and the
//                                   measured list (one way) below.

export const LOOK = [['na', 'sa'], ['ma', 'ya'], ['ra', 'ttha'], ['pa', 'va'], ['pa', 'ssa'], ['pa', 'pha'], ['va', 'ssa'],
  ['ba', 'bha'], ['ba', 'ja'], ['tha', 'dha'], ['cha', 'chha'], ['da', 'dda'], ['dda', 'ddha'], ['a', 'aa'], ['i', 'ii'],
  ['u', 'uu'], ['e', 'ee'], ['o', 'oo'], ['ka', 'pha'], ['ga', 'gha'], ['ta', 'tta'], ['tta', 'ttha'], ['la', 'lla'],
  ['ha', 'ma'], ['nga', 'ya'], ['sha', 'ssa'], ['ja', 'jha'], ['nya', 'ma'], ['sign-i', 'sign-ii'], ['sign-u', 'sign-uu'],
  ['sign-e', 'sign-ee'], ['sign-o', 'sign-oo'], ['sa', 'ha'], ['va', 'na'], ['ra', 'na'], ['a', 'ma'], ['ba', 'o']];

// S36 WRT-04: letter -> the letters whose shape a check took for it, measured with simulated hands (every letter
// written for every other). One way: da written for cha passed, cha written for da did not need a pair, and so on.
export const NEAR = {
  ma: 'gha anusvara', a: 'rra nna i', ra: 'da ttha ga ddha', aa: 'nna', ka: 'sha lla tha ttha', i: 'a aa au kha rra',
  la: 'o tta ba ai au nga kha', ii: 'u', da: 'cha tha dha chha bha pa ttha', pa: 'sa ee', ga: 'ra ttha',
  cha: 'va pa dda ttha da', sa: 'pa pha ee bha', o: 'kha tta uu', tta: 'i la ba ai kha jha nga nna',
  ba: 'ma la tta ai nna kha i gha o', ja: 'a i rra nga aa u', ai: 'tta ba kha nga la pa', lla: 'bha ka tha',
  nna: 'a aa u rra ja', sha: 'ka ta lla', kha: 'ma aa ii ja ai nna nga a', gha: 'ma', dha: 'ra chha ddha tha da dda bha pha',
  chha: 'lla ddha tha dha', ttha: 'ka da tha dha chha bha ddha ta sha pha lla', bha: 'ssa', rra: 'a aa ja nna i',
  nga: 'ma a aa u tta ja au kha gha rra uu', 'sign-u': 'anusvara', 'sign-o': 'sign-au', 'sign-au': 'sign-o', va: 'pa',
  tha: 'ta pha ttha', uu: 'aa', u: 'ii', 'sign-aa': 'sign-uu', 'sign-i': 'sign-o sign-e sign-ee', 'sign-e': 'sign-o sign-i', 'sign-ee': 'sign-ii sign-oo',
};

// S38: syllables of the letter lessons that a check took for another one with another consonant and another sign
// (measured: every one written for every other, tests/x1)
export const NEAR_SYLLABLE = {
  ఝా: 'మూ', మూ: 'ఝా', కు: 'బి ఖి టి', మా: 'భూ', ఘా: 'భూ', పా: 'హి', సా: 'హి', శి: 'పై వృ', శా: 'హో', ఠా: 'హో', ఘు: 'నం మం',
};

/** Look-alikes of a written syllable (a word's akshara): the same text with its first letter, or one of its
 *  vowel signs, swapped for a look-alike (rivalIds). letters: letters.json letters. -> [text] */
export function syllableRivals(text, letters = []) {
  const cps = [...String(text || '')];
  if (!cps.length || !letters.length) return [];
  const byGlyph = new Map(letters.filter(l => l.glyph && [...l.glyph].length === 1).map(l => [l.glyph, l]));
  const glyphOf = new Map(letters.map(l => [l.id, l.glyph]));
  const out = new Set();
  cps.forEach((ch, i) => {
    const l = byGlyph.get(ch);
    if (!l || (i > 0 && l.type !== 'sign') || (i === 0 && l.type === 'sign')) return;
    // the first letter only (a conjunct's second letter is written small, below); signs anywhere
    if (i > 0 && cps[i - 1] === '్') return;
    // the hand list only: the measured pairs are for whole letters, checked with their stored strokes
    for (const r of handIds(l.id, letters)) {
      const g = glyphOf.get(r);
      if (g && [...g].length === 1) out.add(cps.map((c, j) => (j === i ? g : c)).join(''));
    }
  });
  out.delete(text);
  return [...out];
}

/** The hand list and the confusable groups only. */
export function handIds(id, letters = []) {
  const out = new Set();
  for (const [a, b] of LOOK) { if (a === id) out.add(b); if (b === id) out.add(a); }
  const me = letters.find(l => l.id === id);
  if (me && me.confusable) for (const l of letters) if (l.id !== id && l.confusable === me.confusable) out.add(l.id);
  return [...out].filter(x => letters.length === 0 || letters.some(l => l.id === x));
}

export function rivalIds(id, letters = []) {
  const known = x => letters.length === 0 || letters.some(l => l.id === x);
  return [...new Set([...handIds(id, letters), ...(NEAR[id] || '').split(' ').filter(x => x && x !== id && known(x))])];
}

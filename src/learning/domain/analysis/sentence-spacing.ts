// Some copied English text uses a zero-width space as the only word separator.
// Do not interpret joiners, soft hyphens, or other languages' break markers as spaces.
export function normalizeEnglishWordSeparators(text: string): string {
  return text.replace(
    /(\p{Script=Latin})(\u200B+)(?=\p{Script=Latin})/gu,
    (_, letter: string, gap: string) => {
      return letter + " ".repeat(gap.length);
    },
  );
}

type PracticePiece = Readonly<{ display: string; word: string | null }>;

/** Keep a word and its following blank in one native text fragment. */
export function practiceSentencePieces(text: string): readonly PracticePiece[] {
  const pieces: PracticePiece[] = [];
  let cursor = 0;
  for (const match of text.matchAll(/([A-Za-z]+(?:['’-][A-Za-z]+)*)([ \t\u00A0]*)/gu)) {
    if (match.index > cursor) {
      pieces.push({ display: text.slice(cursor, match.index), word: null });
    }
    const [display, word] = match;
    pieces.push({ display, word: word ?? null });
    cursor = match.index + display.length;
  }
  if (cursor < text.length) pieces.push({ display: text.slice(cursor), word: null });
  return pieces;
}

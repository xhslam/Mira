import { normalizeEnglishWordSeparators } from "./sentence-spacing";
import type { LearningResource, LearningSentence } from "../../learning-types";
import type { SentenceComponent } from "./sentence-components";

export type MemorizationChunk = Readonly<{ start: number; end: number; text: string }>;
export type MemorizationCursor = Readonly<{
  resourceId: string;
  sentenceId: string;
  signature: string;
  start: number;
}>;

const SHORT_SENTENCE_WORDS = 16;
const MINIMUM_WORDS = 6;
const MAXIMUM_WORDS = 18;
const TARGET_WORDS = 11;
const CONNECTORS = new Set([
  "because",
  "although",
  "since",
  "until",
  "if",
  "while",
  "whereas",
  "unless",
  "when",
  "after",
  "before",
  "who",
  "which",
  "where",
]);
const PREPOSITIONS = new Set([
  "about",
  "with",
  "without",
  "from",
  "during",
  "between",
  "over",
  "under",
  "into",
  "through",
  "inside",
  "despite",
  "towards",
  "toward",
  "among",
  "around",
]);
const WEAK_ENDS = new Set([
  "the",
  "a",
  "an",
  "my",
  "your",
  "our",
  "their",
  "his",
  "her",
  "its",
  "this",
  "that",
  "these",
  "those",
  "of",
  "to",
  "and",
  "or",
  "but",
  "for",
  "at",
  "on",
  "in",
  "is",
  "are",
  "was",
  "were",
  "will",
  "would",
  "can",
  "could",
  "has",
  "have",
  "had",
  "not",
]);
type Word = Readonly<{ start: number; end: number; lower: string }>;

const PROTECTED_PHRASES =
  /\b(?:in order to|as soon as|as a result of|for the purpose of|because of|due to|even though|so that|come up with|take(?:s|n)? into account|look(?:s|ed|ing)? after|a(?:n)? (?:[a-z]+-)?(?:hundred|thousand) and|(?:one|two|three|four|five|six|seven|eight|nine) (?:hundred|thousand) and (?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:-[a-z]+)?|(?:(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday),? )?(?:january|february|march|april|may|june|july|august|september|october|november|december) \d{1,2}(?:st|nd|rd|th)?(?:,? \d{4})?)\b/giu;

function protectedRanges(text: string): readonly Readonly<{ start: number; end: number }>[] {
  return Array.from(text.matchAll(PROTECTED_PHRASES), (it) => ({
    start: it.index,
    end: it.index + it[0].length,
  }));
}

function boundaryCost(text: string, words: readonly Word[], index: number): number {
  const previous = words[index - 1]!;
  const next = words[index]!;
  const gap = text.slice(previous.end, next.start);
  // Only split where actual whitespace shows a boundary. Never cut within a
  // word, URL, abbreviation, hyphenated compound or unseparated text.
  if (!/\s/u.test(gap) || /[“‘"([{]\s*$/u.test(gap)) return Infinity;
  if (/[,;:—–]\s*$/u.test(gap)) return -6;
  if (["of", "than"].includes(next.lower)) return Infinity;
  if (
    WEAK_ENDS.has(previous.lower) ||
    CONNECTORS.has(previous.lower) ||
    PREPOSITIONS.has(previous.lower)
  )
    return Infinity;
  if (
    (next.lower === "just" || next.lower === "only") &&
    /^(?:just|only) \w+ (?:days?|weeks?|months?|years?|hours?|minutes?) (?:after|before)\b/iu.test(
      text.slice(next.start, next.start + 75),
    )
  )
    return -4;
  if (CONNECTORS.has(next.lower)) return -3;
  if (PREPOSITIONS.has(next.lower)) return -2;
  if (["and", "but", "yet", "so"].includes(next.lower)) return -1;
  // An unknown boundary is legal but less desirable than a natural pause.
  return 10;
}

/** Returns a deterministic lossless sequence of ranges over the original sentence. */
export function splitMemorizationChunks(source: string): readonly MemorizationChunk[] {
  const noSplit = [{ start: 0, end: source.length, text: source }] as const;
  const text = normalizeEnglishWordSeparators(source);
  const words: Word[] = [];
  for (const match of text.matchAll(
    /[\p{Script=Latin}\d][\p{Script=Latin}\p{Mark}\d]*(?:['’\u2010-][\p{Script=Latin}\p{Mark}\d]+)*/gu,
  )) {
    const raw = match[0];
    words.push({ start: match.index, end: match.index + raw.length, lower: raw.toLowerCase() });
    // A giant pasted block isn't a suitable per-sentence memorization target.
    if (words.length > 600) return noSplit;
  }
  const count = words.length;
  if (count <= SHORT_SENTENCE_WORDS || /\p{Script=Han}/u.test(source)) return noSplit;
  const protectedSpans = protectedRanges(text);
  let spanIndex = 0;
  const candidates = words.map((word, index) => {
    while (protectedSpans[spanIndex] && protectedSpans[spanIndex]!.end <= word.start) spanIndex++;
    const span = protectedSpans[spanIndex];
    if (span && span.start < word.start && word.start < span.end) return Infinity;
    return index ? boundaryCost(text, words, index) : 0;
  });
  const costs = Array<number>(count + 1).fill(Infinity);
  const back = Array<number>(count + 1).fill(-1);
  costs[0] = 0;
  for (let end = MINIMUM_WORDS; end <= count; end++) {
    const boundary = end === count ? 0 : candidates[end]!;
    if (!Number.isFinite(boundary)) continue;
    for (let size = MINIMUM_WORDS; size <= MAXIMUM_WORDS && size <= end; size++) {
      const start = end - size;
      const cost =
        costs[start]! +
        5 +
        0.12 * (size - TARGET_WORDS) ** 2 +
        2 * Math.max(0, size - 14) ** 2 +
        boundary;
      if (cost < costs[end]!) {
        costs[end] = cost;
        back[end] = start;
      }
    }
  }
  if (!Number.isFinite(costs[count])) return noSplit;
  const offsets = [source.length];
  for (let end = count; back[end]! > 0; end = back[end]!) offsets.push(words[back[end]!]!.start);
  offsets.push(0);
  offsets.reverse();
  return offsets.slice(1).map((end, index) => {
    const start = offsets[index]!;
    return { start, end, text: source.slice(start, end) };
  });
}

export function memorizationChunks(resource: LearningResource, sentence: LearningSentence) {
  // Manual source inference labels the whole note Chinese if its title or a
  // neighboring cue contains Han. Allow unambiguously English cues there too.
  const englishCue =
    /^en(?:glish|[-_]|$)/iu.test(resource.language) ||
    (/^zh(?:[-_]|$)/iu.test(resource.language) &&
      (sentence.text.match(/\b(?:the|and|you|your|that|this|were|have|without|from)\b/giu) ?? [])
        .length >= 3);
  if (
    (resource.mediaKind !== undefined && resource.mediaKind !== "text") ||
    resource.mediaUri ||
    sentence.sourceAudioUri ||
    sentence.startMs !== null ||
    sentence.endMs !== null ||
    !englishCue
  )
    return [{ start: 0, end: sentence.text.length, text: sentence.text }];
  return splitMemorizationChunks(sentence.text);
}

function signature(text: string) {
  // Includes exact whitespace, unlike the normalized vocabulary fingerprint.
  let hash = 2166136261;
  for (let index = 0; index < text.length; index++)
    hash = Math.imul(hash ^ text.charCodeAt(index), 16777619);
  return `v1:${text.length}:${hash >>> 0}`;
}

export function memorizationCursor(sentence: LearningSentence, start: number): MemorizationCursor {
  return {
    resourceId: sentence.resourceId,
    sentenceId: sentence.id,
    signature: signature(sentence.text),
    start,
  };
}

export function resolveMemorizationChunk(
  chunks: readonly MemorizationChunk[],
  sentence: LearningSentence,
  cursor: MemorizationCursor | undefined,
): number {
  if (
    !cursor ||
    cursor.resourceId !== sentence.resourceId ||
    cursor.sentenceId !== sentence.id ||
    cursor.signature !== signature(sentence.text)
  )
    return 0;
  return Math.max(
    0,
    chunks.findIndex(({ start }) => start === cursor.start),
  );
}

export function sliceMemorizationRoles(
  roles: readonly SentenceComponent[],
  chunk: MemorizationChunk,
): readonly SentenceComponent[] {
  let cursor = 0;
  return roles.flatMap(({ text, role }) => {
    const start = Math.max(0, chunk.start - cursor);
    const end = Math.min(text.length, chunk.end - cursor);
    cursor += text.length;
    return start < end ? [{ text: text.slice(start, end), role }] : [];
  });
}

export function adjacentMemorizationStep(
  resource: LearningResource,
  sentences: readonly LearningSentence[],
  sentence: LearningSentence,
  chunks: readonly MemorizationChunk[],
  index: number,
  offset: -1 | 1,
  showFullSentence: boolean,
  present: (cue: LearningSentence) => LearningSentence = (cue) => cue,
): Readonly<{ sentence: LearningSentence; chunk: MemorizationChunk | null }> | null {
  const localChunk = !showFullSentence && chunks.length > 1 ? chunks[index + offset] : undefined;
  if (localChunk) return { sentence, chunk: localChunk };
  const current = sentences.findIndex(({ id }) => id === sentence.id);
  if (current < 0) return null;
  const next = sentences[current + offset];
  if (!next) return null;
  const nextChunks = memorizationChunks(resource, present(next));
  const chunk =
    nextChunks.length > 1
      ? (nextChunks[!showFullSentence && offset < 0 ? nextChunks.length - 1 : 0] ?? null)
      : null;
  return { sentence: next, chunk };
}

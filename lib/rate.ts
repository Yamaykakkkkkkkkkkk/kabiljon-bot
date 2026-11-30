// Heuristic joke scorer. Pure and deterministic: same input, same score.
// No network calls, so scoring works with zero external services.

import { createHash } from 'node:crypto';

export interface ScoreResult {
  score: number;
  factors: Record<string, number>;
}

const MEME_STEMS = [
  'коч',
  'койчу',
  'братан',
  'голда',
  'дада',
  'баня',
  'кабилжон',
  'комару',
  'банан',
  'манчкин',
  'хомяк',
  'фонк',
];

const PUNCH_MARKERS = ['зато', 'типа', 'а он', 'в итоге', 'однако', 'правда', 'вместо'];

const MISHEARD_PAIRS: Array<[string[], string[]]> = [
  [['койчу', 'коч'], ['перестань', 'хватит', 'стой', 'замолчи']],
  [['дада'], ['голда', 'голд', 'валюта']],
];

const EMOJI_OR_PUNCT = /[^\p{L}\p{N}]+/gu;
const LETTER = /\p{L}/u;
const UPPER = /\p{Lu}/gu;

export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(EMOJI_OR_PUNCT, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function tokenize(text: string): string[] {
  const normalized = normalizeText(text);
  return normalized ? normalized.split(' ') : [];
}

// Hash is used as a Firestore document id, so it must be stable across versions.
export function jokeHash(text: string): string {
  return createHash('sha1').update(normalizeText(text)).digest('hex').slice(0, 24);
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const token of a) if (b.has(token)) shared += 1;
  return shared / (a.size + b.size - shared);
}

function countMemeHits(tokens: string[]): number {
  let hits = 0;
  for (const stem of MEME_STEMS) {
    if (tokens.some((token) => token.startsWith(stem))) hits += 1;
  }
  return hits;
}

function countPunchMarkers(text: string): number {
  const lower = text.toLowerCase();
  return PUNCH_MARKERS.filter((marker) => lower.includes(marker)).length;
}

function hasMisheardPayoff(text: string): boolean {
  const lower = text.toLowerCase();
  return MISHEARD_PAIRS.some(([cues, payoffs]) => {
    const hasCue = cues.some((cue) => lower.includes(cue));
    const hasPayoff = payoffs.some((payoff) => lower.includes(payoff));
    return hasCue && hasPayoff;
  });
}

function capsRatio(text: string): number {
  const letters = text.match(LETTER);
  if (!letters) return 0;
  let upper = 0;
  for (const char of text) if (UPPER.test(char)) upper += 1;
  const total = [...text].filter((char) => LETTER.test(char)).length;
  return total === 0 ? 0 : upper / total;
}

function maxTokenRepeats(tokens: string[]): number {
  const counts = new Map<string, number>();
  let max = 0;
  for (const token of tokens) {
    const next = (counts.get(token) ?? 0) + 1;
    counts.set(token, next);
    if (next > max) max = next;
  }
  return max;
}

export function estimateScore(text: string, history: string[] = []): ScoreResult {
  const factors: Record<string, number> = {};
  const trimmed = text.trim();

  if ([...trimmed].length < 3) return { score: 0, factors: { tooShort: 1 } };

  const tokens = tokenize(trimmed);
  const lower = trimmed.toLowerCase();
  let total = 40;

  // Length: a punchline needs room, but not a wall of text.
  const length = [...trimmed].length;
  if (length >= 40 && length <= 280) {
    total += 12;
    factors.length = 12;
  } else if (length < 20) {
    total -= 12;
    factors.length = -12;
  } else if (length > 280) {
    total -= 8;
    factors.length = -8;
  } else {
    total -= 4;
    factors.length = -4;
  }

  // Meme awareness is the biggest lever.
  const memeHits = countMemeHits(tokens);
  if (memeHits > 0) {
    const bonus = Math.min(25, memeHits * 8);
    total += bonus;
    factors.memes = bonus;
  }

  const punch = countPunchMarkers(trimmed);
  if (punch > 0) {
    const bonus = Math.min(15, punch * 6);
    total += bonus;
    factors.punch = bonus;
  }

  if (hasMisheardPayoff(trimmed)) {
    total += 20;
    factors.misheard = 20;
  }

  // Novelty: reward fresh wording, punish re-telling the same joke.
  if (history.length === 0) {
    total += 8;
    factors.novelty = 8;
  } else {
    const current = new Set(tokens);
    let best = 0;
    for (const previous of history) best = Math.max(best, jaccard(current, new Set(tokenize(previous))));
    if (best < 0.6) {
      total += 10;
      factors.novelty = 10;
    } else if (best > 0.85) {
      total -= 10;
      factors.novelty = -10;
    }
  }

  // Spam filters.
  let spam = 0;
  if (capsRatio(trimmed) > 0.6 && length > 8) spam -= 15;
  if (maxTokenRepeats(tokens) >= 3) spam -= 15;
  if (/https?:\/\/|t\.me\/|@\w{3,}/i.test(trimmed)) spam -= 10;
  if (/(.)\1{3,}/u.test(trimmed)) spam -= 10;
  if (spam < 0) {
    total += spam;
    factors.spam = spam;
  }

  // A question mark alone is not a joke, but a real setup usually ends with punctuation.
  if (lower.includes('?') && length > 40) {
    total += 4;
    factors.setup = 4;
  }

  const score = Math.max(0, Math.min(100, Math.round(total)));
  return { score, factors };
}

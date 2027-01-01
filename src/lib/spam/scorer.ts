/**
 * ADR-002 heuristic scoring — pure functions, table-driven tests. Every
 * submission is STORED regardless of score (scores are never silently dropped).
 * LLM scoring (OPENROUTER_API_KEY) is a gated code path, default off (D3).
 */

export const SPAM_THRESHOLDS = {
  HONEYPOT_SCORE: 100,
  URL_COUNT_MIN: 3,
  URL_PENALTY: 40,
  GIBBERISH_RATIO_MIN: 0.6,
  GIBBERISH_PENALTY: 30,
  VELOCITY_COUNT_MIN: 3,
  VELOCITY_PENALTY: 30,
  DELIVERY_BLOCK_MIN: 70,
} as const;

export interface SpamInput {
  honeypotValue: string;
  texts: string[];
  velocityCount10Min: number;
}

export interface SpamResult {
  score: number;
  flags: string[];
}

export function scoreSubmission(input: SpamInput): SpamResult {
  if (input.honeypotValue.trim().length > 0) {
    return { score: SPAM_THRESHOLDS.HONEYPOT_SCORE, flags: ['honeypot'] };
  }
  const text = input.texts.join(' ');
  let score = 0;
  const flags: string[] = [];
  if (countUrls(text) >= SPAM_THRESHOLDS.URL_COUNT_MIN) {
    flags.push('url-heavy');
    score += SPAM_THRESHOLDS.URL_PENALTY;
  }
  if (gibberishRatio(text) >= SPAM_THRESHOLDS.GIBBERISH_RATIO_MIN) {
    flags.push('gibberish');
    score += SPAM_THRESHOLDS.GIBBERISH_PENALTY;
  }
  if (input.velocityCount10Min > SPAM_THRESHOLDS.VELOCITY_COUNT_MIN) {
    flags.push('velocity');
    score += SPAM_THRESHOLDS.VELOCITY_PENALTY;
  }
  return { score: Math.min(100, score), flags };
}

export function countUrls(text: string): number {
  return (text.match(/https?:\/\/\S+/gi) ?? []).length;
}

const URL_PATTERN = /https?:\/\/\S+/gi;

export function gibberishRatio(text: string): number {
  const words = text.toLowerCase().split(/\s+/).filter((w) => /^[a-z]{4,}$/.test(w));
  if (words.length === 0) return 0;
  const junk = words.filter(isGibberishToken).length;
  return junk / words.length;
}

function isGibberishToken(word: string): boolean {
  if (/(.)\1{3,}/.test(word)) return true; // long same-char runs: asdfaaa
  if (!/[aeiouy]/.test(word)) return true; // no vowels at all
  const vowelRatio = (word.match(/[aeiouy]/g) ?? []).length / word.length;
  return vowelRatio < 0.15 || vowelRatio > 0.8; // extreme distributions
}

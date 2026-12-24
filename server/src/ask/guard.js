// Grounding guard: the last line of defence against made-up stats.
// Whatever the LLM writes, we check it against the facts it was given:
//  1. every number in the answer must appear in the facts, and
//  2. it may not name a player who is not in the facts.
// If either check fails, the answer is thrown away (never shown to fans).
import { SQUADS } from '../sim/teams.js';

const NUMBER_WORDS = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20,
};

// All numbers in a text, as numbers ("3.0" and "3" are the same; "two" counts as 2).
// "FOUR" / "SIX" in capitals are cricket shots, not counts, so they're left alone.
export function extractNumbers(text) {
  const words = text.replace(/\b[a-z]+\b/g, (w) => (w in NUMBER_WORDS ? String(NUMBER_WORDS[w]) : w));
  const found = words.replace(/,(?=\d{3}\b)/g, '').match(/\d+(?:\.\d+)?/g) ?? [];
  return found.map(Number);
}

export function numbersAreGrounded(answer, factsText) {
  const allowed = new Set(extractNumbers(factsText));
  const bad = extractNumbers(answer).filter((n) => !allowed.has(n));
  return { ok: bad.length === 0, bad };
}

const ALL_PLAYERS = Object.values(SQUADS).flat();

// Players named in `text` that are not in `allowedNames`. Checks full names,
// and surnames unless an allowed player shares that surname.
export function unknownPlayers(text, allowedNames) {
  const allowed = new Set(allowedNames);
  const allowedSurnames = new Set([...allowed].map((n) => n.split(' ').at(-1)));
  const lower = text.toLowerCase();
  // Remove every full name first, so "Kabir Rao" doesn't also count as a bare "Rao".
  const rest = ALL_PLAYERS.reduce((t, name) => t.split(name.toLowerCase()).join(' '), lower);
  return ALL_PLAYERS.filter((name) => {
    if (allowed.has(name)) return false;
    if (lower.includes(name.toLowerCase())) return true;
    const surname = name.split(' ').at(-1);
    return !allowedSurnames.has(surname) && new RegExp(`\\b${surname.toLowerCase()}\\b`).test(rest);
  });
}

export function checkGrounded(answer, factsText, allowedNames) {
  const numbers = numbersAreGrounded(answer, factsText);
  const strangers = unknownPlayers(answer, allowedNames);
  return { ok: numbers.ok && strangers.length === 0, badNumbers: numbers.bad, unknownPlayers: strangers };
}

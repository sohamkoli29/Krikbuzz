// Chat moderation, layer 1: a fast local blocklist (microseconds, no network).
// Day 24 adds layer 2: an LLM check with a timeout, behind this same
// moderate(text) function, so the chat route doesn't change.
//
// Matching works on whole words after normalising the text, so common tricks
// ("F.u.c.k", "fuuuck", "sh1t") are caught but innocent words that merely
// contain a bad word ("Scunthorpe", "assassin", "class") are not.

const BLOCKED_WORDS = [
  // English abuse
  'fuck', 'fucker', 'fucking', 'motherfucker', 'shit', 'bitch', 'bastard', 'asshole', 'cunt',
  'dick', 'dickhead', 'slut', 'whore', 'retard', 'faggot', 'nigger', 'nigga',
  // Hindi / Hinglish abuse common in cricket chats
  'chutiya', 'chutiye', 'madarchod', 'behenchod', 'bhenchod', 'bhosdike', 'bhosdi', 'gandu',
  'randi', 'harami', 'lavde', 'lode', 'lodu', 'kutta', 'kamina', 'mc', 'bc',
];

// Abusive phrases (checked on the normalised, space-joined text).
const BLOCKED_PHRASES = ['kill you', 'kill yourself', 'go die', 'kys'];

const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i' };

function normaliseWord(word) {
  return word
    .toLowerCase()
    .replace(/[013457@$!]/g, (c) => LEET[c])
    .replace(/[^a-z]/g, '')
    .replace(/(.)\1{2,}/g, '$1$1'); // "fuuuuck" -> "fuuck"
}

// "f.u.c.k" or "f u c k" -> one word, when every piece is a single letter.
function joinSpelledOut(tokens) {
  const out = [];
  let run = '';
  for (const t of tokens) {
    if (t.length === 1) run += t;
    else {
      if (run) out.push(run);
      run = '';
      out.push(t);
    }
  }
  if (run) out.push(run);
  return out;
}

const blocked = new Set(BLOCKED_WORDS);

function wordVariants(w) {
  // also try with doubled letters squeezed to one ("fuuck" -> "fuck")
  return [w, w.replace(/(.)\1+/g, '$1')];
}

export function checkBlocklist(text) {
  const rawTokens = text.split(/[\s.,_\-*]+/).map(normaliseWord).filter(Boolean);
  const tokens = joinSpelledOut(rawTokens);
  for (const t of tokens) {
    if (wordVariants(t).some((v) => blocked.has(v))) return { allowed: false, reason: 'abusive language' };
  }
  const joined = ` ${tokens.join(' ')} `;
  for (const phrase of BLOCKED_PHRASES) {
    if (joined.includes(` ${phrase} `)) return { allowed: false, reason: 'abusive language' };
  }
  return { allowed: true };
}

// The one entry point the chat route calls. Async on purpose: the LLM layer
// added on day 24 is a network call.
export async function moderate(text) {
  return checkBlocklist(text);
}

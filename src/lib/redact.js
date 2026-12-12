// Strips anything that looks like a credential or a card number from guide text
// before it is written to Confluence. The agent is also told never to ask for these;
// this is the second line of defence.

const REPLACEMENT = '[removed]';

function luhnValid(digits) {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Each rule: [regex, replacer]. Order matters: specific formats first.
const RULES = [
  // PEM private keys
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, () => REPLACEMENT],
  // Atlassian API tokens
  [/\bATATT[A-Za-z0-9_\-=]{20,}/g, () => REPLACEMENT],
  // AWS access key IDs
  [/\b(AKIA|ASIA)[0-9A-Z]{16}\b/g, () => REPLACEMENT],
  // GitHub tokens
  [/\bgh[pousr]_[A-Za-z0-9]{30,}\b/g, () => REPLACEMENT],
  [/\bgithub_pat_[A-Za-z0-9_]{30,}\b/g, () => REPLACEMENT],
  // Slack tokens
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g, () => REPLACEMENT],
  // Stripe-style secret keys
  [/\b(sk|rk)_(live|test)_[A-Za-z0-9]{16,}\b/g, () => REPLACEMENT],
  // JSON Web Tokens
  [/\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, () => REPLACEMENT],
  // Bearer / Basic auth headers
  [/\b(bearer|basic)\s+[A-Za-z0-9\-._~+/]{16,}=*/gi, (m, scheme) => `${scheme} ${REPLACEMENT}`],
  // URLs with a password in them: https://user:pass@host
  [/\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+):[^\s@/]+@/gi, (m, prefix) => `${prefix}:${REPLACEMENT}@`],
  // "password: x", "api key = x", "the PIN is 1234"
  [
    /\b(password|passwd|pwd|passcode|pass phrase|passphrase|pin|secret|api[ _-]?key|access[ _-]?key|secret[ _-]?key|client[ _-]?secret|token|auth[ _-]?code|otp)\b(\s*(?:[:=]|\bis\b|\bwas\b)\s*)("[^"]+"|'[^']+'|\S+)/gi,
    (m, word, sep, value) => {
      // Always remove after password words. After weaker words ("token is stored in Vault"),
      // only remove values that look like a credential: quoted, or containing digits or symbols.
      const strongWord = /^(password|passwd|pwd|passcode|pass phrase|passphrase)$/i.test(word);
      const looksSecret = /^["']/.test(value) || /[0-9]/.test(value) || (/[^A-Za-z.,;:!?]/.test(value) && value.length >= 6);
      return strongWord || looksSecret ? `${word}${sep}${REPLACEMENT}` : m;
    },
  ],
  // Card numbers: 13 to 19 digits, optionally split by spaces or dashes, that pass the Luhn check
  [
    /\b(?:\d[ -]?){12,18}\d\b/g,
    (m) => {
      const digits = m.replace(/[ -]/g, '');
      return digits.length >= 13 && digits.length <= 19 && luhnValid(digits) ? REPLACEMENT : m;
    },
  ],
  // Long random-looking strings (40+ chars mixing letters and digits), except UUIDs
  [
    /\b[A-Za-z0-9+/_-]{40,}={0,2}/g,
    (m) => (UUID_RE.test(m) || !/[0-9]/.test(m) || !/[A-Za-z]/.test(m) ? m : REPLACEMENT),
  ],
];

/** Returns { text, count } where count is how many items were removed. */
export function redactSecrets(input) {
  let text = String(input ?? '');
  let count = 0;
  for (const [regex, replacer] of RULES) {
    text = text.replace(regex, (...args) => {
      const replaced = replacer(...args);
      if (replaced !== args[0]) count += 1;
      return replaced;
    });
  }
  return { text, count };
}

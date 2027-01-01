'use strict';
// Log redaction, a plain-JS port of sdks/node/src/redact-presets.ts (strict preset; keep the two aligned): key names at any
// depth, built-in secret value patterns (JWE, JWT, Bearer, ...), `redact.keys`, `redact.register`, and `scrubPreview`.
const REDACTED = '[redacted]';
const SECRET_KEY = /(?:^|[._-])(?:authorization|cookie|set-cookie|password|passwd|pwd|secret|token|api[-_]?key|session|sid|credential|private[-_]?key)(?:$|[._-])/i;
const STRICT_KEY = /email|phone|token|secret|cookie|authorization|passw|api[-_]?key|bearer|session/i;
// counters and kinds, not secrets; `session.id` is the SDK's own session id
const NOT_SECRET = /^gen_ai\.|^session\.id$|(?:^|[._])(?:tokens|token_count|token_type)$/i;
const snake = (k) => k.replace(/([a-z0-9])([A-Z])/g, '$1_$2');
const strictKey = (k) => !NOT_SECRET.test(k) && (STRICT_KEY.test(k) || SECRET_KEY.test(snake(k)));

const DEFAULT_RULES = [
  /\beyJ[\w-]+\.[\w-]*\.[\w-]+\.[\w-]+\.[\w-]+/g,
  /\beyJ[\w-]+\.[\w-]+\.[\w-]+/g,
  /\bBearer\s+[\w~+/.=-]{8,}/gi,
  /MC4CAQAwBQYDK2VwBCIEI[A-Za-z0-9+/]{22,}={0,2}/g,
  /\b\d{1,10}\|[A-Za-z0-9]{40,}\b/g,
];
const RULE_NAMES = ['jwe', 'jwt', 'bearer', 'ed25519-key', 'api-token'];
const rules = [...DEFAULT_RULES];
const extraKeys = [];

/** A `redact.keys` entry: a name (any dotted segment, case ignored) or a pattern tested against the whole key. */
function keyMatcher(keys) {
  if (!keys || !keys.length) return undefined;
  const names = new Set();
  const res = [];
  for (const x of keys) {
    if (typeof x === 'string') names.add(x.trim().toLowerCase());
    else if (x instanceof RegExp) res.push(new RegExp(x.source, x.flags.replace(/[gy]/g, '')));
  }
  names.delete('');
  return (k) => k.toLowerCase().split('.').some((s) => names.has(s)) || res.some((r) => r.test(k));
}

function scrubRegistered(k, v) {
  for (const r of rules) {
    try {
      if (typeof r === 'function') { const n = r(k, v); if (n !== undefined) v = String(n); } else { r.lastIndex = 0; v = v.replace(r, REDACTED); }
    } catch (_) { /* a broken rule is skipped */ }
  }
  return v;
}

const listedKey = (k) => extraKeys.some((m) => m(k));
/** The strict hook for one field: listed keys mask any value, otherwise only strings are touched. */
function hook(k, v) {
  if (listedKey(k)) return REDACTED;
  if (typeof v !== 'string') return v;
  if (strictKey(k)) return REDACTED;
  return scrubRegistered(k, v);
}

/** JSON of a nested value with every field redacted by its own key name (any depth). */
function stringifyRedacted(v) {
  return JSON.stringify(v, (k, x) => (k === '' ? x : hook(k, x)));
}

/** Redact a log record in place: attrs by key, the body under `log.body`. */
function redactRecord(msg, attrs) {
  for (const k of Object.keys(attrs)) attrs[k] = hook(k, attrs[k]);
  return [hook('log.body', msg), attrs];
}

const redact = {
  /** `redact.register(/pattern/ | (key, value) => value)`: a value rule (matches become `[redacted]`); returns the undo. */
  register(rule) {
    const r = rule instanceof RegExp ? (rule.global ? rule : new RegExp(rule.source, `${rule.flags}g`)) : rule;
    rules.push(r);
    return () => { const i = rules.indexOf(r); if (i >= 0) rules.splice(i, 1); };
  },
  /** `redact.keys(/^x-internal-/)` or `redact.keys(['stripeSecret'])`: mask these keys (any value, any depth); returns the undo. */
  keys(keys) {
    const m = keyMatcher(Array.isArray(keys) ? keys : [keys]);
    if (!m) return () => {};
    extraKeys.push(m);
    return () => { const i = extraKeys.indexOf(m); if (i >= 0) extraKeys.splice(i, 1); };
  },
  /** The registered rules after the built-in ones (copy). */
  rules: () => rules.slice(DEFAULT_RULES.length),
};

/** Which rule masked `key`: `redactKeys`, `strict:key`, `value:<jwe|jwt|bearer|ed25519-key|api-token|registered>`, or `hook`. */
function explain(key, before) {
  if (listedKey(key)) return 'redactKeys';
  if (typeof before !== 'string') return 'hook';
  if (strictKey(key)) return 'strict:key';
  for (let i = 0; i < rules.length; i++) {
    const r = rules[i];
    try {
      const after = typeof r === 'function' ? (r(key, before) ?? before) : (r.lastIndex = 0, before.replace(r, REDACTED));
      if (after !== before) return `value:${RULE_NAMES[i] || 'registered'}`;
    } catch (_) { /* skipped */ }
  }
  return 'hook';
}

module.exports = { redact, hook, redactRecord, stringifyRedacted, explain, keyMatcher, strictKey, REDACTED };

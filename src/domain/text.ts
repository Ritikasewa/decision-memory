/**
 * Text helpers shared by search (step 3) and the issue matcher (step 4).
 * Plain code, no AI: lower-case, split on non-alphanumerics, drop stop words, map common tech
 * aliases to one name (postgres → postgresql), and drop a plural "s" (payments → payment).
 */

/** Different names for the same thing. Applied before plural stripping. */
const ALIASES: Record<string, string> = {
  postgres: 'postgresql',
  pg: 'postgresql',
  psql: 'postgresql',
  mongo: 'mongodb',
  k8s: 'kubernetes',
  kube: 'kubernetes',
  js: 'javascript',
  ts: 'typescript',
  py: 'python',
  golang: 'go',
  es: 'elasticsearch',
  gcp: 'google-cloud',
  mysql: 'mysql',
  db: 'database',
  dbs: 'database',
  databases: 'database',
  repo: 'repository',
  repos: 'repository',
  infra: 'infrastructure',
  auth: 'authentication',
  config: 'configuration',
};

/** Words that end in "s" but are not plurals. */
const NOT_PLURAL = new Set(
  'kubernetes redis aws jenkins analytics status process access address class business canvas https news series ios macos windows devops sms dns gis css sass less nodejs nextjs vuejs postgres always'.split(' '),
);

const STOP_WORDS = new Set(
  (
    'a an and are as at be been but by can could do does for from had has have how i if in into is it its ' +
    'just may more most must no not of on or our out over shall should so some such than that the their them ' +
    'then there these they this those to too under up use used using via was we were what when where which ' +
    'while who why will with would you your all any also new set get one two per should'
  ).split(' '),
);

/** Turns free text into a list of unique, normalised tokens. Tech names like "oauth2" stay intact. */
export function tokenize(text: string): string[] {
  const tokens = new Set<string>();
  for (const raw of text.toLowerCase().split(/[^a-z0-9]+/)) {
    if (STOP_WORDS.has(raw) || /^\d+$/.test(raw)) continue;
    const word = ALIASES[raw] ?? raw;
    if (word.length < 2) continue;
    tokens.add(ALIASES[word] ? ALIASES[word] : singular(word));
  }
  return [...tokens];
}

function singular(word: string): string {
  if (NOT_PLURAL.has(word) || word.endsWith('is') || word.endsWith('os')) return word;
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss') && !word.endsWith('us')) {
    return word.slice(0, -1);
  }
  return word;
}

/**
 * Words so common in software work that on their own they say nothing about a decision.
 * They still count, but with a small weight, and never make a match "meaningful".
 */
export const GENERIC_WORDS = new Set(
  ('service system team app application data project feature support update issue work task change ' +
    'build add create make need want start setup implement improve fix bug test code new user page ' +
    'process tool platform component module api version release plan using way thing').split(' '),
);

/**
 * Terms a decision explicitly rules out: the words right after "not", "instead of", "rather than",
 * "no longer", "never", "avoid", "don't use"… in its statement. "We use PostgreSQL, not MongoDB" →
 * {mongodb}. Plain text patterns, so it only catches explicit wording.
 */
export function ruledOutTerms(text: string): Set<string> {
  const out = new Set<string>();
  const pattern = /\b(?:not|instead of|rather than|no longer|never|avoid|avoiding|don'?t use|do not use|stop using|drop|replace)\s+((?:[a-z0-9.+#-]+\s*){1,2})/gi;
  for (const m of text.matchAll(pattern)) {
    for (const t of tokenize(m[1])) if (!GENERIC_WORDS.has(t)) out.add(t);
  }
  return out;
}

/** Normalises tags: lower-case, spaces to dashes, unique, max 20 tags of max 40 chars. */
export function normalizeTags(input: string[] | string | undefined): string[] {
  const list = Array.isArray(input) ? input : (input ?? '').split(',');
  const tags = new Set<string>();
  for (const t of list) {
    const tag = String(t).trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9._-]/g, '');
    if (tag) tags.add(tag.slice(0, 40));
  }
  return [...tags].slice(0, 20);
}

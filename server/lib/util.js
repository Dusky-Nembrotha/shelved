export const TYPES = ['film', 'tv', 'book', 'audiobook', 'album', 'track', 'podcast', 'game', 'boardgame']

export const SECTIONS = {
  film: { label: 'Films', singular: 'Film', verb: 'watched' },
  tv: { label: 'TV', singular: 'Show', verb: 'watched' },
  book: { label: 'Books', singular: 'Book', verb: 'read' },
  audiobook: { label: 'Audiobooks', singular: 'Audiobook', verb: 'listened to' },
  album: { label: 'Music', singular: 'Album', verb: 'listened to' },
  track: { label: 'Tracks', singular: 'Track', verb: 'listened to' },
  podcast: { label: 'Podcasts', singular: 'Podcast', verb: 'listened to' },
  game: { label: 'Games', singular: 'Game', verb: 'played' },
  boardgame: { label: 'Board games', singular: 'Board game', verb: 'played' },
}

const ARTICLES = /^(the|a|an|le|la|les|el|los|das|der|die)\s+/i

export function sortTitle(title) {
  return String(title || '').trim().replace(ARTICLES, '').toLowerCase()
}

/** Loose key used to decide "is this the same work?" */
export function matchKey(type, title, year) {
  return [type, normaliseTitle(title), year || ''].join('|')
}

export function normaliseTitle(title) {
  return String(title || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, 'and')
    .replace(/[‘’“”]/g, "'")
    .replace(/\s*[:\-–—]\s*(the\s+)?(complete|extended|special|director'?s|unrated|remastered|deluxe)\b.*$/i, '')
    .replace(/\s*\((19|20)\d{2}\)\s*$/, '')
    .replace(/\s*\[[^\]]*\]\s*/g, ' ')
    /*
     * A trailing series note is the publisher's, not part of the title.
     * "Gardens of the Moon" and "Gardens of the Moon : (Malazan Book of the
     * Fallen 1)" are one book, and treating them as two put the same novel in
     * the library twice — once in the series row and again under "more like
     * this". Only parentheses that look like a series reference are stripped,
     * so "Dawn of the Nugget" and the like are left alone.
     */
    .replace(/\s*[:,-]?\s*\((?=[^)]*(?:\d|\bbook\b|\bvol\b|\bseries\b|#))[^)]*\)\s*$/i, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    // A leading article is an edition's whim, not part of the title: Open
    // Library lists both "A Thousand Splendid Suns" and "Thousand Splendid
    // Suns", and they should not both be offered to you.
    .replace(/^(the|a|an)\s+/, '')
}

/*
 * A title as part of a key: normalised, or as written where normalising
 * leaves nothing. "봄날", "∞" and "[REC]" all normalise to the empty string,
 * so a key built on that alone is one key for every such title. The same
 * string as normaliseTitle for every other title, so keys already stored
 * still match; and still empty for no title, which key builders drop.
 */
export function titleIdent(title) {
  return normaliseTitle(title) || String(title ?? '').trim().toLowerCase()
}

/*
 * A year as sent by a caller: the number, null for none given (including 0,
 * which is how some sources say unknown), or undefined for something that is
 * not a year. Four digits either side of zero: a book can be from 180 and a
 * board game from 2600 BC, but "20211" is a slip and [2021] is not a number.
 */
export function readYear(value) {
  if (value == null || value === '') return null
  const n = typeof value === 'number' ? value
    : typeof value === 'string' && /^\s*-?\d{1,4}\s*$/.test(value) ? Number(value)
      : NaN
  if (!Number.isInteger(n) || Math.abs(n) > 9999) return undefined
  return n || null
}

/** A row id as sent by a caller, a number or its digits; null if it is neither. */
export function readId(value) {
  const n = typeof value === 'number' ? value
    : typeof value === 'string' && /^[1-9]\d*$/.test(value) ? Number(value)
      : NaN
  return Number.isSafeInteger(n) && n > 0 ? n : null
}

export function parseYear(value) {
  if (value == null) return null
  const m = String(value).match(/(18|19|20|21)\d{2}/)
  return m ? Number(m[0]) : null
}

/** Accepts 2024-01-02, 2024/01/02, 02/01/2024, "Jan 02, 2024", ISO timestamps. */
export function parseDate(value) {
  if (!value) return null
  const s = String(value).trim()
  if (!s) return null
  let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/)
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`
  m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/)
  if (m) {
    const [, a, b, y] = m
    // Day-first unless impossible (the user is in the UK).
    const day = Number(a) > 12 ? a : Number(b) > 12 ? b : a
    const month = day === a ? b : a
    return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  }
  const d = new Date(s)
  if (!Number.isNaN(d.valueOf()) && d.getFullYear() > 1800) return d.toISOString().slice(0, 10)
  return null
}

/** Map any source's rating onto our 0.5–5 half-star scale. */
export function parseRating(value, scale = 5) {
  if (value == null || value === '') return null
  const n = Number(String(value).replace(',', '.').replace(/[^0-9.]/g, ''))
  if (!Number.isFinite(n) || n <= 0) return null
  const out = scale === 5 ? n : (n / scale) * 5
  return Math.min(5, Math.max(0.5, Math.round(out * 2) / 2))
}

export function parseRuntime(value) {
  if (!value) return null
  const s = String(value).trim()
  let m = s.match(/^(\d+)\s*(?:hrs?|hours?|h)\s*(?:and\s*)?(\d+)?\s*(?:mins?|minutes?|m)?/i)
  if (m) return Number(m[1]) * 60 + Number(m[2] || 0)
  m = s.match(/^(\d+)\s*(?:mins?|minutes?|m)\b/i)
  if (m) return Number(m[1])
  m = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/)
  if (m) return Number(m[1]) * 60 + Number(m[2])
  const n = Number(s.replace(/[^0-9]/g, ''))
  return Number.isFinite(n) && n > 0 ? n : null
}

export function splitPeople(value) {
  if (!value) return []
  return String(value)
    .split(/,|;|\band\b|\&|\//i)
    .map((s) => s.trim())
    .filter((s) => s && s.length < 80)
}

export function decade(year) {
  return year ? `${Math.floor(year / 10) * 10}s` : null
}

export function slugify(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'list'
}

export function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n))
}

export function uniqueBy(items, keyFn) {
  const seen = new Set()
  const out = []
  for (const item of items) {
    const k = keyFn(item)
    if (seen.has(k)) continue
    seen.add(k)
    out.push(item)
  }
  return out
}

/*
 * Today's date where the machine is, not at Greenwich. toISOString() is UTC,
 * which in British Summer Time is an hour behind — so a film finished at
 * half past midnight was being logged against yesterday.
 */
export function today() {
  return localDate(new Date())
}

export function localDate(d) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/* ------------------------------------------------------------------ genres */

// Providers disagree about case and naming ("drama" / "Drama", "sci-fi" /
// "Science Fiction"). Canonicalise on write so one genre is one genre — the
// filter chips and the taste profile both depend on it.
const GENRE_SYNONYMS = {
  'sci fi': 'Science Fiction',
  'scifi': 'Science Fiction',
  'science-fiction': 'Science Fiction',
  'sciencefiction': 'Science Fiction',
  'rom com': 'Romantic Comedy',
  'romcom': 'Romantic Comedy',
  'docu': 'Documentary',
  'documentary film': 'Documentary',
  'biographical film': 'Biography',
  'biographical': 'Biography',
  'biopic': 'Biography',
  'tv movie': 'TV Movie',
  'hip hop': 'Hip-Hop',
  'hiphop': 'Hip-Hop',
  'rnb': 'R&B',
  'r b': 'R&B',
  'singer songwriter': 'Singer-Songwriter',
  'non fiction': 'Non-Fiction',
  'nonfiction': 'Non-Fiction',
  'ya': 'Young Adult',
  'lgbtq related': 'LGBTQ+',
  'lgbt': 'LGBTQ+',
  'children s literature': "Children's Literature",
  'film noir': 'Film Noir',
  'neo noir': 'Neo-Noir',
  'coming of age': 'Coming of Age',
  'psychological thriller film': 'Psychological Thriller',
  'action adventure game': 'Action-Adventure',
  'drama film': 'Drama',
  'comedy film': 'Comedy',
  'horror film': 'Horror',
  'thriller film': 'Thriller',
  'mystery film': 'Mystery',
  'war film': 'War',
  'crime film': 'Crime',
  'historical film': 'History',
  'historical drama': 'Historical Drama',
}

const SMALL_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'in', 'of', 'on', 'or', 'the', 'to', 'with'])

export function canonicalGenre(raw) {
  let g = String(raw || '').trim().replace(/\s+/g, ' ')
  if (!g || g.length > 40) return null
  const key = g.toLowerCase().replace(/[^a-z0-9+&]+/g, ' ').trim()
  if (GENRE_SYNONYMS[key]) return GENRE_SYNONYMS[key]
  // Already mixed case from a careful source (e.g. "Film-Noir"): keep it.
  if (/[a-z]/.test(g) && /[A-Z]/.test(g) && !/^[a-z]/.test(g)) return g
  return g
    .toLowerCase()
    .split(' ')
    .map((word, i) => {
      if (i > 0 && SMALL_WORDS.has(word)) return word
      return word.replace(/^[a-z\u00e0-\u00ff]/, (c) => c.toUpperCase())
    })
    .join(' ')
    .replace(/\b(Tv|Bbc|Hbo|Us|Uk|Lgbtq)\b/g, (m) => m.toUpperCase())
}

export function canonicalGenres(list) {
  const out = []
  const seen = new Set()
  for (const raw of list || []) {
    const g = canonicalGenre(raw)
    if (!g) continue
    const key = g.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(g)
  }
  return out
}


/**
 * Plain text from a description that may carry markup.
 *
 * Open Library stores descriptions as publishers supply them, which often
 * means HTML — "<b>'Delightfully twisted'</b><br /><br />" and so on. Those
 * tags were being rendered as literal text in the synopsis.
 *
 * Paragraph breaks are kept as blank lines, because a synopsis without them
 * is a wall.
 */
export function plainText(value) {
  if (!value) return null
  const text = String(value)
    // Block-level markup becomes a line break before the tags are stripped.
    .replace(/<\s*br\s*\/?\s*>/gi, '\n')
    .replace(/<\/\s*(p|div|li|h[1-6])\s*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    // The handful of entities that actually turn up.
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  return text || null
}

/*
 * The year a note carries, where it has one: the year field, or failing
 * that a year written into the title — "Dune (1984)" — which normalising
 * strips and which would otherwise let the note pass for any Dune at all.
 */
export function noteYear(r) {
  // A number, whatever arrived: "2021" from a query string is 2021. What is
  // not a year is no year; the routes that store one refuse it before here.
  const year = readYear(r?.year)
  if (year) return year
  const m = /\((19|20)\d{2}\)\s*$/.exec(String(r?.title ?? ''))
  return m ? Number(m[0].slice(1, 5)) : null
}

/* Exact year 0, a year off (or unknown target) 1, no year 2: the ranking every note lookup uses. */
export function nearYear(y, want) {
  if (y == null || y === '') return 2
  if (want == null || want === '') return 1
  return Number(y) === Number(want) ? 0 : 1
}

/**
 * Whether two years could be the same release.
 *
 * Both known and within a year of each other: yes. One unknown: yes, because
 * a bare title is what someone types when noting a recommendation, and a work
 * without a year predates the field. Both known and apart: no — the 2021
 * Dune is not the 1984 one, and nothing else about the two tells them apart.
 */
export function yearsAgree(a, b) {
  const x = a ? Number(a) : null
  const y = b ? Number(b) : null
  if (!x || !y) return true
  return Math.abs(x - y) <= 1
}

/*
 * A title as a map key: the normalised form, or, where that is nothing, the
 * exact title marked so it cannot collide with a real normalised one. The
 * lookup-table counterpart of sameTitle.
 */
export function titleKey(title) {
  const norm = normaliseTitle(title)
  return norm || `=${String(title ?? '').trim().toLowerCase()}`
}

/*
 * Two titles that are the same title. Normalised, so that "Mr. Brightside"
 * and "Mr Brightside" agree — unless normalising leaves nothing, as it does
 * for "雪", "∞" or "(-_-)", in which case every such title would agree with
 * every other, and the exact title is compared instead. The same rule as
 * works.js takes for the library.
 */
export function sameTitle(a, b) {
  const x = normaliseTitle(a)
  const y = normaliseTitle(b)
  if (x && y) return x === y
  return String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase()
}

import { all, get, run, json } from './db.js'
import { normaliseTitle, sortTitle, uniqueBy, canonicalGenres, noteYear, sameTitle } from './util.js'

const ID_FIELDS = ['tmdb_id', 'imdb_id', 'isbn', 'olid', 'asin', 'spotify_id', 'mbid', 'itunes_id']

export function hydrate(work) {
  if (!work) return work
  return {
    ...work,
    creators: json(work.creators, []),
    genres: json(work.genres, []),
    metadata: json(work.metadata, {}),
    liked: Boolean(work.liked),
  }
}

/** Audiobooks and books of the same title are the same work, found alike. */
export function findWork({ type: rawType, title, year, ...ids }) {
  const type = rawType === 'audiobook' ? 'book' : rawType
  for (const field of ID_FIELDS) {
    // The same test the insert uses: an id of 0 is stored, so it is looked up.
    if (ids[field] != null && ids[field] !== '') {
      const row = get(`SELECT * FROM works WHERE type = ? AND ${field} = ?`, type, String(ids[field]))
      if (row) return hydrate(row)
    }
  }
  if (!title) return undefined

  const norm = normaliseTitle(title)
  /*
   * sort_title is here for its lower-casing, which SQLite's lower() only does
   * for ASCII. But it also drops foreign articles, "die" among them, so what
   * it finds has to be the same title too: "Die Hard" is not "Hard".
   */
  const candidates = all(
    `SELECT * FROM works WHERE type = ? AND (lower(title) = ? OR sort_title = ?)`,
    type,
    String(title).toLowerCase(),
    sortTitle(title),
  ).filter((w) => sameTitle(w.title, title))
  let pool = candidates
  /*
   * A title of nothing but punctuation or a non-Latin script normalises to
   * the empty string — "봄날", "∞", "(-_-)" all do. Matching on that would
   * make every such title the same title, so the normalised lookup is
   * skipped rather than allowed to merge them.
   */
  if (norm) {
    /*
     * Add the normalised matches — "Mr. Brightside" and "Mr Brightside" are
     * one song — rather than consult them only when the literal title found
     * nothing: "Dune" (1984) found literally must not hide "Dune (2021)",
     * which only the normalised form reaches, from a 2021 lookup. The exact
     * matches stay first, so an undated lookup still prefers them. It reads
     * the stored norm_title through its index rather than normalising every
     * title in the type, which was a full scan per lookup: fine for a
     * thousand films, a quarter of an hour for a six-thousand-track playlist.
     * See the works.norm_title migration.
     */
    const seen = new Set(pool.map((w) => w.id))
    for (const w of all('SELECT * FROM works WHERE type = ? AND norm_title = ?', type, norm)) {
      if (!seen.has(w.id)) pool = [...pool, w]
    }
  }
  if (!pool.length) return undefined

  /*
   * Two bands with a song called "Intro" in the same year become one work
   * here, credited to both, because matching ignores the artist. Filtering
   * the pool by artist is the obvious fix and does not work: works_match_idx
   * is UNIQUE on (type, lower(title), year), so refusing the match only
   * turns a quiet merge into an insert that fails. Doing it properly means
   * putting the artist into that index, which is a schema change for every
   * media type and wants its own go. Eighteen of six thousand playlist
   * tracks landed this way.
   */

  // The year as either side states it, in the field or in the title: an
  // imported "Dune (1984)" with an empty year is a 1984 lookup, and a stored
  // "Dune (1984)" with an empty year field is not undated — treating it so
  // is how a 2021 viewing would land on it and fill its year with 2021.
  const want = noteYear({ title, year })
  if (want) {
    const stored = (w) => noteYear(w)
    const exact = pool.find((w) => stored(w) === want)
    if (exact) return hydrate(exact)
    const near = pool.find((w) => stored(w) != null && Math.abs(stored(w) - want) <= 1)
    if (near) return hydrate(near)
    const undated = pool.find((w) => stored(w) == null)
    if (undated) return hydrate(undated)
    return undefined
  }
  return hydrate(pool[0])
}

function mergeCreators(existing, incoming) {
  return uniqueBy([...(existing || []), ...(incoming || [])], (c) => `${c.role || ''}|${(c.name || '').toLowerCase()}`)
    .filter((c) => c.name)
    .slice(0, 40)
}

/**
 * Insert or enrich a work. Existing non-empty fields win over blank incoming
 * ones, so a thin CSV import never erases good API metadata.
 *
 * With `id`, the record is that one and no title lookup is made: a note's
 * linked work is filled in from the pick (its missing year above all) rather
 * than found again by a title that may now resolve elsewhere. Callers must
 * have checked the record still fits what they are logging.
 */
export function upsertWork(input) {
  /*
   * Audiobooks are books. An audiobook is the same work as the printed
   * edition; the difference is how you took it in, which is recorded on the
   * entry. Without this an Audible or Goodreads import would quietly create
   * titles of a type that has no library to appear in.
   */
  const type = input.type === 'audiobook' ? 'book' : input.type
  if (!type) throw new Error('work.type is required')
  const title = String(input.title || '').trim()
  if (!title) throw new Error('work.title is required')

  // The year as the caller states it, in the field or in the title: an
  // imported "Dune (1984)" with an empty year field is 1984 for the lookup,
  // the insert and the fill alike, or an undated "Dune" would absorb it and
  // then take 2021 from the next viewing.
  const year = noteYear({ title, year: input.year })
  const existing = input.id
    ? hydrate(get('SELECT * FROM works WHERE id = ?', Number(input.id)))
    : findWork({ ...input, type, title, year })
  if (input.id && !existing) throw new Error('work.id does not exist')
  const creators = Array.isArray(input.creators) ? input.creators.filter((c) => c && c.name) : []
  const genres = canonicalGenres(Array.isArray(input.genres) ? input.genres : [])

  if (!existing) {
    const stmt = run(
      `INSERT INTO works (type, title, sort_title, norm_title, original_title, year, release_date, creators, genres,
         overview, runtime, pages, seasons, episodes, language, poster_url, backdrop_url,
         tmdb_id, imdb_id, isbn, olid, asin, spotify_id, mbid, itunes_id,
         external_rating, popularity, metadata, enriched_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      type, title, sortTitle(title), normaliseTitle(title), input.original_title || null, year ?? null, input.release_date || null,
      JSON.stringify(creators), JSON.stringify(genres), input.overview || null,
      input.runtime ?? null, input.pages ?? null, input.seasons ?? null, input.episodes ?? null,
      input.language || null, input.poster_url || null, input.backdrop_url || null,
      ...ID_FIELDS.map((f) => (input[f] != null && input[f] !== '' ? String(input[f]) : null)),
      input.external_rating ?? null, input.popularity ?? null, JSON.stringify(input.metadata || {}),
      input.enriched_at || null,
    )
    return { work: hydrate(get('SELECT * FROM works WHERE id = ?', Number(stmt.lastInsertRowid))), created: true }
  }

  const patch = {}
  const scalars = ['original_title', 'release_date', 'overview', 'runtime', 'pages', 'seasons', 'episodes',
    'language', 'poster_url', 'backdrop_url', 'external_rating', 'popularity', 'year', ...ID_FIELDS]
  for (const field of scalars) {
    const incoming = field === 'year' ? year : input[field]
    if (incoming == null || incoming === '') continue
    if (existing[field] == null || existing[field] === '') {
      // Provider ids are text, as the insert stores them: a number bound to
      // a text column arrives as "999002.0" and matches nothing afterwards.
      patch[field] = typeof incoming === 'number' && !ID_FIELDS.includes(field) ? incoming : String(incoming)
    }
  }
  dropCollisions(existing, patch)
  if (input.enriched_at) patch.enriched_at = input.enriched_at
  /*
   * The stored title stays. A line here once meant to let a fuller title
   * replace a shorter one, and never fired: it compared the incoming title
   * with itself. Made to work, it could not tell "Dune Messiah" from a
   * subtitle of "Dune", a record stored as "Blade Runner (2017)" from one
   * that could never be filled, or a rename from a collision with another
   * record of the new name. A rename is hard to undo on a shared record,
   * so none is attempted; the page shows what was logged under.
   */

  /*
   * sort_title and norm_title are derived, and a derived column that is
   * allowed to drift is worse than no column: norm_title is what duplicate
   * detection reads, so a stale one silently splits a work in two. Recompute
   * from whatever the title ends up being, and repair anything written by a
   * path that did not know to.
   */
  const finalTitle = patch.title || existing.title
  if (sortTitle(finalTitle) !== existing.sort_title) patch.sort_title = sortTitle(finalTitle)
  if (normaliseTitle(finalTitle) !== existing.norm_title) patch.norm_title = normaliseTitle(finalTitle)

  const mergedCreators = mergeCreators(existing.creators, creators)
  if (mergedCreators.length !== existing.creators.length) patch.creators = JSON.stringify(mergedCreators)
  const mergedGenres = canonicalGenres([...existing.genres, ...genres])
  if (mergedGenres.length !== existing.genres.length) patch.genres = JSON.stringify(mergedGenres)
  if (input.metadata && Object.keys(input.metadata).length) {
    patch.metadata = JSON.stringify({ ...existing.metadata, ...input.metadata })
  }

  const keys = Object.keys(patch)
  if (keys.length) {
    run(
      `UPDATE works SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ?`,
      ...keys.map((k) => patch[k]),
      existing.id,
    )
  }
  return { work: hydrate(get('SELECT * FROM works WHERE id = ?', existing.id)), created: false }
}

/**
 * Strip from a patch any value another record already holds under one of
 * the unique indexes: works_match_idx (type, lower(title), year), and the
 * TMDB and IMDb ids per type. Filling an undated "Dune" to 1984 beside the
 * 1984 "Dune", or giving it that record's TMDB id, would otherwise fail the
 * whole write — the log it was part of, or every field of an enrichment.
 * The record keeps its gap and the write goes through; the two are a
 * duplicate for someone to merge, not a reason to refuse an entry.
 * `existing` is the row being written, with its id, type and title.
 */
export function dropCollisions(existing, patch, { replacing = false } = {}) {
  const title = patch.title ?? existing.title
  if (patch.year != null && get(
    'SELECT 1 FROM works WHERE type = ? AND lower(title) = lower(?) AND ifnull(year, 0) = ? AND id <> ?',
    existing.type, title, Number(patch.year), existing.id,
  )) delete patch.year
  for (const field of ['tmdb_id', 'imdb_id']) {
    if (patch[field] != null && patch[field] !== '' && get(
      `SELECT 1 FROM works WHERE type = ? AND ${field} = ? AND id <> ?`,
      existing.type, String(patch[field]), existing.id,
    )) {
      // Filling a gap: leave the gap. Replacing what is there (a forced
      // refresh, which means "the old match was wrong"): the old id must
      // not survive either, or the next refresh fetches the wrong film
      // through it again.
      if (replacing) patch[field] = null
      else delete patch[field]
    }
  }
  return patch
}

/** A work plus the user's relationship to it. */
export function workWithStats(id) {
  const work = hydrate(get('SELECT * FROM works WHERE id = ?', id))
  if (!work) return undefined
  const entries = all('SELECT * FROM entries WHERE work_id = ? ORDER BY ifnull(consumed_on, created_at) DESC', id)
    .map((e) => ({ ...e, tags: json(e.tags, []), liked: Boolean(e.liked), is_repeat: Boolean(e.is_repeat) }))
  const rated = entries.filter((e) => e.rating != null)
  return {
    ...work,
    entries,
    stats: {
      count: entries.length,
      rating: rated.length ? rated[0].rating : null,
      best: rated.length ? Math.max(...rated.map((e) => e.rating)) : null,
      liked: entries.some((e) => e.liked),
      last: entries.find((e) => e.consumed_on)?.consumed_on || null,
      status: entries[0]?.status || null,
    },
    lists: all(
      'SELECT l.id, l.name, l.slug FROM lists l JOIN list_items li ON li.list_id = l.id WHERE li.work_id = ?',
      id,
    ),
  }
}

export const WORK_CARD_SQL = `
  SELECT w.*,
         (SELECT count(*) FROM entries e WHERE e.work_id = w.id) AS entry_count,
         /*
          * Watching a show is not the same as watching it twice. An import
          * writes one entry per season, so counting entries called a single
          * run through four series of The Durrells "4×". A repeat is the
          * thing you ticked as a repeat, and nothing else.
          */
         (SELECT count(*) FROM entries e WHERE e.work_id = w.id AND e.is_repeat = 1) AS repeat_count,
         (SELECT count(DISTINCT e.season) FROM entries e
            WHERE e.work_id = w.id AND e.season IS NOT NULL) AS season_count,
         (SELECT max(e.rating) FROM entries e WHERE e.work_id = w.id) AS rating,
         (SELECT max(e.liked) FROM entries e WHERE e.work_id = w.id) AS liked,
         (SELECT max(e.consumed_on) FROM entries e WHERE e.work_id = w.id) AS last_on,
         /*
          * The same two figures over the diary alone, so that a view about
          * what you have been up to can ask for what you have been up to.
          * See entries.backfill.
          */
         (SELECT count(*) FROM entries e WHERE e.work_id = w.id AND e.backfill = 0) AS live_count,
         (SELECT max(e.consumed_on) FROM entries e
            WHERE e.work_id = w.id AND e.backfill = 0) AS live_on,
         (SELECT e.status FROM entries e WHERE e.work_id = w.id
            ORDER BY ifnull(e.consumed_on, e.created_at) DESC LIMIT 1) AS status
  FROM works w`

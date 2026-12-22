import { all, get, run } from './lib/db.js'
import { enrich, resolveScreenType } from './providers/index.js'
import { hydrate, dropCollisions } from './lib/works.js'
import { canonicalGenres, sortTitle, normaliseTitle, noteYear, yearsAgree, sameTitle } from './lib/util.js'
import { cacheArtwork } from './lib/artwork.js'

/**
 * Background metadata enrichment. Imports stage bare titles; this fills in
 * artwork, genres, creators and external ids a couple at a time so a
 * 2,000-film Letterboxd import does not hammer the free APIs.
 */
const queue = []
// Waiting in the queue, and being worked on right now: two sets, because a
// request that arrives while a work is being looked up must not be folded
// into that lookup — it has already read its flags — but queued again.
const queued = new Set()
const active = new Set()
const forced = new Set()
// Forced one at a time from a work's page: "this match is wrong". A bulk
// "refresh everything" forces too, but says nothing about any one match,
// so it may not clear a provider id another record turns out to hold.
const corrected = new Set()
let running = 0
// The per-host gates in lib/http.js already serialise each provider, so a few
// workers mainly overlap latency between *different* providers (a book waiting
// on Open Library while a film waits on Wikipedia).
const CONCURRENCY = 3

export const state = {
  get pending() { return queue.length + running },
  done: 0,
  failed: 0,
  lastTitle: null,
  running: false,
}

export function queueEnrichment(workIds, { force = false, correct = false, priority = false } = {}) {
  for (const id of workIds) {
    if (force) forced.add(id)
    if (correct) corrected.add(id)
    if (queued.has(id)) continue
    // Already being looked up: a plain request is covered by that lookup;
    // a forced one or a correction is not, so it runs again afterwards,
    // and its flags are consumed then rather than left for whatever bulk
    // refresh comes next.
    if (active.has(id) && !force && !correct) continue
    queued.add(id)
    // What is on screen gets filled in first; a big import works through the
    // rest behind it.
    if (priority) queue.unshift(id)
    else queue.push(id)
  }
  pump()
  return state.pending
}

/**
 * Called by the read endpoints: anything being looked at that still lacks
 * artwork goes to the front of the queue.
 */
export function prioritise(works) {
  const ids = (works || [])
    .filter((w) => w && w.id && !w.poster_url)
    .map((w) => w.id)
    .slice(0, 40)
  if (ids.length) queueEnrichment(ids, { priority: true })
  return ids.length
}

export function queueAll({ onlyMissing = true, type, force = false } = {}) {
  const rows = all(
    `SELECT id FROM works
      WHERE (? IS NULL OR type = ?)
        AND (? = 0 OR poster_url IS NULL OR enriched_at IS NULL)
        /*
         * A work that has already been looked up three times and come back
         * with nothing is dropped on the first line of enrichWork, so putting
         * it in the queue achieves exactly one thing: the count at boot.
         * Three hundred and twenty-eight of the playlist's tracks have no
         * cover that iTunes can see, and "resuming metadata for 353 titles"
         * was a report of twenty-five titles with a crowd behind it.
         */
        AND (? = 1 OR coalesce(metadata, '') NOT LIKE '%"enrich_failed":true%')
      ORDER BY id DESC`,
    type || null, type || null, onlyMissing ? 1 : 0, force ? 1 : 0,
  )
  return queueEnrichment(rows.map((r) => r.id), { force })
}

function pump() {
  while (running < CONCURRENCY && queue.length) {
    // Only an id not already being worked on: a correction queued behind
    // its own running lookup waits for it, rather than racing it and
    // letting whichever finishes last have the final say.
    const at = queue.findIndex((id) => !active.has(id))
    if (at < 0) return
    const [id] = queue.splice(at, 1)
    queued.delete(id)
    active.add(id)
    running++
    state.running = true
    enrichWork(id)
      .then(() => { state.done++ })
      .catch(() => { state.failed++ })
      .finally(() => {
        active.delete(id)
        running--
        if (!queue.length && !running) state.running = false
        pump()
      })
  }
}

async function enrichWork(id) {
  // The flags are this job's whatever happens next, so they go before the
  // record is even read: a flag left behind by a deleted work would
  // otherwise be picked up by the next job for a reused id.
  const force = forced.has(id)
  forced.delete(id)
  const correct = corrected.has(id)
  corrected.delete(id)
  let work = hydrate(get('SELECT * FROM works WHERE id = ?', id))
  if (!work) return
  if (work.metadata?.enrich_failed && !force) return
  state.lastTitle = work.title

  /*
   * Some imports cannot tell a film from a show — Netflix's export has no type
   * column — so they mark the guess as unconfirmed. This is the one chance to
   * put it in the right library, before anyone sees it in the wrong one.
   */
  let type = work.type
  if (work.metadata?.screen_type_unknown && (type === 'film' || type === 'tv')) {
    const resolved = await resolveScreenType(work.title, work.year, {
      showCandidate: work.metadata.show_candidate || null,
    }).catch(() => null)

    // That was a wait too: the answer is applied only to the record as it
    // was asked about, and still unresolved — not over an edit made since.
    const before = `${work.type}|${work.title}|${work.year ?? ''}`
    work = hydrate(get('SELECT * FROM works WHERE id = ?', id))
    if (!work) return
    if (`${work.type}|${work.title}|${work.year ?? ''}` !== before) {
      if (force || correct) queueEnrichment([id], { force, correct })
      return
    }
    // Resolved by someone else meanwhile: nothing to apply, carry on.
    if (!work.metadata?.screen_type_unknown) type = work.type

    const meta = { ...work.metadata }
    delete meta.screen_type_unknown
    delete meta.show_candidate

    const pending = Boolean(work.metadata?.screen_type_unknown)
    const retype = pending && resolved && resolved.type !== type
    const retitle = pending && resolved && resolved.title !== work.title
    if (retype || retitle) {
      const sets = []
      const args = []
      if (retype) { sets.push('type = ?'); args.push(resolved.type); type = resolved.type }
      if (retitle) {
        // norm_title goes with it: it is what duplicate detection reads, and
        // a stale one means the next import creates a second copy instead.
        sets.push('title = ?', 'sort_title = ?', 'norm_title = ?')
        args.push(resolved.title, sortTitle(resolved.title), normaliseTitle(resolved.title))
        work.title = resolved.title
      }
      /*
       * Unless that record already exists: a Netflix film resolved to a show
       * already shelved under the same title and year would fail the whole
       * write on works_match_idx, flag and all, and fail it again on every
       * pass. Then the guess stays as it is and only the flag is cleared;
       * the two are a duplicate for someone to merge.
       */
      const newType = retype ? resolved.type : work.type
      const taken = get(
        'SELECT 1 FROM works WHERE type = ? AND lower(title) = lower(?) AND ifnull(year, 0) = ifnull(?, 0) AND id <> ?',
        newType, retitle ? resolved.title : work.title, work.year ?? null, id,
      )
        // The provider ids are unique per type too, so a retype can collide
        // on them: a film with the show's TMDB id, moved beside the show.
        || (retype && work.tmdb_id != null && get('SELECT 1 FROM works WHERE type = ? AND tmdb_id = ? AND id <> ?', newType, String(work.tmdb_id), id))
        || (retype && work.imdb_id != null && get('SELECT 1 FROM works WHERE type = ? AND imdb_id = ? AND id <> ?', newType, String(work.imdb_id), id))
      if (taken) {
        if (retype) type = work.type
        if (retitle) work.title = hydrate(get('SELECT title FROM works WHERE id = ?', id)).title
        run('UPDATE works SET metadata = ? WHERE id = ?', JSON.stringify(meta), id)
      } else {
        run(
          `UPDATE works SET ${sets.join(', ')}, metadata = ?, updated_at = datetime('now') WHERE id = ?`,
          ...args,
          JSON.stringify({ ...meta, ...(retype ? { retyped_from: work.type } : {}) }),
          id,
        )
      }
    } else if (pending) {
      run('UPDATE works SET metadata = ? WHERE id = ?', JSON.stringify(meta), id)
    }
    work.type = type
    work.metadata = meta
    state.lastTitle = work.title
  }

  /*
   * A forced refresh means "this match is wrong, look again". What is wrong is
   * the record it latched onto, so the provider ids go — but the author stays.
   *
   * Dropping the author too turned a refresh into a search on the title alone,
   * which is how "The Blade Itself" by Joe Abercrombie became "The Blade
   * Itself" by Marcus Sakey. The author is the part we are most sure of.
   */
  // The year the record states, in its field or its title; and a hit for
  // another release is a miss, forced or not — the year is the record's
  // own, and a refresh of the 1984 film is not a licence to make it the
  // 2021 one because the title search scored that higher.
  const known = noteYear(work)
  let found = await enrich({
    type: work.type,
    title: work.title,
    year: known,
    creators: work.creators,
    ...(force ? {} : {
      isbn: work.isbn,
      imdb_id: work.imdb_id,
      tmdb_id: work.tmdb_id,
    }),
  })
  if (found && known && !yearsAgree(noteYear(found), known)) found = null

  /*
   * The lookup took a while, and the record may have been edited meanwhile.
   * What was found is for the record as it was: if it is no longer that —
   * retitled, moved to another medium, re-dated — nothing is written at
   * all, not even a miss, and the next pass looks it up as it now is.
   */
  const empty = (v) => v == null || v === '' || (Array.isArray(v) && !v.length)
  const identity = (w) => `${w.type}|${w.title}|${noteYear(w) ?? ''}`
  const asked = identity(work)
  const stillSame = () => {
    const now = hydrate(get('SELECT * FROM works WHERE id = ?', id))
    if (now && identity(now) === asked) return now
    // A forced refresh or a correction was asked for and has not happened:
    // it runs again, for the record as it now is, once this job is over
    // (the queue holds it back while this id is active). Its flags were
    // consumed at the start, so they are set afresh here.
    if (now && (force || correct)) queueEnrichment([id], { force, correct })
    return null
  }
  work = stillSame()
  if (!work) return

  /*
   * Fetch the artwork first, so that the write below is one write, built
   * from one reading of the record, with no wait between the two. The
   * fill-only rule applies here as to every field: a poster the record
   * already has — chosen by hand, perhaps — is kept unless this is a forced
   * refresh. The choice is made again against the final row before the
   * cached copy is installed, in case a poster was chosen meanwhile.
   */
  const local = (v) => Boolean(v) && String(v).startsWith('/artwork/')
  const wanted = (w) => (force || empty(w.poster_url) ? (found?.poster_url || w.poster_url) : w.poster_url) || null
  const remote = wanted(work)
  const art = remote && !local(remote) ? await cacheArtwork(remote) : null
  work = stillSame()
  if (!work) return

  /*
   * One patch, reconciled against the record as it is now. A field filled
   * meanwhile is left alone unless this is a forced refresh, which replaces
   * on purpose. On success the miss count goes, and with it the failed
   * marker a corrected record would otherwise keep, excluded from every
   * ordinary pass for ever after. On a miss the count goes up, and on the
   * third the marker goes on; enriched_at is stamped only then or on
   * success, so a throttled lookup stays retryable.
   */
  const patch = {}
  const meta = { ...work.metadata }
  if (found) {
    patch.enriched_at = new Date().toISOString()
    const fields = ['overview', 'poster_url', 'backdrop_url', 'runtime', 'pages', 'seasons', 'episodes',
      'language', 'release_date', 'external_rating', 'popularity', 'tmdb_id', 'imdb_id', 'isbn', 'olid',
      'mbid', 'itunes_id', 'original_title']
    for (const f of fields) {
      if (empty(found[f])) continue
      // A forced refresh is the user saying "this match is wrong" — replace it.
      if (force || empty(work[f])) patch[f] = found[f]
    }
    if (!work.year && found.year) patch.year = found.year

    // Structured sources (TMDB, Wikidata) know who directed a film; a sentence
    // scraped from an intro paragraph is a guess, so let the structured list lead.
    const structured = force || found.provider === 'tmdb' || found.provider === 'wikidata'
      || found.provider === 'tvmaze' || Boolean(found.metadata?.wikidata_qid)
    const KEEP_ROLES = new Set(['Narrator', 'Publisher'])
    // A provider that names nobody (a detail request that failed and fell
    // back to the bare search hit) must not take the director and cast
    // away: structured or not, nothing replaces something.
    const creators = !(found.creators || []).length
      ? work.creators
      : structured
      ? dedupe(
        [...(found.creators || []), ...work.creators.filter((c) => KEEP_ROLES.has(c.role))],
        (c) => `${c.role}|${c.name.toLowerCase()}`,
      )
      : dedupe([...work.creators, ...(found.creators || [])], (c) => `${c.role}|${c.name.toLowerCase()}`)
    if (JSON.stringify(creators) !== JSON.stringify(work.creators)) patch.creators = JSON.stringify(creators.slice(0, 25))
    const genres = canonicalGenres([...work.genres, ...(found.genres || [])])
    if (genres.length !== work.genres.length) patch.genres = JSON.stringify(genres.slice(0, 14))
    Object.assign(meta, found.metadata || {}, { provider: found.provider, enrich_attempts: 0 })
    delete meta.enrich_failed
  } else {
    const attempts = (work.metadata?.enrich_attempts || 0) + 1
    meta.enrich_attempts = attempts
    if (attempts >= 3) {
      meta.enrich_failed = true
      patch.enriched_at = new Date().toISOString()
    }
  }

  // A poster replaced by a different one (a forced refresh) takes the record
  // of the old one's size and quality with it, cached copy or not — the
  // picker would otherwise show the new poster with the old dimensions and
  // the old "chosen" mark.
  if (patch.poster_url && patch.poster_url !== work.poster_url) delete meta.artwork
  // The local copy of the artwork, and how good it is — if the final row
  // still wants that poster: one chosen by hand meanwhile stays.
  if (art?.path && wanted(work) === remote) {
    patch.poster_url = art.path
    meta.artwork = {
      source: remote,
      width: art.width ?? null,
      height: art.height ?? null,
      quality: art.quality ?? null,
    }
    if (!patch.backdrop_url && empty(work.backdrop_url)) patch.backdrop_url = art.path
  }
  if (JSON.stringify(meta) !== JSON.stringify(work.metadata)) patch.metadata = JSON.stringify(meta)

  // Not a year or provider id another record already holds, which would
  // fail the whole update, artwork and all: see dropCollisions.
  dropCollisions({ id, type: work.type, title: work.title }, patch, { replacing: correct })
  const keys = Object.keys(patch)
  if (!keys.length) return
  run(
    `UPDATE works SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ?`,
    ...keys.map((k) => patch[k]), id,
  )
}

function dedupe(items, keyFn) {
  const seen = new Set()
  const out = []
  for (const i of items) {
    if (!i) continue
    const k = keyFn(i)
    if (seen.has(k)) continue
    seen.add(k)
    out.push(i)
  }
  return out
}

/* --------------------------------------------------------------- watchlist */

/**
 * Imported watchlists arrive as bare titles. Give them artwork too — the
 * "to check out" page is mostly pictures, so without this it looks broken.
 */
const recQueue = []
const recQueued = new Set()
let recRunning = false

export const recState = {
  get pending() { return recQueue.length + (recRunning ? 1 : 0) },
  done: 0,
}

export function queueRecArtwork(recIds) {
  for (const id of recIds) {
    if (recQueued.has(id)) continue
    recQueued.add(id)
    recQueue.push(id)
  }
  pumpRecs()
  return recState.pending
}

export function queueAllRecArtwork() {
  const rows = all(
    "SELECT id FROM recs WHERE status = 'open' AND (poster_url IS NULL OR poster_url = '') AND type IS NOT NULL",
  )
  return queueRecArtwork(rows.map((r) => r.id))
}

function pumpRecs() {
  if (recRunning || !recQueue.length) return
  const id = recQueue.shift()
  recRunning = true
  enrichRec(id)
    .catch(() => {})
    .finally(() => {
      recQueued.delete(id)
      recRunning = false
      recState.done++
      pumpRecs()
    })
}

async function enrichRec(id) {
  const rec = get('SELECT * FROM recs WHERE id = ?', id)
  if (!rec || !rec.type || rec.poster_url) return
  let creators = []
  try { creators = JSON.parse(rec.creators || '[]') } catch { creators = [] }

  // The year the note states, in its field or its title, as every other
  // lookup reads it; and a hit for another release is no hit, or "Dune
  // (1984)" would be given the 2021 film's year and artwork in the
  // background, with nobody there to notice.
  const year = noteYear(rec)
  // A note linked to a record is about that record: its year stands in
  // for a note that has none, and a hit must agree with both, or the
  // note is given a year its own link then fails.
  const linked = rec.work_id != null ? get('SELECT title, year FROM works WHERE id = ?', rec.work_id) : null
  const linkedYear = linked ? noteYear(linked) : null
  let found = await enrich({ type: rec.type, title: rec.title, year: year ?? linkedYear, creators })
  if (found && year && !yearsAgree(noteYear(found), year)) found = null
  if (found && linkedYear && !yearsAgree(noteYear(found), linkedYear)) found = null
  /*
   * The lookup took a while, and the note may have been edited meanwhile:
   * re-dated to 2021, say, which severed its link. What was found is for
   * the note as it was, and is written only if the note is still that —
   * same title, medium, year and link, and still without artwork. If not,
   * nothing is written; the next pass will look it up as it now is.
   */
  const now = get('SELECT * FROM recs WHERE id = ?', id)
  // And its linked work still says the year the lookup was given.
  const linkedNow = now?.work_id != null ? get('SELECT title, year FROM works WHERE id = ?', now.work_id) : null
  const unchanged = now && !now.poster_url && now.type === rec.type && sameTitle(now.title, rec.title)
    && noteYear(now) === year && (now.work_id ?? null) === (rec.work_id ?? null)
    && (linkedNow ? noteYear(linkedNow) : null) === linkedYear
  if (!unchanged) return
  if (!found) {
    // Remember the miss so we do not retry it on every page load.
    run("UPDATE recs SET poster_url = '' WHERE id = ? AND poster_url IS NULL", id)
    return
  }
  run(
    `UPDATE recs SET poster_url = ?, year = coalesce(nullif(year, ''), ?), creators = ?
      WHERE id = ?`,
    found.poster_url || '',
    year ?? linkedYear ?? noteYear(found),
    JSON.stringify(creators.length ? creators : (found.creators || []).slice(0, 3)),
    id,
  )
}

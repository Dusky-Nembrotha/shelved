import { Router } from 'express'
import { all, get, run, json } from '../lib/db.js'
import { recommend, blockRecommendation, profileSummary } from '../recommend.js'
import { genreFacets, matchesGenre } from '../lib/genres.js'
import { canFilterByService, haveServices, filterToServices } from '../lib/streaming.js'
import { setting } from '../lib/settings.js'
import { enrich } from '../providers/index.js'
import { upsertWork } from '../lib/works.js'
import { queueEnrichment } from '../enrich.js'
import { sameTitle, today, TYPES, yearsAgree, noteYear, nearYear, readYear } from '../lib/util.js'
import { noteIs, openNoteAsSeen, linkedWorkFor, linkHolds } from '../lib/notes.js'
import { currentUserId } from '../lib/user.js'

export const router = Router()

/* ------------------------------------------------ the "check this out" inbox */

function recOf(r) {
  return {
    id: r.id,
    work_id: r.work_id,
    type: r.type,
    title: r.title,
    // No year is null, never "": an empty string is truthy to "??" and would
    // stop the card falling back to the linked work's year.
    year: r.year == null || r.year === '' ? null : r.year,
    // The linked record's year, for a note that has none of its own: the
    // preview sheet asks the provider with it, so an undated "Dune" note on
    // the 1984 film is not resolved to the 2021 one and logged as that.
    work_year: r.work_id != null ? noteYear(get('SELECT title, year FROM works WHERE id = ?', r.work_id) ?? {}) : null,
    creators: json(r.creators, []),
    poster_url: r.poster_url,
    recommender: r.recommender,
    source_url: r.source_url,
    note: r.note,
    priority: r.priority,
    status: r.status,
    origin: r.origin,
    engine_reason: r.engine_reason,
    added_at: r.added_at,
    acted_at: r.acted_at,
  }
}

router.get('/recs', (req, res) => {
  const status = req.query.status || 'open'
  // One type, or several: Music is albums and tracks together.
  const types = String(req.query.type || '').split(',').map((t) => t.trim()).filter((t) => t && t !== 'all')
  const rows = all(
    `SELECT * FROM recs
      WHERE (? = 'all' OR status = ?) ${types.length ? `AND type IN (${types.map(() => '?').join(', ')})` : ''}
      ORDER BY priority DESC, added_at DESC`,
    status, status, ...types,
  )
  res.json({
    recs: rows.map(recOf),
    counts: Object.fromEntries(
      all('SELECT status, count(*) c FROM recs GROUP BY status').map((r) => [r.status, r.c]),
    ),
  })
})

/** POST /api/recs — jot down something someone told you to watch/read. */
router.post('/recs', async (req, res) => {
  const { title, type, recommender, note, source_url, priority, creators, enrichNow = true } = req.body
  if (!String(title ?? '').trim()) return res.status(400).json({ error: 'A title is required' })
  if (readYear(req.body.year) === undefined) return res.status(400).json({ error: 'That is not a year' })
  // The year asked for, or the one written into the title — "Dune (1984)"
  // names its release as surely as a year field does, and ahead of enrichment.
  const year = noteYear({ title, year: req.body.year })

  let poster_url = req.body.poster_url || null
  let resolved = { year: year ?? null, creators: creators || [] }
  if (enrichNow && type) {
    try {
      const hit = await enrich({ type, title, year, creators })
      // Only a hit for the release asked for lends its artwork and people:
      // "Dune (1984)" must not wear the 2021 film's poster. Same rule as /preview.
      if (hit && (!year || yearsAgree(noteYear(hit), year))) {
        poster_url = poster_url || hit.poster_url
        resolved = { year: year ?? noteYear(hit), creators: creators?.length ? creators : (hit.creators || []).slice(0, 3) }
      }
    } catch { /* a recommendation without artwork is still a recommendation */ }
  }

  // The year is part of the name: Dune 2021 is not the Dune already on the
  // shelf from 1984. The enriched year counts, since that is the one known.
  const shelfType = type === 'audiobook' ? 'book' : type
  const existingWork = shelfType
    ? all('SELECT id, title, year FROM works WHERE type = ?', shelfType)
      // A record's year is its field or the year in its title, as a note's is.
      .filter((w) => sameTitle(w.title, title) && yearsAgree(noteYear(w), resolved.year))
      // The exact year over a near one over none — numerically, as the
      // candidate ranking below does.
      .sort((a, b) => nearYear(noteYear(a), resolved.year) - nearYear(noteYear(b), resolved.year))[0] || null
    : null

  /*
   * Already on the list?
   *
   * Nothing stopped the same film being added twice, and nothing anywhere
   * said it was there already — so Wild Horse Nine sat on the list twice,
   * three weeks apart, and The Odyssey and Wildwood with it. Adding
   * something you have already noted down is not a new note; it is the same
   * note, and you are told so.
   *
   * A year within one of the stored one counts as the same film: a listing
   * site's year and a release year disagree often enough to matter, and two
   * genuinely different films of the same name in consecutive years are
   * rarer than that disagreement.
   */
  /*
   * A note's year is its own, or failing that its work's: a bare "Dune" that
   * was ticked off against the 1984 film must not be reopened for the 2021
   * one. Exact years first, then the undated, so the right release wins
   * where both exist.
   */
  const near = (y) => nearYear(y, resolved.year)
  const candidates = all(
    `SELECT r.*, w.year AS work_year, w.title AS work_title, w.type AS work_type FROM recs r LEFT JOIN works w ON w.id = r.work_id
      WHERE ifnull(r.type, '') = ? AND r.status IN ('open', 'dismissed', 'done')`,
    type || '',
  ).map((r) => ({ ...r, work_year: noteYear({ title: r.work_title, year: r.work_year }) }))
    .filter((r) => sameTitle(r.title, title)
    // Both, separately: a year's tolerance is not transitive, so a note dated
    // 2020 on a 2021 work must not be reopened for a 2019 request.
    && yearsAgree(noteYear(r), resolved.year) && yearsAgree(r.work_year, resolved.year)
    // And the note with its own linked work, as recFor insists — otherwise
    // this reopens a note its work's page cannot see.
    && (r.work_id == null || linkHolds({ type: r.work_type, title: r.work_title, year: r.work_year }, r)))
    .sort((a, b) => near(noteYear(a) ?? a.work_year) - near(noteYear(b) ?? b.work_year) || b.id - a.id)

  const alreadyOpen = candidates.find((r) => r.status === 'open')
  if (alreadyOpen) {
    return res.json({ ...recOf(alreadyOpen), alreadyThere: true })
  }

  /*
   * Turned down before and wanted now: the same note, picked back up. A
   * second row would leave the dismissal behind to be re-offered as a
   * suggestion, since the engine skips anything it has been told about.
   */
  // Ticked off by mistake and wanted again is the same note too — a second
  // row would leave the first saying it was done.
  const closed = candidates[0]
  if (closed) {
    // It keeps the day it was first noted down.
    /*
     * A link it already has is kept: the candidates were filtered on the
     * linked work's year, so it agrees with this request by construction,
     * and a fresh title search could land on the other release or on nothing
     * if the work has since been retitled. Only an unlinked note gets linked,
     * and only to a work whose year agrees with the note's own: each was
     * matched to the request, and a year's tolerance either side of that is
     * two years between them.
     */
    const link = closed.work_id
      ?? (existingWork && yearsAgree(noteYear(closed), noteYear(existingWork)) ? existingWork.id : null)
    /*
     * What was typed this time is kept: a note ticked off last year and
     * recommended again by someone else is the same note, but the new
     * recommender, note and link are not nothing. Blanks leave the old
     * details alone rather than wiping them.
     */
    run(
      `UPDATE recs SET status = 'open', acted_at = NULL, work_id = ?,
         recommender = coalesce(?, recommender), source_url = coalesce(?, source_url),
         note = coalesce(?, note), priority = coalesce(?, priority),
         year = coalesce(nullif(year, ''), ?), poster_url = coalesce(nullif(poster_url, ''), ?)
       WHERE id = ?`,
      link, recommender || null, source_url || null, note || null, priority ?? null,
      // A year the title already states wins over the one asked for.
      noteYear(closed) ?? resolved.year ?? null, poster_url || null, closed.id,
    )
    return res.json({
      ...recOf(get('SELECT * FROM recs WHERE id = ?', closed.id)),
      reopened: true,
    })
  }

  const stmt = run(
    `INSERT INTO recs (user_id, work_id, type, title, year, creators, poster_url, recommender, source_url, note, priority, status, origin, added_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,'open','manual',?)`,
    currentUserId(req), existingWork?.id ?? null, type || null, title, resolved.year ?? null,
    JSON.stringify(resolved.creators || []), poster_url, recommender || null, source_url || null,
    note || null, priority ?? 1, today(),
  )
  res.json(recOf(get('SELECT * FROM recs WHERE id = ?', Number(stmt.lastInsertRowid))))
})

router.patch('/recs/:id', (req, res) => {
  const id = Number(req.params.id)
  const patch = {}
  for (const k of ['title', 'type', 'year', 'recommender', 'note', 'source_url', 'priority', 'status', 'poster_url']) {
    if (k in req.body) patch[k] = req.body[k]
  }
  if (patch.status === 'done' || patch.status === 'dismissed') patch.acted_at = new Date().toISOString()
  // No type is NULL, not "": every list filter and type fill reads NULL.
  if ('type' in patch && !patch.type) patch.type = null
  // And no year likewise; a year is stored as a number, never as its digits.
  if ('year' in patch) {
    patch.year = readYear(patch.year)
    if (patch.year === undefined) return res.status(400).json({ error: 'That is not a year' })
  }
  // A note is its title; one without is nothing to find or to check.
  if ('title' in patch && !String(patch.title ?? '').trim()) {
    return res.status(400).json({ error: 'A title is required' })
  }
  const keys = Object.keys(patch)
  if (!keys.length) return res.status(400).json({ error: 'Nothing to update' })
  /*
   * A note retitled, moved to another medium or re-dated is no longer a
   * note about the record it was linked to, and the link would otherwise
   * carry a "Belfast" note's log onto "Dune", or leave a note moved from
   * 1984 to 2021 on the 1984 film, where it can be neither logged nor
   * closed. The link goes if it no longer holds (lib/notes.js: medium and
   * year) or the title has really changed — to something other than the
   * old title or the work's. A work the provider filled out ("Blade
   * Runner" to "Blade Runner 2049") stays linked through an edit to the
   * note's type or year, or a retyping of the same title.
   */
  if ('title' in patch || 'type' in patch || 'year' in patch) {
    const was = get('SELECT r.title, r.type, r.year, w.title AS work_title, w.type AS work_type, w.year AS work_year FROM recs r JOIN works w ON w.id = r.work_id WHERE r.id = ?', id)
    if (was) {
      const title = 'title' in patch ? patch.title : was.title
      const type = 'type' in patch ? patch.type : was.type
      const year = 'year' in patch ? patch.year : was.year
      const fits = linkHolds({ type: was.work_type, title: was.work_title, year: was.work_year }, { type, title, year })
        && (sameTitle(was.title, title) || sameTitle(was.work_title, title))
      if (!fits) { patch.work_id = null; keys.push('work_id') }
    }
  }
  run(`UPDATE recs SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...keys.map((k) => patch[k]), id)
  res.json(recOf(get('SELECT * FROM recs WHERE id = ?', id)))
})

/*
 * Delete, or delete only if it is still what the caller saw. The inbox
 * deletes closed notes on purpose, so no condition by default; the preview
 * sheet, which may have been open a while, sends `expect_status=open` and
 * the title it showed, and is refused rather than allowed to delete a note
 * that was dismissed elsewhere meanwhile — or, since ids are reused, a
 * different note that has since taken the number.
 */
router.delete('/recs/:id', (req, res) => {
  const id = Number(req.params.id)
  const { expect_status, expect_title, expect_type, expect_year } = req.query
  // Present, not merely truthy: "?expect_title=" is a condition too, not a
  // way round the check.
  const expectKeys = ['expect_status', 'expect_title', 'expect_type', 'expect_year'].filter((k) => k in req.query)
  // Each condition once and as plain text: the key repeated gives an array,
  // and "expect_year[toString]=…" an object, either of which would read as
  // no year at all and pass — or throw before it got that far.
  const repeated = expectKeys.find((k) => Array.isArray(req.query[k]))
  if (repeated) return res.status(400).json({ error: `Repeated ${repeated}` })
  const odd = expectKeys.find((k) => typeof req.query[k] !== 'string')
  if (odd) return res.status(400).json({ error: `Malformed ${odd}` })
  // A condition with nothing in it is a mistake, not a pass.
  const blank = expectKeys.find((k) => req.query[k].trim() === '')
  if (blank) return res.status(400).json({ error: `Empty ${blank}` })
  // And a year that is a year, by the rule the writes use: "abc" would
  // otherwise read as no year and pass.
  if ('expect_year' in req.query && !readYear(expect_year)) {
    return res.status(400).json({ error: 'expect_year must be a year' })
  }
  if (expectKeys.length) {
    const r = get('SELECT id, status, title, type, year FROM recs WHERE id = ?', id)
    if (!r) return res.status(404).json({ error: 'That note is already gone' })
    if (expect_status && r.status !== String(expect_status)) {
      return res.status(409).json({ error: `${r.title} is ${r.status === 'done' ? 'ticked off' : r.status} now, not ${expect_status} — reload and look again` })
    }
    const seen = { title: expect_title ?? null, type: expect_type ?? null, year: expect_year ?? null }
    if (!noteIs(r, seen)) {
      return res.status(409).json({ error: `Note ${id} is ${r.title}${r.year ? ` (${r.year})` : ''} now, not ${expect_title ?? 'what was shown'} — reload and look again` })
    }
  }
  run('DELETE FROM recs WHERE id = ?', id)
  res.json({ ok: true })
})

/* ------------------------------------------------------- the taste engine */

router.get('/recommendations', async (req, res) => {
  const type = String(req.query.type || 'film')
  if (!TYPES.includes(type)) return res.status(400).json({ error: 'Unknown type' })
  try {
    /*
     * "Show more" asks for a bigger slice, so the ceiling has to be well above
     * the first page — it used to stop at 24, which meant one press worked and
     * the next did nothing at all. Breadth grows with it so the candidate pool
     * keeps up rather than the list simply running dry.
     */
    const limit = Math.min(90, Math.max(1, Number(req.query.limit) || 12))
    const wantGenre = String(req.query.genre || '').trim()

    /*
     * Filtering by genre needs more than a page to filter: a shelf of
     * eighteen might hold two westerns, and showing two is not a page. Ask
     * for the whole ranking and cut it down here — the list is cached either
     * way, so the wider ask costs nothing after the first.
     */
    const result = await recommend(type, {
      limit: (wantGenre || req.query.onServices === '1') ? 90 : limit,
      force: req.query.force === '1',
      breadth: Number(req.query.breadth) || Math.min(2.5, 1 + (limit - 18) / 36),
    })

    const genres = genreFacets(result.picks)
    let picks = wantGenre
      ? result.picks.filter((p) => matchesGenre(p, wantGenre))
      : result.picks

    /*
     * Narrowed to what you subscribe to, if asked. The whole ranking is
     * checked rather than the first page of it, so a suggestion deep in the
     * list that happens to be on Netflix can still surface — stopping once
     * there are enough, since each title is a lookup.
     */
    const onServices = req.query.onServices === '1' && canFilterByService(type) && haveServices()
    if (onServices) {
      picks = await filterToServices(picks, type, {
        region: String(setting('watch_region') || 'GB').toUpperCase(),
        need: limit,
      })
    }

    res.json({
      ...result,
      picks: picks.slice(0, limit),
      genres,
      genre: wantGenre || null,
      onServices,
      canFilterByService: canFilterByService(type),
      haveServices: haveServices(),
    })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

router.post('/recommendations/dismiss', (req, res) => {
  const { fingerprint, reason, pick } = req.body
  const fp = fingerprint || pick?.fingerprint
  if (!fp) return res.status(400).json({ error: 'fingerprint is required' })
  // The pick travels with the verdict: what you turned down is the part
  // worth learning from, and it is gone the moment the card is.
  blockRecommendation(fp, reason, pick)
  res.json({ ok: true })
})

/** Move an engine suggestion into the inbox so it is not forgotten. */
router.post('/recommendations/save', (req, res) => {
  const p = req.body.pick
  if (!p?.title) return res.status(400).json({ error: 'pick.title is required' })
  if (readYear(p.year) === undefined) return res.status(400).json({ error: 'That is not a year' })
  const stmt = run(
    `INSERT INTO recs (user_id, type, title, year, creators, poster_url, recommender, note, priority, status, origin, engine_reason, engine_score, added_at)
     VALUES (?,?,?,?,?,?,?,?,?,'open','engine',?,?,?)`,
    currentUserId(req), p.type || null, p.title, noteYear(p), JSON.stringify(p.creators || []), p.poster_url || null,
    'Shelved taste engine', (p.reasons || []).join(' · ') || null, req.body.priority ?? 1,
    (p.reasons || []).join(' · ') || null, p.score ?? null, today(),
  )
  res.json(recOf(get('SELECT * FROM recs WHERE id = ?', Number(stmt.lastInsertRowid))))
})

/** Log an engine suggestion (or an inbox item) straight away. */
router.post('/recommendations/log', async (req, res) => {
  const { rec_id, rec_seen } = req.body
  if (rec_id !== undefined && !Number.isInteger(rec_id)) {
    return res.status(400).json({ error: 'rec_id must be a whole number' })
  }
  // An id with nothing to check it against would close any note of that number.
  if (rec_id !== undefined && !(typeof rec_seen?.title === 'string' && rec_seen.title.trim())) {
    return res.status(400).json({ error: 'Say which note that is (rec_seen.title)' })
  }
  const p = req.body.pick || req.body
  if (!p?.title || !p?.type) return res.status(400).json({ error: 'title and type are required' })
  if (readYear(p.year) === undefined || readYear(rec_seen?.year) === undefined) {
    return res.status(400).json({ error: 'That is not a year' })
  }
  let seed = {
    // A year written into the note's title counts, so "Dune (1984)" does not
    // land on the 2021 record by title alone.
    type: p.type, title: p.title, year: noteYear(p), creators: p.creators,
    release_date: p.release_date || null,
    poster_url: p.poster_url, genres: p.genres, overview: p.overview,
    tmdb_id: p.ids?.tmdb_id, imdb_id: p.ids?.imdb_id, isbn: p.ids?.isbn, olid: p.ids?.olid,
  }
  // Only if it is still the note the card showed: see lib/notes.js.
  const own = rec_id === undefined ? null : openNoteAsSeen(rec_id, rec_seen)
  /*
   * A note already linked to a record is logged against that record, not
   * against whatever its title resolves to now: an undated "Dune" note on
   * the 1984 film must not put the entry on the 2021 one and leave the note
   * open. Only while the record still fits the note and the pick — a note
   * edited from "Dune" to "Belfast" keeps a link it has outgrown — and
   * through upsertWork by id, so the pick's year and details still fill
   * what the record lacks: an undated record left undated would take the
   * next release's year and the entry with it.
   */
  const linked = linkedWorkFor(own, seed)
  const { work, created } = upsertWork(linked ? { ...seed, id: linked.id } : seed)
  if (created || !work.poster_url) queueEnrichment([work.id])
  /*
   * A series is watched over weeks and nobody sets a date for every show they
   * tick off, so "today" is almost always wrong. Its first air date is at
   * least in the right era, and the sheet that follows can correct it.
   * Anything the caller states explicitly wins, including an explicit null.
   */
  const airDate = work.release_date || p.release_date || (seed.year ? `${seed.year}-01-01` : null)
  const consumedOn = req.body.consumed_on !== undefined
    ? req.body.consumed_on
    : (work.type === 'tv' && airDate ? airDate : today())
  const stmt = run(
    `INSERT INTO entries (user_id, work_id, status, rating, consumed_on, format, source)
     VALUES (?, ?, 'completed', ?, ?, ?, 'recommendation')`,
    currentUserId(req), work.id, req.body.rating ?? null, consumedOn,
    // From what was picked, not from the stored type: an audiobook is stored
    // as a book, and reading the format back off the work shelved every
    // audiobook recommendation as one you had read.
    ['book', 'audiobook', 'both'].includes(req.body.format) ? req.body.format
      : p.type === 'audiobook' ? 'audiobook'
        : (work.type === 'book' ? 'book' : null),
  )
  // And still about this work: a note linked to a record since retitled must
  // not be moved to whatever its old title resolves to now. Same rule as /log.
  // And about this release, by the one rule (lib/notes.js): a 1984 note
  // correctly named must still not be closed against a 2021 pick.
  // An unlinked note answers only to its own title (see /log).
  const about = own && (own.work_id == null ? sameTitle(own.title, work.title) : own.work_id === work.id)
  if (about && linkHolds(work, own) && yearsAgree(seed.year, noteYear(own))) {
    // And fill a type the note never had, so the list it belongs to can see it.
    run("UPDATE recs SET status = 'done', acted_at = datetime('now'), work_id = ?, type = coalesce(nullif(type, ''), ?) WHERE id = ?", work.id, work.type, own.id)
  }
  // The entry id too, so whatever added it can offer a rating and a date
  // without having to go and find the entry again.
  res.json({ ok: true, work_id: work.id, entry_id: Number(stmt.lastInsertRowid), title: work.title, type: work.type, consumed_on: consumedOn })
})

router.get('/profile', (req, res) => {
  res.json(profileSummary())
})

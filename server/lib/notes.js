import { get } from './db.js'
import { hydrate } from './works.js'
import { sameTitle, noteYear, yearsAgree } from './util.js'

/*
 * A note's identity is what the card showed: its id, and the title, type and
 * year on the card. The id alone is not enough — SQLite hands a deleted
 * note's number to the next one made, and a card left open in another tab
 * would then delete or tick off a stranger. So deleting a note, logging
 * against one and the quick tick each say what they saw, and are refused if
 * the row no longer answers to it. (Dismissing, editing, choosing artwork
 * and the enrichment write-back still go by id alone.)
 */
export function noteIs(row, seen = {}) {
  if (!row) return false
  // Blank is unknown — "" is not the year 0 — except for the stored title:
  // a note that has lost its title must not answer to every title, since
  // these checks stand in front of a delete. It is refused instead.
  const known = (v) => (v == null || v === '' ? null : v)
  const title = known(seen.title)
  const type = known(seen.type)
  // The year as the title states it where the field is empty, on both
  // sides: "Dune (1984)" edited to "Dune (2021)" is a different release.
  const year = noteYear({ title: seen.title, year: known(seen.year) })
  const rowTitle = known(row.title)
  const rowType = known(row.type)
  const rowYear = noteYear(row)
  if (title != null && (rowTitle == null || !sameTitle(rowTitle, title))) return false
  if (type != null && rowType != null && rowType !== type) return false
  if (year != null && rowYear != null && Number(rowYear) !== Number(year)) return false
  return true
}

/** The open note with this id, if it is still the one that was seen. */
export function openNoteAsSeen(id, seen = {}) {
  if (!Number.isInteger(id)) return null
  const row = get('SELECT * FROM recs WHERE id = ?', id)
  return row && row.status === 'open' && noteIs(row, seen) ? row : null
}

/**
 * Whether a note's link to a work still holds: the one rule, used by the
 * edit route to decide when to sever a link and by the logging routes to
 * decide whether to trust one.
 *
 * A link is trusted on title, because the app made it: the work may well
 * be the provider's fuller name for what the note says ("Blade Runner
 * 2049" for a note that says "Blade Runner"), so the titles are not
 * required to match. What must still agree is the medium and the year —
 * a note re-dated to 2021 is no longer about the 1984 film. A retitle is
 * the edit route's business: it severs the link unless the new title is
 * the old one or the work's.
 */
export function linkHolds(work, note) {
  if (!work || !note) return false
  const type = note.type === 'audiobook' ? 'book' : note.type
  if (type != null && work.type !== type) return false
  return yearsAgree(noteYear(note), noteYear(work))
}

/**
 * The work a note is linked to, if it is still that note's work and the
 * pick being logged is that note: the link holds (above), and the pick
 * names either the note or the work — a pick of something else entirely
 * that happens to share the type and year must not be written over the
 * linked record. Otherwise null, and the pick is resolved by title as if
 * the note were unlinked.
 */
export function linkedWorkFor(own, pick) {
  if (own?.work_id == null) return null
  const w = hydrate(get('SELECT * FROM works WHERE id = ?', own.work_id))
  if (!linkHolds(w, own)) return null
  const type = pick.type === 'audiobook' ? 'book' : pick.type
  if (w.type !== type) return null
  if (!sameTitle(pick.title, own.title) && !sameTitle(pick.title, w.title)) return null
  // The pick against the work, and against the note directly: a year's
  // tolerance is not transitive, so a 2019 note on a 2020 work is not
  // answered by a 2021 pick.
  return yearsAgree(noteYear(pick), noteYear(w)) && yearsAgree(noteYear(pick), noteYear(own)) ? w : null
}

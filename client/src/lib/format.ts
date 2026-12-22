import type { MediaType } from './types'

interface SectionInfoMeta {
  label: string
  singular: string
  verb: string        // what you did: "Watched"
  action: string      // what you are about to do: "Watch"
  done: string        // the tab for things you have finished
  planned: string     // the tab for things you have not
  hue: string
  aspect: string
  icon: string
  path: string
}

export const SECTION_META: Record<MediaType, SectionInfoMeta> = {
  film: { label: 'Films', singular: 'Film', verb: 'Watched', action: 'Watch', done: 'Watched', planned: 'To watch', hue: 'var(--hue-film)', aspect: '2 / 3', icon: 'film', path: '/films' },
  tv: { label: 'TV', singular: 'Show', verb: 'Watched', action: 'Watch', done: 'Watched', planned: 'To watch', hue: 'var(--hue-tv)', aspect: '2 / 3', icon: 'tv', path: '/tv' },
  book: { label: 'Books', singular: 'Book', verb: 'Read', action: 'Read', done: 'Read', planned: 'To read', hue: 'var(--hue-book)', aspect: '2 / 3', icon: 'book', path: '/books' },
  audiobook: { label: 'Audiobooks', singular: 'Audiobook', verb: 'Listened to', action: 'Listen to', done: 'Heard', planned: 'To listen to', hue: 'var(--hue-audiobook)', aspect: '2 / 3', icon: 'headphones', path: '/audiobooks' },
  album: { label: 'Music', singular: 'Album', verb: 'Listened to', action: 'Listen to', done: 'Heard', planned: 'To listen to', hue: 'var(--hue-album)', aspect: '1 / 1', icon: 'disc', path: '/music' },
  /* Not a section of its own: see TYPE_ORDER. The path still resolves, and
     redirects to Music, so old links and bookmarks keep working. */
  track: { label: 'Tracks', singular: 'Track', verb: 'Listened to', action: 'Listen to', done: 'Heard', planned: 'To listen to', hue: 'var(--hue-track)', aspect: '1 / 1', icon: 'note', path: '/tracks' },
  podcast: { label: 'Podcasts', singular: 'Podcast', verb: 'Listened to', action: 'Listen to', done: 'Heard', planned: 'To listen to', hue: 'var(--hue-podcast)', aspect: '1 / 1', icon: 'mic', path: '/podcasts' },
  game: { label: 'Games', singular: 'Game', verb: 'Played', action: 'Play', done: 'Played', planned: 'To play', hue: 'var(--hue-game)', aspect: '2 / 3', icon: 'gamepad', path: '/games' },
  // Board game boxes are photographed square far more often than not.
  boardgame: { label: 'Board games', singular: 'Board game', verb: 'Played', action: 'Play', done: 'Played', planned: 'To play', hue: 'var(--hue-boardgame)', aspect: '1 / 1', icon: 'dice', path: '/boardgames' },
}

/*
 * Audiobooks are not a separate library: a book is a book, and whether you
 * read or listened to it is recorded on the entry. The type survives in the
 * data model so old imports and links still resolve, but it is not a section.
 */
/*
 * Audiobooks sit next to books rather than inside them. One book is still one
 * work — the shelves are built from how you took it in, so a title you read
 * and also listened to appears on both.
 */
/*
 * Tracks are not a section any more.
 *
 * A track, an album and the artist who made them are one interest at three
 * distances — and as separate shelves it read as six thousand songs in one
 * and a single album in another. Music holds all of it, and which kind of
 * thing you are looking at is a filter inside it. The type survives in the
 * data and on a card; it is simply not a place to go any more.
 */
export const TYPE_ORDER: MediaType[] = ['film', 'tv', 'book', 'audiobook', 'album', 'podcast', 'game', 'boardgame']

export function typeOf(path: string): MediaType | null {
  const hit = TYPE_ORDER.find((t) => SECTION_META[t].path === path)
  return hit ?? null
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function fmtDate(iso: string | null | undefined, opts: { year?: boolean } = {}) {
  if (!iso) return ''
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  if (!y) return iso
  const day = d ? `${d} ` : ''
  const month = m ? `${MONTHS[m - 1]}` : ''
  return `${day}${month}${opts.year === false ? '' : ` ${y}`}`.trim()
}

export function fmtMonth(ym: string) {
  const [y, m] = ym.split('-').map(Number)
  return `${MONTHS[(m || 1) - 1]} ${String(y).slice(2)}`
}

export function relDate(iso: string | null | undefined) {
  if (!iso) return 'date unknown'
  const then = new Date(iso + 'T12:00:00').getTime()
  const days = Math.round((Date.now() - then) / 86400000)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 7) return `${days} days ago`
  if (days < 31) return `${Math.round(days / 7)} week${days < 14 ? '' : 's'} ago`
  if (days < 365) return `${Math.round(days / 30)} months ago`
  const years = days / 365
  return years < 1.5 ? 'a year ago' : `${Math.round(years)} years ago`
}

export function fmtRuntime(mins: number | null | undefined) {
  if (!mins) return ''
  if (mins < 60) return `${mins}m`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m ? `${h}h ${m}m` : `${h}h`
}

export function fmtNumber(n: number | null | undefined) {
  if (n === null || n === undefined) return '—'
  return n.toLocaleString('en-GB')
}

export function fmtRating(r: number | null | undefined) {
  if (r === null || r === undefined) return '—'
  return (Math.round(r * 10) / 10).toFixed(1)
}

export function creatorLine(creators: { role?: string; name: string }[] | undefined, max = 2) {
  if (!creators?.length) return ''
  return creators.filter((c) => c.role !== 'Cast').slice(0, max).map((c) => c.name).join(', ')
}

export function statusLabel(status: string | null | undefined, type: MediaType) {
  switch (status) {
    case 'in_progress': return type === 'book' || type === 'audiobook' ? 'Reading' : type === 'game' ? 'Playing' : 'Watching'
    case 'abandoned': return 'Abandoned'
    case 'planned': return 'Planned'
    default: return null
  }
}

export function greeting() {
  const h = new Date().getHours()
  if (h < 5) return 'Still up'
  if (h < 12) return 'Good morning'
  if (h < 18) return 'Good afternoon'
  return 'Good evening'
}

/*
 * Today, where you are. toISOString() is UTC, which in British Summer Time is
 * an hour behind: a film finished at half past midnight was dated yesterday.
 */
export function todayIso() {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/**
 * The local calendar day of a timestamp the server wrote in UTC — SQLite's
 * datetime('now') and an ISO string with a Z alike. Comparing the first ten
 * characters with todayIso() is wrong for the hour after midnight in summer.
 */
export function localDay(stamp: string | null | undefined) {
  if (!stamp) return null
  const iso = /[zZ]|[+-]\d\d:\d\d$/.test(stamp) ? stamp : stamp.replace(' ', 'T') + 'Z'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return stamp.slice(0, 10)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

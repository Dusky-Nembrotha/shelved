import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Icon } from './Icon'
import { Empty } from './Modal'
import { useFetch } from '../lib/store'
import { fmtDate } from '../lib/format'

/** Is the window at least this wide, now and whenever it changes? */
function useWide(px: number) {
  const [wide, setWide] = useState(() => typeof window !== 'undefined'
    && window.matchMedia(`(min-width: ${px}px)`).matches)
  useEffect(() => {
    const mq = window.matchMedia(`(min-width: ${px}px)`)
    const onChange = () => setWide(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [px])
  return wide
}

interface Why { artist: string | null; tracks: number; reason: string }

export interface Gig {
  id: string
  name: string
  /** Sold out, as the listing site says so — worth knowing before you click. */
  soldOut?: boolean
  source?: string
  artists: string[]
  date: string | null
  time: string | null
  dateTbd: boolean
  venue: string | null
  city: string | null
  url: string | null
  image: string | null
  genres: string[]
  price: { min: number; max: number; currency: string } | null
  why: Why[]
}

interface GigsResponse {
  city: string
  radiusKm: number
  days: number
  counted: number
  knownArtists: number
  yours: Gig[]
  similar: Gig[]
  /** Read and set aside: what was not a gig, and what was not for you. */
  skipped: { notGigs: number; unmatched: number }
  sources: { id: string; label: string; events: number }[]
  warnings: string[]
  needsKey?: boolean
  error?: string
}

function money(price: Gig['price']) {
  if (!price) return null
  try {
    const f = new Intl.NumberFormat('en-GB', { style: 'currency', currency: price.currency, maximumFractionDigits: 0 })
    return price.min === price.max ? f.format(price.min) : `${f.format(price.min)}–${f.format(price.max)}`
  } catch { return null }
}

/**
 * The same gigs, gathered by where they are on.
 *
 * On a phone a single list in date order is exactly right: the next thing
 * you might miss is at the top. On a desktop that list is a narrow ribbon
 * down the left of a very wide screen, so the venues become columns — which
 * also answers a question the flat list cannot: what is coming up at the
 * Beacon?
 *
 * Venues keep the order their earliest gig had, so the soonest is first
 * wherever you look.
 */
function byVenue(gigs: Gig[]) {
  const groups = new Map<string, Gig[]>()
  for (const g of gigs) {
    const key = g.venue || 'Venue to be confirmed'
    const list = groups.get(key)
    if (list) list.push(g)
    else groups.set(key, [g])
  }
  return [...groups.entries()]
}

function GigList({ gigs, columns }: { gigs: Gig[]; columns: boolean }) {
  if (!columns) {
    return (
      <div className="u-col" style={{ gap: 8 }}>
        {gigs.map((g) => <GigRow key={g.id} gig={g} />)}
      </div>
    )
  }
  return (
    <div className="gigcols">
      {byVenue(gigs).map(([venue, list]) => (
        <section key={venue} className="gigcol">
          <h3 className="gigcol__head">
            {venue}
            <span className="u-xs u-mut"> · {list.length}</span>
          </h3>
          <div className="u-col" style={{ gap: 8 }}>
            {list.map((g) => <GigRow key={g.id} gig={g} inColumn />)}
          </div>
        </section>
      ))}
    </div>
  )
}

function GigRow({ gig, inColumn }: { gig: Gig; inColumn?: boolean }) {
  const when = gig.date ? fmtDate(gig.date) : 'Date to be confirmed'
  const title = gig.artists.length ? gig.artists.slice(0, 2).join(' + ') : gig.name
  return (
    <a className="gig" href={gig.url || undefined} target="_blank" rel="noreferrer">
      <span className="gig__art">
        {gig.image
          ? <img src={gig.image} alt="" loading="lazy" />
          : <Icon name="note" size={18} />}
      </span>
      <span className="gig__body">
        <span className="gig__title u-trunc">{title}</span>
        <span className="gig__where u-trunc u-sm u-dim">
          {inColumn
            ? (gig.soldOut ? 'Sold out' : (gig.genres?.slice(0, 2).join(' · ') || gig.city || ''))
            : ([gig.venue, gig.city].filter(Boolean).join(' · ') || 'Venue to be confirmed')}
          {!inColumn && gig.soldOut ? <span className="u-mut"> · sold out</span> : null}
        </span>
        <span className="chiprow">
          {gig.why.slice(0, 2).map((w, i) => (
            <span key={i} className="chip chip--why"><Icon name="sparkle" size={11} /> {w.reason}</span>
          ))}
        </span>
      </span>
      <span className="gig__when u-col">
        <span className="gig__date u-tnum">{when}</span>
        {gig.time && <span className="u-xs u-mut u-tnum">{gig.time.slice(0, 5)}</span>}
        {money(gig.price) && <span className="u-xs u-mut">{money(gig.price)}</span>}
        <Icon name="external" size={12} />
      </span>
    </a>
  )
}

/**
 * What is on near you that you would want to be at.
 *
 * Two lists, deliberately not merged. The first is arithmetic — these are
 * bands whose records are on your shelves — and is ordered by date, because
 * the useful question is what you are about to miss. The second is a guess
 * from genre, ordered by how good a guess it is.
 */
export function Gigs() {
  /*
   * `error` is read, not just `data`. The route goes out of its way to
   * explain a rejected key — and the fetch helper throws on any non-2xx, so
   * reading only `data` turned that explanation into "nothing on near you",
   * which is the one message that would send you looking in the wrong place.
   */
  const { data, loading, error } = useFetch<GigsResponse>('/gigs', [])
  /* Wide enough for columns. Watched rather than measured once, so turning a
     tablet sideways rearranges the page rather than leaving it wrong. */
  const wide = useWide(900)

  if (loading) {
    return (
      <div className="u-col" style={{ gap: 10, marginTop: 14 }}>
        {Array.from({ length: 6 }, (_, i) => <div key={i} className="skel" style={{ height: 76, borderRadius: 14 }} />)}
      </div>
    )
  }

  if (data?.needsKey) {
    return (
      <Empty
        icon="mic"
        title="Gigs needs a Ticketmaster key"
        action={(
          <div className="u-row u-wrap" style={{ gap: 8 }}>
            <Link className="btn btn--primary" to="/connections"><Icon name="key" size={14} /> Add the key</Link>
            <Link className="btn" to="/settings">Change the town</Link>
          </div>
        )}
      >
        It is free and takes a minute: sign up at <strong>developer.ticketmaster.com</strong>, add an app,
        then paste its Consumer Key into Connections. Nothing else changes — the key is only used to ask
        what is on near {data.city}.
      </Empty>
    )
  }

  if (error || data?.error) {
    const message = error || data?.error || ''
    const keyProblem = /key/i.test(message)
    return (
      <Empty
        icon="x"
        title={keyProblem ? 'That key was refused' : 'The listings did not answer'}
        action={keyProblem
          ? <Link className="btn btn--primary" to="/connections"><Icon name="key" size={14} /> Check the key</Link>
          : undefined}
      >
        {message}
      </Empty>
    )
  }

  const yours = data?.yours ?? []
  const similar = data?.similar ?? []

  if (!yours.length && !similar.length) {
    return (
      <Empty icon="mic" title={`Nothing for you near ${data?.city ?? 'you'}`}>
        {data?.counted
          ? `Read ${data.counted} listings for the next ${data.days} days. None of them are bands you listen to,`
            + ' and none of the rest came out looking like your taste.'
          : 'No listings came back for that town. Check the town and the distance in Settings.'}
      </Empty>
    )
  }

  return (
    <div className="u-col" style={{ gap: 20, marginTop: 10 }}>
      {yours.length > 0 && (
        <div className="u-col" style={{ gap: 8 }}>
          <span className="u-caps">Artists you listen to</span>
          <GigList gigs={yours} columns={wide} />
        </div>
      )}

      {similar.length > 0 && (
        <div className="u-col" style={{ gap: 8 }}>
          <span className="u-caps">Your sort of thing</span>
          <span className="u-xs u-mut" style={{ marginTop: -4 }}>
            Matched on genre rather than on anything you have listened to — a guess, not a fact.
          </span>
          <GigList gigs={similar} columns={wide} />
        </div>
      )}

      {/* Where it came from, and anything that went wrong getting it. A
          scraper that quietly stops reads exactly like a quiet month. */}
      <div className="u-col" style={{ gap: 4 }}>
        <p className="u-xs u-mut" style={{ margin: 0 }}>
          {data?.counted} gigs {(data?.sources ?? []).some((s) => s.id === 'ticketmaster')
            ? `within ${data?.radiusKm}km of ${data?.city}`
            : `in ${data?.city}`} over the next {data?.days} days, from{' '}
          {(data?.sources ?? []).map((s) => s.label).join(' and ') || 'nowhere'}.
          {(data?.sources ?? []).some((s) => s.id === 'headfirst') && !(data?.sources ?? []).some((s) => s.id === 'ticketmaster')
            ? ' Without a Ticketmaster key there are no genres to guess from, so only artists you already listen to can be picked out.'
            : ''}
        </p>
        {data?.skipped && (data.skipped.notGigs + data.skipped.unmatched) > 0 && (
          <p className="u-xs u-mut" style={{ margin: 0 }}>
            Set aside: {data.skipped.unmatched} gigs by bands with no connection to your library
            {data.skipped.notGigs > 0 ? `, and ${data.skipped.notGigs} club nights, exhibitions and the like` : ''}.
          </p>
        )}
        {(data?.warnings ?? []).map((w, i) => (
          <p key={i} className="u-xs" style={{ margin: 0, color: 'var(--warn, var(--ink-3))' }}>⚠ {w}</p>
        ))}
      </div>
    </div>
  )
}

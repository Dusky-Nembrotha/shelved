import { fetchJson } from '../lib/http.js'
import { setting } from '../lib/settings.js'

/**
 * Skiddle's listings, which cover the promoters Headfirst does not.
 *
 * A third source rather than a replacement: between them, Headfirst has the
 * city's own venues, the venue sites have what their owners sell directly,
 * and Skiddle has whatever its ticketing arm handles. They overlap heavily
 * and each carries a few dozen the others do not.
 *
 * What none of them has is the O2 Academy's big tours, which sell through
 * Ticketmaster alone — checked by searching Skiddle for two of them.
 *
 * The key is free and per-person; it lives in the settings table, never in
 * the repository, which is public.
 */

const BASE = process.env.SHELVED_SKIDDLE_BASE || 'https://www.skiddle.com/api/v1'

/* Bristol, for want of a geocoder; other towns fall back to a keyword search. */
const PLACES = {
  bristol: { lat: 51.4545, lon: -2.5879 },
}

export function hasKey() {
  return Boolean(setting('skiddle_api_key'))
}

const KM_PER_MILE = 1.609

/*
 * Skiddle answers with strings where a flag is meant: cancelled comes back
 * as "0", which is a perfectly truthy JavaScript value and quietly threw
 * away every single event. Anything that means no, means no.
 */
function flag(value) {
  if (value === undefined || value === null) return false
  const v = String(value).trim().toLowerCase()
  return !(v === '' || v === '0' || v === 'false' || v === 'no')
}

function normalise(ev) {
  if (!ev?.eventname || !ev?.date) return null
  const venue = ev.venue || {}
  /*
   * Their event names carry the listing's own furniture — "Horace Andy &
   * Dub Ashante Band, Wed 9th December" — and the date on the end is not
   * part of anybody's name.
   */
  const name = String(ev.eventname)
    .replace(/,\s*(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\s+\d{1,2}(?:st|nd|rd|th)?\s+[a-z]+.*$/i, '')
    .trim()
  return {
    id: `sk${ev.id}`,
    name,
    venue: venue.name || null,
    venueSlug: `skiddle-${String(venue.id || '')}`,
    date: String(ev.date).slice(0, 10),
    url: ev.link || null,
    image: ev.largeimageurl || ev.imageurl || null,
    soldOut: flag(ev.soldout) || /sold\s*out/i.test(String(ev.tickets || '')),
    cancelled: flag(ev.cancelled),
    /* Skiddle's own genre tags, where the event carries any. */
    genres: (ev.genres || []).map((g) => g?.name).filter(Boolean),
    source: 'skiddle',
  }
}

/**
 * Live music near a town, between now and `days` ahead.
 *
 * eventcode LIVE is their gigs; club nights, comedy and the rest have codes
 * of their own and are not what this tab is for.
 */
export async function gigs({ city = 'Bristol', radiusKm = 40, days = 540, today = new Date() } = {}) {
  const key = setting('skiddle_api_key')
  if (!key) return { events: [], warnings: [] }

  const place = PLACES[String(city).trim().toLowerCase()]
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const iso = (d) => d.toISOString().slice(0, 10)
  const until = new Date(start.getTime() + days * 86400000)

  const warnings = []
  const out = []
  const PAGE = 100

  for (let offset = 0; offset < 600; offset += PAGE) {
    const params = new URLSearchParams({
      api_key: key,
      eventcode: 'LIVE',
      minDate: iso(start),
      maxDate: iso(until),
      limit: String(PAGE),
      offset: String(offset),
      order: 'date',
    })
    if (place) {
      params.set('latitude', String(place.lat))
      params.set('longitude', String(place.lon))
      // Theirs is in miles; ours is the distance you would actually travel.
      params.set('radius', String(Math.max(1, Math.round(radiusKm / KM_PER_MILE))))
    } else {
      params.set('keyword', city)
    }

    let data
    try {
      data = await fetchJson(`${BASE}/events/search/?${params}`, { ttlSeconds: 60 * 60 * 6 })
    } catch (err) {
      warnings.push(`Skiddle did not answer: ${String(err.message).replace(/api_key=[^&\s]+/gi, 'api_key=…').slice(0, 120)}`)
      break
    }
    if (data?.error && data.error !== 0) {
      warnings.push(`Skiddle refused the request (${data.error}). Check the key in Connections.`)
      break
    }

    const page = (data?.results || []).map(normalise).filter(Boolean)
    out.push(...page)
    if (page.length < PAGE) break
  }

  return {
    events: out.filter((e) => !e.cancelled),
    warnings,
  }
}

import { warmRecommendations } from './recommend.js'

/**
 * Suggestions, worked out before you ask for them.
 *
 * A list takes a minute or two to build: hundreds of candidates fetched from
 * the providers, scored against a profile built from every entry in the
 * library. That is fine once a day and intolerable while somebody waits for
 * a tab to open — and it was happening on nearly every visit, because the
 * cache is keyed on a fingerprint of the whole library, so logging one film
 * invalidated the suggestions for everything.
 *
 * Two halves fix that. The page now hands back the previous list at once and
 * refreshes behind it (see recommend.js), and this keeps the previous list
 * from being very previous: a pass at boot, and one every few hours after.
 *
 * It is deliberately quiet and deliberately slow — one type at a time, never
 * two at once, and only types that have anything in them.
 */

const FIRST_RUN_DELAY_MS = 5 * 60 * 1000
const EVERY_MS = 6 * 60 * 60 * 1000

let running = false

export async function warmNow(reason = 'scheduled') {
  if (running) return
  running = true
  const began = Date.now()
  try {
    const done = await warmRecommendations()
    if (done.length) {
      console.log(`  suggestions (${reason}): ${done.join(', ')} — ${Math.round((Date.now() - began) / 1000)}s total`)
    }
  } catch (err) {
    console.log(`  suggestions: warm-up failed — ${err.message}`)
  } finally {
    running = false
  }
}

export function startRecWarmer() {
  /* After the gig warmer and well after boot: nothing here is urgent, and a
     restart should not spend its first minute on the providers. */
  setTimeout(() => { void warmNow('at boot') }, FIRST_RUN_DELAY_MS).unref()
  setInterval(() => { void warmNow() }, EVERY_MS).unref()
}

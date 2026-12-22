import { useEffect, useRef } from 'react'

/**
 * Make the back gesture close an overlay instead of leaving the page.
 *
 * On a phone, back is how you dismiss things. Without this, opening search and
 * pressing back throws away whatever you were looking at.
 *
 * The approach is to push a history entry when the overlay opens, so there is
 * something for back to pop, and to pop it again if the overlay is closed any
 * other way — leaving the stack as it was found.
 *
 * The entries are shared property, so who is open is kept in one place. Back
 * closes only the overlay on top: a cover chooser over a half-written review
 * must not take the review with it. And an entry whose overlay has gone is
 * stale, to be taken over by the next one to open (search, then details, then
 * the form is one entry, not three) or else tidied away.
 */
const open: { id: string; close: () => void }[] = []

// Ids outlive the page in history.state, so a reload must not reuse them.
const session = Math.random().toString(36).slice(2)
let nextId = 1

const current = (): string | undefined => window.history.state?.shelvedOverlay
const isStale = () => {
  const id = current()
  return id != null && !open.some((o) => o.id === id)
}

/** Give an overlay the entry back will pop: a stale one if there is one. */
function mark(id: string) {
  const state = { ...window.history.state, shelvedOverlay: id }
  if (isStale()) window.history.replaceState(state, '')
  else window.history.pushState(state, '')
}

// Set while a back() of our own is on its way, so it is not taken for yours.
let tidying: ReturnType<typeof setTimeout> | null = null

/*
 * Deferred, and checked when it runs: `history.back()` is asynchronous, and by
 * then another overlay may have taken the entry over, or a navigation put its
 * own on top, and going back would close the one or undo the other.
 */
function tidy() {
  setTimeout(() => {
    if (tidying || !isStale()) return
    // Given up on if it never lands, or the next real back would be ignored.
    tidying = setTimeout(() => { tidying = null }, 1000)
    window.history.back()
  }, 0)
}

window.addEventListener('popstate', () => {
  const ours = tidying !== null
  if (tidying) clearTimeout(tidying)
  tidying = null

  const top = open[open.length - 1]
  // Landed on the entry of the overlay on top: what was above it has gone.
  if (top && current() === top.id) return
  if (ours) {
    // Two that closed together leave two entries.
    if (isStale()) tidy()
    // One that opened while we were on our way back has just lost its entry.
    else if (top) mark(top.id)
    return
  }
  if (!top) return
  open.pop()
  top.close()
})

export function useCloseOnBack(isOpen: boolean, close: () => void) {
  // Kept in a ref so a new closure each render does not re-run the effect and
  // push a second history entry.
  const closeRef = useRef(close)
  closeRef.current = close

  useEffect(() => {
    if (!isOpen) return

    const id = `${session}-${nextId++}`
    mark(id)
    open.push({ id, close: () => closeRef.current() })

    return () => {
      const at = open.findIndex((o) => o.id === id)
      // Already gone if back closed it, and its entry with it.
      if (at < 0) return
      open.splice(at, 1)
      tidy()
    }
  }, [isOpen])
}

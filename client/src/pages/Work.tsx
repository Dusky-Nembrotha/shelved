import { useEffect, useRef, useState } from 'react'
import { FormatPick, BookFormat } from '../components/FormatPick'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Icon } from '../components/Icon'
import { Stars } from '../components/Stars'
import { PosterArt, PosterCard } from '../components/Poster'
import { Row } from '../components/Row'
import { Modal } from '../components/Modal'
import { api } from '../lib/api'
import { coverColours } from '../lib/coverColour'
import { artworkUrl } from '../lib/img'
import { ArtworkPicker } from '../components/ArtworkPicker'
import { Preview } from '../components/Preview'
import { CreatorSheet } from '../components/CreatorSheet'
import { Seasons } from '../components/Seasons'
import type { PreviewTarget } from '../components/Preview'
import { useApp, useFetch } from '../lib/store'
import { SECTION_META, fmtDate, fmtRuntime, relDate, statusLabel, todayIso, localDay } from '../lib/format'
import type { Entry, Work, WorkCard, WorkRec, MediaType } from '../lib/types'

export function WorkPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { openLog, toast, refresh, version } = useApp()
  // version: logging from this page goes through the app-wide refresh, and
  // the page must follow it or its entry count is stale — which matters once
  // a sheet on it can delete "the entries you can see".
  const { data, loading, reload, setData } = useFetch<{ work: Work; related: WorkCard[]; rec: WorkRec | null }>(id ? `/works/${id}` : null, [id, version])
  const [editing, setEditing] = useState<Entry | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  // The "put it back on the list" sheet.
  const [wanting, setWanting] = useState(false)
  // The hero takes its colour from the artwork it is sitting behind.
  const [tint, setTint] = useState<{ base: string; accent: string } | null>(null)
  const [pickingArt, setPickingArt] = useState(false)
  // Titles the series row is already showing, so they are not repeated below.
  const [inSeries, setInSeries] = useState<Set<number>>(new Set())
  // Whose card is open, if any.
  const [creator, setCreator] = useState<string | null>(null)
  const poster = data?.work?.poster_url ?? null

  useEffect(() => {
    setTint(null)
    if (!poster) return
    let live = true
    void coverColours(artworkUrl(poster) || poster).then((c) => { if (live && c) setTint(c) })
    return () => { live = false }
  }, [poster])

  // The skeleton is for the first load only. A refetch behind an open sheet
  // must not replace the page, or the sheet unmounts and comes back with its
  // defaults — which for a sheet that deletes things is the worst reset.
  if (loading && !data) {
    return (
      <div className="page page--flush">
        <div className="skel" style={{ height: 320, borderRadius: 0 }} />
        <div style={{ padding: '20px var(--gutter)' }}>
          <div className="skel" style={{ height: 26, width: 280 }} />
        </div>
      </div>
    )
  }
  if (!data) return <div className="page"><p className="u-mut">Could not load that title.</p></div>

  const { work, related, rec } = data
  const relatedElsewhere = related.filter((w) => !inSeries.has(w.id))
  const meta = SECTION_META[work.type]
  // The list a note lives on is the note's type: an audiobook note is filed
  // under audiobooks even though its work is shelved as a book.
  const noteMeta = SECTION_META[rec?.type ?? work.type] ?? meta
  // /tracks only redirects to /music, dropping the tab; the list is Music's.
  const listPath = noteMeta.path === '/tracks' ? SECTION_META.album.path : noteMeta.path
  const latest = work.entries[0]
  /*
   * How many distinct series were logged. An import writes a row per season,
   * which is useful history but reads as repeat viewings unless it is said
   * out loud that it is not.
   */
  const loggedSeasons = new Set(
    work.entries.map((e) => e.season).filter((s): s is number => s != null),
  ).size
  const cast = work.creators.filter((c) => c.role === 'Cast')
  const makers = work.creators.filter((c) => c.role !== 'Cast')
  const links = buildLinks(work)

  async function rate(entryId: number, rating: number | null) {
    try {
      const updated = await api.patch<Work>(`/entries/${entryId}`, { rating })
      setData({ work: updated, related, rec })
      toast(rating == null ? 'Rating cleared' : `Rated ${rating}★`)
      void refresh()
    } catch (err) { toast((err as Error).message, 'error') }
  }

  async function removeEntry(entryId: number) {
    try {
      await api.del(`/entries/${entryId}`)
      toast('Entry removed')
      reload()
      void refresh()
    } catch (err) { toast((err as Error).message, 'error') }
  }

  async function refreshMetadata() {
    try {
      await api.post(`/works/${work.id}/refresh`)
      toast('Looking it up again — reload in a moment', 'info')
      setTimeout(reload, 4000)
    } catch (err) { toast((err as Error).message, 'error') }
  }

  /*
   * Back to wanting it. The sheet asks what to do with the evidence: a tick
   * made by mistake leaves a log entry and, if the title was not in the
   * library before, a record with nothing logged against it that would sit
   * on the shelf as though it were.
   */
  async function want(dropEntries: boolean, dropWork: boolean, sawEntries: number, sawLists: number, seen: SeenWork) {
    try {
      await api.post(`/works/${work.id}/want`, {
        drop_entries: dropEntries, drop_work: dropWork, expect_entries: sawEntries, expect_lists: sawLists,
        // Which record the sheet showed, so a reused id cannot stand in for it.
        expect_work: seen,
      })
      toast(`${work.title} is on your ${noteMeta.planned.toLowerCase().replace(/ /g, '-')} list`)
      setWanting(false)
      void refresh()
      if (dropWork) navigate(`${listPath}?tab=planned`)
      else reload()
    } catch (err) { toast((err as Error).message, 'error') }
  }

  async function removeWork() {
    try {
      await api.del(`/works/${work.id}`)
      toast(`${work.title} removed from your library`)
      void refresh()
      navigate(meta.path)
    } catch (err) { toast((err as Error).message, 'error') }
  }

  return (
    <div
      className={`page page--flush workpage${tint ? ' is-tinted' : ''}`}
      style={tint ? ({ ['--cover-base' as string]: tint.base, ['--cover-accent' as string]: tint.accent }) : undefined}
    >
      <div
        className="workpanel"
        style={tint ? ({ ['--cover-base' as string]: tint.base, ['--cover-accent' as string]: tint.accent }) : undefined}
      >
      {creator && <CreatorSheet name={creator} type={work.type} onClose={() => setCreator(null)} />}

      <Link to={meta.path} className="workclose" aria-label={`Back to ${meta.label}`} title={`Back to ${meta.label}`}>
        <Icon name="x" size={18} />
      </Link>
      <div className={`workhero${tint ? ' is-tinted' : ''}`}>
        <div className="workhero__bg" style={{ backgroundImage: work.backdrop_url || work.poster_url ? `url(${artworkUrl(work.backdrop_url || work.poster_url)})` : undefined }} />
        <div className="workhero__scrim" />
        <div className="workhero__inner">
          <div className="workhero__poster">
            <PosterArt src={work.poster_url} title={work.title} type={work.type} aspect={meta.aspect} />
            <button className="btn btn--sm changeart" onClick={() => setPickingArt(true)}>
              <Icon name="pencil" size={12} /> Change cover
            </button>
          </div>
          <div className="workhero__body">
            <div className="u-row u-wrap" style={{ gap: 8 }}>
              <Link to={meta.path} className="pill pill--accent">{meta.label}</Link>
              {work.stats.status && statusLabel(work.stats.status, work.type) && (
                <span className="pill pill--warn">{statusLabel(work.stats.status, work.type)}</span>
              )}
              {work.entries.length > 1 && <span className="pill">{work.entries.length} entries</span>}
            </div>
            <h1>{work.title}</h1>
            <div className="u-row u-wrap u-sm u-dim" style={{ gap: 10 }}>
              {work.year && <span className="u-tnum">{work.year}</span>}
              {work.runtime ? <span>{fmtRuntime(work.runtime)}</span> : null}
              {work.pages ? <span>{work.pages} pages</span> : null}
              {work.seasons ? <span>{work.seasons} season{work.seasons === 1 ? '' : 's'}</span> : null}
              {work.language && <span style={{ textTransform: 'uppercase' }}>{work.language}</span>}
            </div>
            {makers.length > 0 && (
              <div className="u-sm" style={{ marginTop: 2 }}>
                {groupRoles(makers).map((g) => (
                  <div key={g.role} className="u-row" style={{ gap: 6, alignItems: 'baseline' }}>
                    <span className="u-xs u-mut" style={{ minWidth: 72 }}>{g.role}</span>
                    <span className="u-grow">
                      {g.names.map((n, i) => (
                        <span key={n}>
                          {i > 0 && <span className="u-mut">, </span>}
                          <button className="linkish" onClick={() => setCreator(n)}>{n}</button>
                        </span>
                      ))}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <PublicRatings workId={work.id} />

            <div className="workhero__rate">
              <div className="u-col" style={{ gap: 5 }}>
                <span className="u-caps">Your rating</span>
                {latest
                  ? <Stars value={latest.rating} size={30} onChange={(r) => rate(latest.id, r)} showValue />
                  : <span className="u-sm u-mut">Not logged yet</span>}
                {latest && (
                  <span className="u-row u-xs u-mut" style={{ gap: 7 }}>
                    <span>
                      {meta.verb} {latest.consumed_on ? fmtDate(latest.consumed_on) : 'at some point'}
                      {work.entries.length > 1 ? ` · ${work.entries.length} log entries` : ''}
                    </span>
                    <button className="linkish" onClick={() => setEditing(latest)}>edit</button>
                  </span>
                )}
              </div>
              <div className="u-row u-wrap" style={{ gap: 8 }}>
                <button className="btn btn--primary" onClick={() => openLog({ kind: 'work', work })}>
                  <Icon name="plus" size={15} /> {work.entries.length ? `${meta.verb} again` : `${meta.verb} it`}
                </button>
                {/*
                  * A note with no type is on no list, whatever its status, so
                  * the link would point at a list it is not on; the button
                  * puts it there instead.
                  */}
                {rec?.status === 'open' && rec.type ? (
                  <Link to={`${listPath}?tab=planned`} className="pill pill--good" style={{ alignSelf: 'center' }}>
                    On your {noteMeta.planned.toLowerCase().replace(/ /g, '-')} list
                  </Link>
                ) : (
                  <button className="btn" onClick={() => setWanting(true)} title={`Put ${work.title} on your ${noteMeta.planned.toLowerCase().replace(/ /g, '-')} list`}>
                    <Icon name="inbox" size={14} /> {rec ? `Back on the ${noteMeta.planned.toLowerCase().replace(/ /g, '-')} list` : noteMeta.planned}
                  </button>
                )}

                {links.map((l) => (
                  <a key={l.label} className="btn btn--ghost" href={l.href} target="_blank" rel="noreferrer">
                    {l.label} <Icon name="external" size={13} />
                  </a>
                ))}
                <button className="btn btn--ghost btn--sm" onClick={refreshMetadata} title="Wrong artwork or details? Look it up again">
                  <Icon name="refresh" size={14} />
                </button>
                <button className="btn btn--ghost btn--sm" onClick={() => setConfirmDelete(true)} title="Remove from library">
                  <Icon name="trash" size={14} />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="workbody">
        <div className="workbody__main">
          {work.overview && <Synopsis text={work.overview} />}

          <SeriesRow work={work} onTitles={setInSeries} />

          {/* Whatever the series row already showed has no business appearing
              again two rows further down. */}
          {relatedElsewhere.length > 0 && (
            <Row title="More like this in your library" cardWidth={140}>
              {relatedElsewhere.map((w) => <PosterCard key={w.id} work={w} aspect={SECTION_META[w.type].aspect} />)}
            </Row>
          )}
        </div>

        <aside className="workbody__side">
          {/*
            * Every log entry, not only the newest.
            *
            * The page used to show "4 times" and offer an edit link for the
            * most recent one alone, which left the other three unreachable —
            * no way to correct a date, a rating, or to delete a row an import
            * got wrong. A diary you cannot amend is not much of a diary.
            */}
          {work.entries.length > 1 && (
            <div className="card">
              <div className="u-caps" style={{ marginBottom: 10 }}>
                {work.type === 'tv' ? 'Watch history' : 'Your log'}
              </div>
              <div className="u-col" style={{ gap: 2 }}>
                {work.entries.map((e) => (
                  <button key={e.id} type="button" className="logrow" onClick={() => setEditing(e)}>
                    <span className="logrow__when u-tnum">
                      {e.consumed_on ? fmtDate(e.consumed_on) : 'no date'}
                    </span>
                    <span className="logrow__what u-trunc">
                      {e.season != null ? `Series ${e.season}` : ''}
                      {e.season != null && e.episode != null ? ' · ' : ''}
                      {e.episode != null ? `Episode ${e.episode}` : ''}
                      {e.is_repeat ? (e.season != null || e.episode != null ? ' · again' : 'Again') : ''}
                      {e.season == null && e.episode == null && !e.is_repeat ? (e.status === 'completed' ? '' : e.status) : ''}
                    </span>
                    {e.rating != null && <span className="logrow__rating u-tnum">{e.rating}★</span>}
                    <Icon name="pencil" size={12} className="logrow__edit" />
                  </button>
                ))}
              </div>
              <p className="u-xs u-mut" style={{ margin: '9px 0 0' }}>
                {loggedSeasons > 1
                  ? `${loggedSeasons} series logged separately — one watch-through, not ${loggedSeasons} of them. `
                  : ''}
                Tap any line to change its date or rating, or to remove it.
              </p>
            </div>
          )}

          <WhereToWatch workId={work.id} type={work.type} />
          {work.type === 'tv' && <Seasons workId={work.id} onChanged={reload} />}
          <div className="card">
            <div className="u-caps" style={{ marginBottom: 10 }}>Details</div>
            <dl className="deflist">
              {work.genres.length > 0 && (
                <>
                  <dt>Genres</dt>
                  <dd className="chiprow">
                    {work.genres.map((g) => (
                      <Link key={g} to={`${meta.path}?genre=${encodeURIComponent(g)}`} className="chip">{g}</Link>
                    ))}
                  </dd>
                </>
              )}
              {work.release_date && (<><dt>Released</dt><dd>{fmtDate(work.release_date)}</dd></>)}
              {work.stats.last && (<><dt>Last {meta.verb.toLowerCase()}</dt><dd>{relDate(work.stats.last)}</dd></>)}
              {work.metadata?.narrators?.length ? (<><dt>Narrator</dt><dd>{work.metadata.narrators.join(', ')}</dd></>) : null}
              {work.metadata?.series ? (<><dt>Series</dt><dd>{work.metadata.series}</dd></>) : null}
              {work.metadata?.play_count ? (<><dt>Plays</dt><dd className="u-tnum">{work.metadata.play_count}</dd></>) : null}
              {work.metadata?.provider ? (<><dt>Metadata</dt><dd style={{ textTransform: 'capitalize' }}>{work.metadata.provider}</dd></>) : null}
            </dl>
          </div>

          {cast.length > 0 && (
            <div className="card">
              <div className="u-caps" style={{ marginBottom: 10 }}>Cast</div>
              <div className="u-col" style={{ gap: 6 }}>
                {cast.slice(0, 8).map((c) => <span key={c.name} className="u-sm u-dim">{c.name}</span>)}
              </div>
            </div>
          )}

          {work.lists.length > 0 && (
            <div className="card">
              <div className="u-caps" style={{ marginBottom: 10 }}>On your lists</div>
              <div className="chiprow">
                {/* Lists have no page of their own at the moment, so these name
                    the list rather than pretending to link somewhere. */}
                {work.lists.map((l) => <span key={l.id} className="chip">{l.name}</span>)}
              </div>
            </div>
          )}
        </aside>
      </div>
      </div>

      {editing && (
        <EntryEditor
          entry={editing}
          type={work.type}
          releaseDate={work.release_date || (work.year ? `${work.year}-01-01` : null)}
          onClose={() => setEditing(null)}
          onSaved={(updated) => { setData({ work: updated, related, rec }); setEditing(null); void refresh() }}
          onDelete={() => { void removeEntry(editing.id); setEditing(null) }}
        />
      )}

      {pickingArt && (
        <ArtworkPicker
          workId={work.id}
          onClose={() => setPickingArt(false)}
          onChosen={() => reload()}
        />
      )}

      {wanting && (
        <WantAgain
          work={work}
          rec={rec}
          onClose={() => setWanting(false)}
          onConfirm={want}
        />
      )}

      {confirmDelete && (
        <Modal
          title="Remove from library?"
          onClose={() => setConfirmDelete(false)}
          footer={
            <>
              <button className="btn btn--ghost" onClick={() => setConfirmDelete(false)}>Keep it</button>
              <button className="btn btn--danger" onClick={removeWork}>Remove {work.title}</button>
            </>
          }
        >
          <div className="sheet__body">
            <p className="u-sm u-dim" style={{ margin: 0 }}>
              This deletes <strong>{work.title}</strong> and its {work.entries.length} log
              entr{work.entries.length === 1 ? 'y' : 'ies'}. Re-importing the original export would bring it back.
            </p>
          </div>
        </Modal>
      )}
    </div>
  )
}

/** "I did not mean to tick that" — and what to do with the tick. */
type SeenWork = { title: string; type: MediaType; year: number | null }

function WantAgain({ work, rec, onClose, onConfirm }: {
  work: Work
  rec: WorkRec | null
  onClose: () => void
  onConfirm: (dropEntries: boolean, dropWork: boolean, sawEntries: number, sawLists: number, seen: SeenWork) => Promise<void>
}) {
  // The record as the sheet found it: the server is told, and refuses if
  // the id has come to mean something else.
  const [seen] = useState<SeenWork>({ title: work.title, type: work.type, year: work.year ?? null })
  const meta = SECTION_META[rec?.type ?? work.type] ?? SECTION_META[work.type]
  const shelf = SECTION_META[work.type]
  /*
   * The entries and lists this sheet was opened with, and the counts it
   * sends. If either grows underneath it — something logged or listed
   * elsewhere, then a refetch — the tick that meant "remove the one entry"
   * must not quietly come to mean two, or take it off a list it was not on,
   * so the sheet stops and asks to be opened again.
   */
  const [opened] = useState(work.entries)
  const n = opened.length
  // Deleting the record takes it off every list it was put on, which is not
  // something to do by default, or quietly.
  const [listed] = useState(work.lists)
  const changed = work.entries.length !== n
    || work.lists.length !== listed.length
    || work.lists.some((l) => !listed.some((o) => o.id === l.id))
  /*
   * One entry made today reads as the slip of a thumb and is offered for
   * removal by default; a history of five is a history, and is kept unless
   * you say otherwise.
   */
  const slip = n === 1 && localDay(opened[0].created_at) === todayIso()
  const [dropEntries, setDropEntries] = useState(slip)
  // A record with nothing logged against it is a stranger on the shelf.
  const [dropWork, setDropWork] = useState((n === 0 || slip) && listed.length === 0)
  const [busy, setBusy] = useState(false)
  const goneAfter = n === 0 || dropEntries
  const list = meta.planned.toLowerCase().replace(/ /g, '-')

  return (
    <Modal
      title={rec ? `Back on the ${list} list` : `Add to your ${list} list`}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--ghost" onClick={onClose}>Cancel</button>
          <button
            className="btn btn--primary"
            disabled={busy || changed}
            onClick={async () => { setBusy(true); try { await onConfirm(dropEntries, goneAfter && dropWork, n, listed.length, seen) } finally { setBusy(false) } }}
          >
            {busy ? 'Moving…' : `${meta.planned}`}
          </button>
        </>
      }
    >
      <div className="sheet__body">
        {changed && (
          <p className="u-sm" style={{ margin: 0, color: 'var(--warn, inherit)' }}>
            The log for {work.title} has changed since this opened — close it and open it again.
          </p>
        )}
        <p className="u-sm u-dim" style={{ margin: 0 }}>
          {rec?.status === 'done'
            ? `${work.title} was ticked off your ${list} list${rec.acted_at ? ` on ${fmtDate(localDay(rec.acted_at))}` : ''}. It goes back with its original date.`
            : rec?.status === 'dismissed'
              ? `You once turned ${work.title} down. It goes back on the ${list} list.`
              : `${work.title} goes on your ${list} list.`}
        </p>
        {n > 0 && (
          <label className="u-row" style={{ gap: 10, alignItems: 'flex-start', cursor: 'pointer' }}>
            <input type="checkbox" checked={dropEntries} onChange={(e) => setDropEntries(e.target.checked)} style={{ marginTop: 3 }} />
            <span className="u-col" style={{ gap: 2 }}>
              <span className="u-sm">Remove the log entr{n === 1 ? 'y' : 'ies'}{slip ? ' — it was a slip' : ''}</span>
              <span className="u-xs u-mut">
                {n === 1
                  ? `One entry, ${opened[0].consumed_on ? fmtDate(opened[0].consumed_on) : 'undated'}${opened[0].rating != null ? `, rated ${opened[0].rating}★` : ''}.`
                  : `${n} entries. Keep them if you have really ${meta.verb.toLowerCase()} it and want to log it again.`}
              </span>
            </span>
          </label>
        )}
        {goneAfter && (
          <label className="u-row" style={{ gap: 10, alignItems: 'flex-start', cursor: 'pointer' }}>
            <input type="checkbox" checked={dropWork} onChange={(e) => setDropWork(e.target.checked)} style={{ marginTop: 3 }} />
            <span className="u-col" style={{ gap: 2 }}>
              <span className="u-sm">Take it off the {shelf.label === 'TV' ? 'TV' : shelf.label.toLowerCase()} shelf too</span>
              <span className="u-xs u-mut">
                {listed.length
                  ? `This also takes it off ${listed.map((l) => l.name).join(', ')} — ${listed.length === 1 ? 'the list points' : 'those lists point'} at the record.`
                  : 'Otherwise it stays on the shelf with nothing logged against it. The note keeps its cover.'}
              </span>
            </span>
          </label>
        )}
      </div>
    </Modal>
  )
}

function EntryEditor({ entry, type, releaseDate, onClose, onSaved, onDelete }: {
  entry: Entry
  type: Work['type']
  releaseDate?: string | null
  onClose: () => void
  onSaved: (work: Work) => void
  onDelete: () => void
}) {
  const { toast } = useApp()
  const [rating, setRating] = useState(entry.rating)
  const [date, setDate] = useState(entry.consumed_on || '')
  const [review, setReview] = useState(entry.review || '')
  const [status, setStatus] = useState(entry.status)
  const [progress, setProgress] = useState(entry.progress || '')
  const [repeat, setRepeat] = useState(entry.is_repeat)
  const [liked, setLiked] = useState(entry.liked)
  const [format, setFormat] = useState<BookFormat>((entry.format as BookFormat) || 'book')
  const [saving, setSaving] = useState(false)

  async function save() {
    setSaving(true)
    try {
      const updated = await api.patch<Work>(`/entries/${entry.id}`, {
        rating, consumed_on: date || null, review: review.trim() || null,
        status, progress: progress.trim() || null, is_repeat: repeat, liked,
        format: type === 'book' ? format : null,
      })
      toast('Entry updated')
      onSaved(updated)
    } catch (err) {
      toast((err as Error).message, 'error')
    } finally { setSaving(false) }
  }

  return (
    <Modal
      title="Edit entry"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--ghost btn--danger" onClick={onDelete}>Delete this entry</button>
          <span className="u-grow" />
          <button className="btn btn--ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn--primary" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
        </>
      }
    >
      <div className="sheet__body">
        <div className="u-row u-wrap" style={{ gap: 18 }}>
          <div className="field" style={{ flex: '0 0 auto' }}>
            <label>Rating</label>
            <Stars value={rating} size={26} onChange={setRating} showValue />
          </div>
          <div className="field" style={{ flex: '0 0 auto' }}>
            <label htmlFor="e-date">Date</label>
            <div className="u-row" style={{ gap: 6 }}>
              <input id="e-date" className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} style={{ width: 160 }} />
              {releaseDate && (
                <button
                  className={`chip${date === releaseDate ? ' is-on' : ''}`}
                  onClick={() => setDate(releaseDate)}
                  title={`Set the date to the release date, ${fmtDate(releaseDate)}`}
                >
                  <Icon name="calendar" size={13} /> On release
                </button>
              )}
            </div>
          </div>
          <div className="field" style={{ flex: '0 0 auto' }}>
            <label htmlFor="e-status">Status</label>
            <div className="selectwrap">
              <select id="e-status" className="select" value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: 150 }}>
                <option value="completed">Finished</option>
                <option value="in_progress">In progress</option>
                <option value="abandoned">Gave up</option>
                <option value="planned">Planned</option>
              </select>
            </div>
          </div>
        </div>
        <div className="chiprow">
          {type === 'book' && <FormatPick value={format} onChange={setFormat} />}
          <button className={`chip${repeat ? ' is-on' : ''}`} onClick={() => setRepeat((v) => !v)}>
            <Icon name="repeat" size={13} /> {type === 'book' || type === 'audiobook' ? 'Reread' : 'Rewatch'}
          </button>
          <button className={`chip${liked ? ' is-on' : ''}`} onClick={() => setLiked((v) => !v)}>
            <Icon name="heart" size={13} /> Liked
          </button>
        </div>
        <div className="field">
          <label htmlFor="e-progress">Progress</label>
          <input id="e-progress" className="input" value={progress} onChange={(e) => setProgress(e.target.value)} placeholder="S02E04 · p.218 · 3 plays" />
        </div>
        <div className="field">
          <label htmlFor="e-review">Review</label>
          <textarea id="e-review" className="textarea" value={review} onChange={(e) => setReview(e.target.value)} />
        </div>
      </div>
    </Modal>
  )
}

function groupRoles(creators: { role?: string; name: string }[]) {
  const map = new Map<string, string[]>()
  for (const c of creators) {
    const role = c.role || 'Credits'
    const list = map.get(role) || []
    if (!list.includes(c.name)) list.push(c.name)
    map.set(role, list)
  }
  return [...map.entries()].slice(0, 4).map(([role, names]) => ({ role, names: names.slice(0, 4) }))
}

function buildLinks(work: Work) {
  const out: { label: string; href: string }[] = []
  if (work.imdb_id) out.push({ label: 'IMDb', href: `https://www.imdb.com/title/${work.imdb_id}/` })
  if (work.tmdb_id) out.push({ label: 'TMDB', href: `https://www.themoviedb.org/${work.type === 'tv' ? 'tv' : 'movie'}/${work.tmdb_id}` })
  if (work.metadata?.letterboxd_uri) out.push({ label: 'Letterboxd', href: work.metadata.letterboxd_uri })
  if (work.metadata?.goodreads_url) out.push({ label: 'Goodreads', href: work.metadata.goodreads_url })
  if (work.metadata?.audible_url) out.push({ label: 'Audible', href: work.metadata.audible_url })
  if (work.metadata?.itunes_url) out.push({ label: 'Apple', href: work.metadata.itunes_url })
  // Board games live on BoardGameGeek whatever we hold locally, so that link
  // goes first for them.
  if (work.metadata?.bgg_url) out.unshift({ label: 'BoardGameGeek', href: work.metadata.bgg_url })
  if (work.metadata?.wikipedia) out.push({ label: 'Wikipedia', href: work.metadata.wikipedia })
  // Not Open Library: the ratings strip above already links there, and two
  // buttons to the same page is just clutter.
  return out.slice(0, 3)
}


/**
 * Streaming availability. The data is JustWatch's, reached through TMDB, who
 * license it — which is why JustWatch is credited and linked here.
 */
function WhereToWatch({ workId, type }: { workId: number; type: Work['type'] }) {
  const enabled = type === 'film' || type === 'tv'
  const { data, loading } = useFetch<any>(enabled ? `/works/${workId}/watch` : null, [workId])

  if (!enabled || loading || !data?.available) return null
  const groups = [
    ['Streaming', data.stream],
    ['Free', data.free],
    ['Rent', data.rent],
    ['Buy', data.buy],
  ].filter(([, list]) => (list as any[])?.length) as [string, any[]][]

  if (!groups.length) {
    return (
      <div className="card">
        <div className="u-caps" style={{ marginBottom: 8 }}>Where to watch</div>
        <p className="u-xs u-mut" style={{ margin: 0 }}>
          Nothing streaming in {data.region} right now.
        </p>
      </div>
    )
  }

  return (
    <div className="card">
      <div className="u-spread" style={{ marginBottom: 10 }}>
        <span className="u-caps">Where to watch</span>
        <span className="u-xs u-mut">{data.region}</span>
      </div>
      <div className="u-col" style={{ gap: 12 }}>
        {groups.map(([label, list]) => (
          <div key={label} className="u-col" style={{ gap: 6 }}>
            <span className="u-xs u-mut">{label}</span>
            <div className="providers">
              {list.slice(0, 6).map((p: any) => (
                <span key={p.name} className="provider" title={p.name}>
                  {p.logo
                    ? <img src={p.logo} alt={p.name} loading="lazy" />
                    : <span className="provider__text">{p.name}</span>}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
      {data.link && (
        <a className="btn btn--sm btn--ghost" style={{ marginTop: 12 }} href={data.link} target="_blank" rel="noreferrer">
          Open on JustWatch <Icon name="external" size={12} />
        </a>
      )}
      <p className="u-xs u-mut" style={{ margin: '10px 0 0' }}>
        Availability from JustWatch, via TMDB.
      </p>
    </div>
  )
}


/**
 * What everybody else made of it. The scores come from whichever sources suit
 * the medium, each shown on its own scale — a Rotten Tomatoes percentage is
 * not a mark out of ten and is not drawn as one.
 */
function PublicRatings({ workId }: { workId: number }) {
  const { data } = useFetch<{
    ratings: { source: string; score: number | null; scale: number; display: string | null; votes?: number | null; url: string | null }[]
    needsOmdbKey?: boolean
  }>(`/works/${workId}/ratings`, [workId])

  const scored = (data?.ratings ?? []).filter((r) => r.display)
  const links = (data?.ratings ?? []).filter((r) => !r.display && r.url)
  if (!scored.length && !links.length) return null

  return (
    <div className="pubratings">
      {scored.map((r) => {
        const body = (
          <>
            <span className="pubratings__score u-tnum">{r.display}</span>
            <span className="pubratings__src">{r.source}</span>
            {r.votes ? <span className="pubratings__votes u-tnum">{compact(r.votes)}</span> : null}
          </>
        )
        return r.url
          ? <a key={r.source} className="pubrating" href={r.url} target="_blank" rel="noreferrer">{body}</a>
          : <span key={r.source} className="pubrating">{body}</span>
      })}
      {links.map((r) => (
        <a key={r.source} className="pubrating pubrating--link" href={r.url!} target="_blank" rel="noreferrer">
          <span className="pubratings__src">{r.source}</span>
          <Icon name="external" size={11} />
        </a>
      ))}
      {data?.needsOmdbKey && (
        <Link to="/settings" className="pubrating pubrating--link" title="IMDb and Rotten Tomatoes need a free OMDb key">
          <span className="pubratings__src">Add IMDb &amp; RT</span>
          <Icon name="key" size={11} />
        </Link>
      )}
    </div>
  )
}

/** 1,284,221 → 1.3M, so a vote count never pushes the row out of shape. */
function compact(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`
  return String(n)
}


interface SeriesPart {
  type: Work['type']
  title: string
  year: number | null
  ordinal?: number | null
  poster_url: string | null
  creators: { role?: string; name: string }[]
  rating?: number | null
  entry_count?: number
  repeat_count?: number
  liked?: boolean
  work_id: number | null
  inLibrary: boolean
  isThisOne: boolean
}

/**
 * The rest of the series or franchise, in order.
 *
 * Things you already have link straight through; things you do not can be
 * added where they stand, which is the whole point — finding the second Dune
 * film should not mean going back to search and typing it out.
 */
function SeriesRow({ work, onTitles }: { work: Work; onTitles: (ids: Set<number>) => void }) {
  const workId = work.id
  const { toast, refresh } = useApp()
  const { data } = useFetch<{ name: string | null; parts: SeriesPart[] }>(`/works/${workId}/series`, [workId])

  /*
   * Tell the page which of its own titles this row has covered.
   *
   * Keyed on a plain string rather than on the fetched object: handing back a
   * fresh Set on every render set state on every render, and the page spun in
   * a re-render loop busy enough that taps on these very cards never landed.
   */
  const shownKey = (data?.parts ?? [])
    .filter((p) => p.work_id)
    .map((p) => p.work_id)
    .sort((a, b) => (a as number) - (b as number))
    .join(',')

  useEffect(() => {
    const ids = shownKey ? shownKey.split(',').map(Number) : []
    onTitles(new Set(data?.name && ids.length > 1 ? ids : []))
  }, [shownKey, data?.name])
  const [added, setAdded] = useState<Record<string, true>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [preview, setPreview] = useState<PreviewTarget | null>(null)

  const parts = data?.parts ?? []
  if (!data?.name || parts.length < 2) return null

  /*
   * Marking the rest of a series as done.
   *
   * People read a series in a run, so the date of the book you are looking at
   * is very nearly always the right date for the one beside it — far closer
   * than today's, and much quicker than setting each by hand. It is still an
   * ordinary entry, so it can be edited afterwards like any other.
   */
  const inherited = work.entries?.[0]?.consumed_on ?? null

  async function add(part: SeriesPart) {
    setBusy(part.title)
    try {
      await api.post('/log', {
        work: {
          type: part.type, title: part.title, year: part.year,
          creators: part.creators, poster_url: part.poster_url,
        },
        consumed_on: inherited,
        status: 'completed',
        format: part.type === 'book' ? 'book' : null,
      })
      const when = inherited ? ` (${fmtDate(inherited)}, same as ${work.title})` : ''
      toast(`${SECTION_META[part.type].verb} ${part.title}${when}`)
      setAdded((a) => ({ ...a, [part.title]: true }))
      void refresh()
    } catch (err) { toast((err as Error).message, 'error') }
    finally { setBusy(null) }
  }

  return (
    <>
    {preview && <Preview target={preview} onClose={() => setPreview(null)} />}
    <Row title={`More in ${data.name}`} subtitle={`${parts.length} in the series`} cardWidth={140}>
      {parts.map((part) => {
        const meta = SECTION_META[part.type]
        const label = part.ordinal ? `${part.ordinal}. ${part.title}` : part.title
        if (part.work_id) {
          const repeats = part.repeat_count ?? 0
          return (
            <Link
              key={part.title}
              to={`/work/${part.work_id}`}
              className={`poster${part.isThisOne ? ' is-current' : ''}`}
              title={part.isThisOne ? `${part.title} — the one you are looking at` : part.title}
            >
              <PosterArt
                src={part.poster_url}
                title={part.title}
                type={part.type}
                aspect={meta.aspect}
                rating={part.rating ?? null}
                liked={part.liked}
                flag={repeats > 0 ? `${repeats + 1}×` : null}
              />
              <div className="poster__meta">
                <div className="poster__title">{label}</div>
                <div className="poster__sub u-trunc">{part.isThisOne ? 'This one' : (part.year ?? 'In your library')}</div>
              </div>
            </Link>
          )
        }
        return (
          <div key={part.title} className="poster">
            {/* Not yours yet, but still worth being able to look at. */}
            <button
              type="button"
              className="poster__open"
              onClick={() => setPreview({
                type: part.type,
                title: part.title,
                year: part.year,
                creator: part.creators?.[0]?.name ?? null,
                consumedOn: inherited,
              })}
              title={`What is ${part.title}?`}
            >
              <PosterArt src={part.poster_url} title={part.title} type={part.type} aspect={meta.aspect} />
            </button>
            <div className="poster__meta">
              <div className="poster__title">{label}</div>
              {added[part.title] ? (
                <div className="poster__sub u-trunc">{meta.done}</div>
              ) : (
                <button
                  className="linkish u-xs"
                  disabled={busy === part.title}
                  onClick={() => add(part)}
                  title={inherited ? `Mark as ${meta.verb.toLowerCase()} on ${fmtDate(inherited)}, the same day as ${work.title}` : undefined}
                >
                  + {meta.verb}
                </button>
              )}
            </div>
          </div>
        )
      })}
    </Row>
    </>
  )
}


/**
 * A synopsis, folded away if it runs long.
 *
 * Some are two lines and some are two pages, and a page of plot summary
 * pushes everything worth looking at off the screen. Ten lines is enough to
 * know whether you want the rest.
 */
function Synopsis({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const bodyRef = useRef<HTMLParagraphElement>(null)
  const [overflows, setOverflows] = useState(false)

  // Whether it is actually too long depends on how it wraps, which only the
  // browser knows — so ask it, and ask again if the width changes.
  useEffect(() => {
    const el = bodyRef.current
    if (!el) return
    const measure = () => setOverflows(el.scrollHeight > el.clientHeight + 4)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [text])

  return (
    <section className="card card--pad-lg">
      <div className="u-caps" style={{ marginBottom: 8 }}>Synopsis</div>
      <p ref={bodyRef} className={`synopsis${open ? ' is-open' : ''}`}>{text}</p>
      {(overflows || open) && (
        <button className="linkish u-sm" style={{ marginTop: 8 }} onClick={() => setOpen((v) => !v)}>
          {open ? 'Show less' : 'Read more'}
        </button>
      )}
    </section>
  )
}

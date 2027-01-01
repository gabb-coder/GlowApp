import { useRef } from 'react'
import { Link, Redirect, useLocation } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { hoursAfter } from '../lib/calendar.js'
import { serviceTitle, time } from '../lib/dates.js'
import { firstName } from '../lib/names.js'
import { ask, supabase } from '../lib/supabase.js'
import { useAction } from '../lib/useAction.js'
import { useAnswer } from '../lib/useAnswer.js'
import { useLoad } from '../lib/useLoad.js'
import { doing, missing, placesOf, started, useService, withAnswer } from '../lib/worship.js'
import { Face, Icon, Loading, LoadFailed, Music, Problem } from '../ui.jsx'
import { FormPage } from './FormPage.jsx'
import { AddToCalendar } from './AddToCalendar.jsx'
import { changed } from './MeetingForm.jsx'
import { Row, TeamFaces } from './Worship.jsx'

export const songNames = (song, language) => (!song.title_zh || song.title_zh === song.title ? [song.title] : language === 'en' ? [song.title, song.title_zh] : [song.title_zh, song.title])

export default function Service({ id }) {
  const { t, language, me } = useApp()
  const loaded = useService(id, me)
  const { data, error, reload } = loaded
  if (data === null) return <Redirect to="/worship" replace />
  if (!data) return <FormPage scene="worship" title={t('worshipTab')} back="/worship"><main className="sheet">{error ? <LoadFailed again={reload} /> : <Loading />}</main></FormPage>
  const { service, songs, onTeam } = data
  const mine = placesOf(service, me)
  const cant = mine.length > 0 && mine.every((p) => p.coming === false)
  const rank = (p) => (p.part === 'leader' ? 0 : p.id === me.id ? 1 : 2)
  const at = time(service.starts_at, language)
  return (
    <FormPage scene="worship" title={serviceTitle(service.day, language)} back={`/worship?day=${id}`}
      sub={service.rehearsal_at ? t('serviceAndRehearsal', { at, rehearsal: time(service.rehearsal_at, language) }) : t('serviceAt', { at })}>
      <main className="sheet service">
        {service.sent && mine.length > 0 && !started(service) && (
          <section className="card" style={{ gap: 12 }}>
            <Answer service={service} schedule={loaded} />
            {!cant && <AddToCalendar items={calendarItems(service, t)} />}
          </section>
        )}
        {me.writesWorship && !service.sent && <p className="muted">{t('draftService')}</p>}
        <h2>{t('songs')}</h2>
        {songs.length ? (
          <ol className="songs">
            {songs.map((s) => {
              const [first, second] = songNames(s, language)
              return <li key={s.position}><Key song={s} /><span><strong>{first}</strong>{second && <span lang={second === s.title_zh ? 'zh-Hans' : 'en'}>{second}</span>}</span>
                {s.video && <a className="round" href={s.video} target="_blank" rel="noopener noreferrer" aria-label={t('watchSong', { song: first })}><Icon name="play" /></a>}</li>
            })}
          </ol>
        ) : <section className="card"><span className="muted">{t('noSongs')}</span></section>}
        {(service.sent || me.writesWorship) && <>
          <h2>{t('team')}</h2>
          <TeamFaces places={[...service.team].sort((a, b) => rank(a) - rank(b))} most={6} size={50} answers={service.sent} />
        </>}
        {onTeam && !cant && songs.some((s) => s.chords) && <Link href={`/worship/${id}/chords`} className="button main push">{t('openChords')}</Link>}
        {me.writesWorship && (
          <section className="rows" style={{ marginTop: 8 }} aria-labelledby="planners">
            <h2 id="planners">{t('forWorshipLeaders')}</h2>
            {!started(service) && <Row to={`/worship/${id}/roster`} title={t('planRoster')} hint={missing(service, t) || t('everyPart')} alert={Boolean(missing(service, t))} />}
            <Row to={`/worship/${id}/songs`} title={t('chooseSongs')} hint={t('chooseSongsHint')} />
            <Row to={`/worship/${id}/time`} title={t('dateAndTime')} hint={t('dateAndTimeHint')} />
          </section>
        )}
      </main>
    </FormPage>
  )
}

// The rehearsal ends when the service starts, if that comes first.
const calendarItems = ({ id, starts_at: start, rehearsal_at: first }, t) => [
  { uid: `service-${id}`, title: t('youthService'), start, end: hoursAfter(start, 2) },
  ...(first ? [{ uid: `rehearsal-${id}`, title: t('worshipRehearsal'), start: first, end: new Date(Math.min(Date.parse(hoursAfter(first, 2)), Date.parse(start))).toISOString() }] : []),
]

const Key = ({ song }) => {
  const { t } = useApp()
  return <span className="key"><span>{t('songKey')}</span><b>{song.song_key || '–'}</b></span>
}

// "Can you make it?" On Home the buttons sit under the day, and "I can't" opens the service, where a swap can be asked for.
export function Answer({ service, schedule, home }) {
  const { t, me } = useApp()
  const [, go] = useLocation()
  const mine = placesOf(service, me)
  const yes = mine.every((p) => p.coming)
  const no = mine.every((p) => p.coming === false)
  // One answer for everything you do in it. They can differ from before, and go back to that if it can't be saved.
  const answer = useAnswer({ now: Object.fromEntries(mine.map((p) => [p.part + p.place, p.coming])),
    show: (coming) => schedule.show((data) => withAnswer(data, service.id, me, coming)),
    save: (coming) => changed(supabase.from('worship_roster').update({ coming: Object.values(coming)[0] }).eq('service_id', service.id).eq('person_id', me.id).select('part')),
    reload: schedule.reload })
  // Only once it is saved can someone else be asked.
  const said = no && !answer.busy
  const swaps = useLoad(async () => (said && !home
    ? Object.fromEntries(await Promise.all(mine.map(async (p) => [p.part, await ask(supabase.rpc('who_could_swap', { p_service: service.id, p_part: p.part }))]))) : {}),
  [service.id, said, home, mine.map((p) => p.part).join()])
  const say = async (coming) => {
    const stored = await answer.answer({ tapped: coming, answer: Object.fromEntries(mine.map((p) => [p.part + p.place, coming])) })
    if (stored && home && Object.values(stored).every((yes) => yes === false) && location.pathname === '/') go(`/worship/${service.id}`)
  }
  if (home && started(service)) return <p className="muted">{t('serviceStarted')}</p>
  const others = Object.values(swaps.data ?? {}).flat()
  const asked = others.find((p) => p.state === 'asked')
  const canAsk = !said || !swaps.data || others.some((p) => p.state === 'free')
  return <>
    {!home && (
      <div className="when"><Music size={40} />
        <span><strong>{t('youAre', { parts: doing(mine, t) })}</strong>
          <span className="muted" aria-live="polite">{t(yes ? 'seeYou' : !no ? 'canYou' : asked ? 'waitingFor' : canAsk ? 'askSomeone' : 'saidCant', { name: firstName(asked?.name) })}</span></span></div>
    )}
    <div className={`answers ${home ? '' : 'even'}`}>
      <button type="button" className={`button ${yes ? 'on-yes' : no ? '' : 'yes'}`} aria-pressed={yes} onClick={() => yes || say(true)}>{t('beThere')}</button>
      <button type="button" className={`button ${no ? 'on-no' : ''}`} aria-pressed={no} onClick={() => (no ? home && !answer.busy && go(`/worship/${service.id}`) : say(false))}>{t('iCant')}</button>
    </div>
    <Problem>{answer.problem}</Problem>
    {no && !home && (swaps.error && !swaps.data ? <LoadFailed again={swaps.reload} />
      : mine.map((p) => swaps.data?.[p.part] && <Swap key={p.part} service={service} part={p.part} people={swaps.data[p.part]} reload={swaps.reload} />))}
  </>
}

function Swap({ service, part, people, reload }) {
  const { t } = useApp()
  const askThem = useAction(async (person) => {
    await ask(supabase.rpc('ask_to_swap', { p_service: service.id, p_part: part, p_person: person.id }))
    await reload()
  }, (error) => (error.code === '42501' ? t('notFreeNow') : ''))
  if (!people.some((p) => p.state !== 'refused')) return <p className="muted small">{t('nobodyFree')}</p>
  return <>
    {people.map((p) => (
      <div key={p.id} className="swap"><Face person={p} size={38} />
        <span>{t({ refused: 'cantEither', asked: 'waitingFor' }[p.state] ?? `can_${part}`, { name: firstName(p.name) })}</span>
        {p.state !== 'refused' && <button type="button" className="button slim" aria-disabled={p.state === 'asked' || askThem.busy}
          aria-label={`${t(p.state === 'asked' ? 'asked' : 'ask')} ${p.name}`} onClick={() => p.state === 'asked' || askThem.run(p)}>{t(p.state === 'asked' ? 'asked' : 'ask')}</button>}
      </div>
    ))}
    <Problem>{askThem.problem}</Problem>
  </>
}

// Pictures show here, one under another. PDFs open on their own.
export function Chords({ id }) {
  const { t, language, me } = useApp()
  const links = useRef({})
  const { data, error, reload } = useLoad(async () => {
    const songs = await ask(supabase.from('worship_songs').select('*, worship_services(day)').eq('service_id', id).not('chords', 'is', null).order('position'))
    if (!songs.length) return null
    // Each address works for an hour. It is kept while it does, so coming back to the app does not download every picture again.
    const names = songs.map((s) => s.chords)
    if (links.current.names !== names.join() || Date.now() - links.current.at > 50 * 6e4) {
      const files = await ask(supabase.storage.from('chord-sheets').createSignedUrls(names, 3600))
      links.current = { names: files.every((f) => f.signedUrl) && names.join(), at: Date.now(), files }
    }
    return { day: songs[0].worship_services.day, songs: songs.map((s, i) => ({ ...s, url: links.current.files[i].signedUrl })) }
  }, [id, me.id])
  if (data === null) return <Redirect to={`/worship/${id}`} replace />
  return (
    <FormPage title={t('chordSheets')} sub={data && serviceTitle(data.day, language)} back={`/worship/${id}`}>
      <main className="sheet">
        {!data ? error ? <LoadFailed again={reload} /> : <Loading /> : data.songs.map((s) => {
          const [name] = songNames(s, language)
          return (
            <section key={s.position} className="card">
              <div className="sheet-title"><Key song={s} /><h2>{name}</h2></div>
              {!s.url ? <Problem>{t('noSheet')}</Problem>
                : s.chords.endsWith('.pdf') ? <a className="button" href={s.url} target="_blank" rel="noreferrer"><Icon name="book" />{t('openPdf')}</a>
                  : <a href={s.url} target="_blank" rel="noreferrer"><img className="chords" src={s.url} alt={t('chordsFor', { song: name })} /></a>}
            </section>
          )
        })}
      </main>
    </FormPage>
  )
}

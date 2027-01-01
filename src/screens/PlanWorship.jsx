import { Fragment, useId, useRef, useState } from 'react'
import { Link, Redirect } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { videoLink } from '../lib/video.js'
import { dayAfter, dayBefore, dayMonth, fromInputs, inputDate, inputTime, nextSaturday, serviceTitle, time } from '../lib/dates.js'
import { firstName } from '../lib/names.js'
import { ask, supabase } from '../lib/supabase.js'
import { useAction } from '../lib/useAction.js'
import { useLoad } from '../lib/useLoad.js'
import { badFile, FILES } from '../lib/files.js'
import { isEmpty, loadWorship, MOST, oftenWords, PARTS, placesOf, servedBefore, started, useService } from '../lib/worship.js'
import { Dialog, Face, Field, Icon, LoadFailed, Loading, OffNote, Problem } from '../ui.jsx'
import { FormPage, SheetForm, useDone, useUnsaved } from './FormPage.jsx'
import { changed } from './MeetingForm.jsx'

const run = (name, args) => ask(supabase.rpc(name, args))
const people = () => run('worship_people')

// Shows the form once everything has loaded, and keeps what was loaded first, so coming back to the app never wipes what was typed.
function Keep({ state, title, sub, back, children }) {
  const [first, setFirst] = useState(null)
  if (state.data && !first) setFirst(state.data)
  if (state.data === null && !first) return <Redirect to="/worship" replace />
  return <FormPage title={title(first)} sub={first && sub} back={back}>{first ? children(first) : <main className="sheet">{state.error ? <LoadFailed again={state.reload} /> : <Loading />}</main>}</FormPage>
}

// ---------------------------------------------------------------- Date and time

export function ServiceTime({ id }) {
  const { t } = useApp()
  const state = useLoad(async () => {
    if (id) return (await ask(supabase.from('worship_services').select('*').eq('id', id).is('cancelled_at', null)))[0] ?? null
    // A new one is a week after the last one planned, at the same times.
    const [last] = await ask(supabase.from('worship_services').select('starts_at, rehearsal_at, day').is('cancelled_at', null).order('day', { ascending: false }).limit(1))
    const day = last && dayAfter(last.day, 7)
    if (!day || day <= inputDate(Date.now())) return { starts_at: nextSaturday(), rehearsal_at: fromInputs(inputDate(nextSaturday()), '15:00') }
    const same = (date) => date && fromInputs(day, inputTime(date))
    return { starts_at: same(last.starts_at), rehearsal_at: same(last.rehearsal_at) }
  }, [id])
  const back = id ? `/worship/${id}` : '/worship'
  return <Keep state={state} title={() => t(id ? 'dateAndTime' : 'planService')} back={back}>{(first) => <TimeForm first={first} back={back} />}</Keep>
}

function TimeForm({ first, back }) {
  const { t } = useApp()
  const done = useDone()
  // Made here, so saving again after a lost connection finds the one already stored.
  const [id] = useState(() => first.id ?? crypto.randomUUID())
  const [asking, setAsking] = useState(false)
  const [form, setForm] = useState({ date: inputDate(first.starts_at), at: inputTime(first.starts_at), rehearsal: first.rehearsal_at ? inputTime(first.rehearsal_at) : '' })
  const [start] = useState(form)
  useUnsaved(JSON.stringify(form) !== JSON.stringify(start))
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value })
  const save = useAction(async () => {
    const starts_at = form.date && form.at ? fromInputs(form.date, form.at) : null
    if (!starts_at || (Date.parse(starts_at) !== Date.parse(first.starts_at) && new Date(starts_at) <= new Date())) return save.setProblem(t('meetingPast'))
    if (form.rehearsal && form.rehearsal >= form.at) return save.setProblem(t('rehearsalLate'))
    const row = { starts_at, rehearsal_at: form.rehearsal ? fromInputs(form.date, form.rehearsal) : null }
    if (!first.id) {
      const { error } = await supabase.from('worship_services').insert({ id, ...row })
      const alreadyStored = error?.code === '23505' && error.message.includes('worship_services_pkey')
      if (error && !alreadyStored) throw error
      if (!alreadyStored) return done(`/worship/${id}/roster`)
    }
    await changed(supabase.from('worship_services').update(row).eq('id', id).select('id'))
    done(first.id ? back : `/worship/${id}/roster`)
  }, (error) => (error.code === '23505' ? t('dayTaken') : error.message === 'This service has started' ? t('serviceStarted') : ''))
  const cancel = useAction(async () => {
    await changed(supabase.from('worship_services').update({ cancelled_at: new Date().toISOString() }).eq('id', id).select('id'))
    done('/worship', { words: 'saidServiceCancelled', past: true })
  })
  return (
    <SheetForm style={{ paddingTop: 16 }} onSubmit={(e) => { e.preventDefault(); save.run() }}>
      <section className="card">
        <Field label={t('date')} type="date" value={form.date} onChange={set('date')} hint={first.sent_at && form.date !== inputDate(first.starts_at) ? t('newDayHint') : undefined} />
        <div className="two">
          <Field label={t('serviceStarts')} type="time" value={form.at} onChange={set('at')} />
          <Field label={t('rehearsalStarts')} type="time" value={form.rehearsal} onChange={set('rehearsal')} />
        </div>
      </section>
      <Problem>{save.problem}</Problem>
      <button className="button main" disabled={save.busy}>{t(save.busy ? 'saving' : 'save')}</button>
      {first.id && <button type="button" className="button coral" onClick={() => setAsking(true)}>{t('cancelService')}</button>}
      {asking && (
        <Dialog title={t('cancelService')} onClose={() => setAsking(false)}>
          <p>{t('cancelServiceSure')}</p>
          <Problem>{cancel.problem}</Problem>
          <button type="button" className="button coral" disabled={cancel.busy} onClick={cancel.run}>{t('cancelService')}</button>
        </Dialog>
      )}
    </SheetForm>
  )
}

// ---------------------------------------------------------------- The roster

export function Roster({ id }) {
  const { t, language, me } = useApp()
  const service = useService(id, me)
  const more = useLoad(async () => {
    const [this_one] = await ask(supabase.from('worship_services').select('day').eq('id', id))
    const [everyone, away] = await Promise.all([people(), this_one ? ask(supabase.from('worship_away').select('person_id').eq('day', this_one.day)) : []])
    return { everyone, away: away.map((a) => a.person_id) }
  }, [id])
  const data = service.data === null ? null : service.data && more.data ? { ...service.data, ...more.data } : undefined
  const state = { data, error: service.error ?? more.error, reload: () => Promise.all([service.reload(), more.reload()]) }
  const back = `/worship/${id}`
  return (
    <Keep state={state} title={(first) => (first ? serviceTitle(first.service.day, language) : t('worshipRoster'))} sub={t('worshipRoster')} back={back}>
      {(first) => (started(first.service) ? <Redirect to={back} replace /> : <RosterForm {...first} back={back} />)}
    </Keep>
  )
}

const NONE = 'none' // this service does without it
const NEEDED = ''
const NUMBERS = Array.from({ length: MOST }, (_, i) => i + 1)
// A row on the screen: who it is for, and whether it was just added. Its place is worked out when the roster is saved.
const row = (who, isNew) => ({ key: crypto.randomUUID(), who, isNew })

function RosterForm({ service, services, everyone, away, back }) {
  const { t, language } = useApp()
  const done = useDone()
  const team = everyone.filter((p) => p.parts.length)
  const isAway = (person) => away.includes(person)
  // They have said they cannot come to this service, in whichever part, or gave their place to someone else.
  const has = (person) => service.team.find((p) => p.id === person)
  const refused = (person) => service.team.some((p) => p.id === person && p.coming === false) || (!has(person) && service.team.some((p) => p.gave_up?.includes(person)))
  // The places of each part, in order: [{ place, who }].
  const placesIn = (s) => Object.fromEntries(PARTS.map((part) => {
    const places = s.team.filter((p) => p.part === part).map((p) => ({ place: p.place, who: p.id ?? NEEDED }))
    return [part, places.length ? places : [{ place: 1, who: NONE }]]
  }))
  const rowsOf = (places) => Object.fromEntries(PARTS.map((part) => [part, places[part].map((p) => row(p.who))]))
  const [stored, setStored] = useState(() => placesIn(service))
  const [picks, setPicks] = useState(() => rowsOf(stored))
  const [sent, setSent] = useState(service.sent)
  const [telling, setTelling] = useState(null) // the roster as it was saved
  const last = services.findLast((s) => s.day < service.day)
  const others = services.filter((s) => s.id !== service.id && s.day >= dayBefore(service.day, 14) && s.day <= dayAfter(service.day, 14))
  const often = Object.fromEntries(everyone.map((p) => [p.id, servedBefore(services, service.day, p)]))
  const leastFirst = (a, b) => often[a.id] - often[b.id]
  const can = (person, part) => team.some((p) => p.id === person && p.parts.includes(part))

  const copy = () => {
    const before = placesIn(last)
    setPicks(Object.fromEntries(PARTS.map((part) => [part, before[part].map(({ who }) => row(who === NONE || (can(who, part) && !isAway(who) && !refused(who)) ? who : NEEDED))])))
  }
  const change = (part, rows) => setPicks({ ...picks, [part]: rows })
  const add = (part) => change(part, [...picks[part], row(NEEDED, true)])
  // Whoever has a place in the part already gets it back, and with it their answer. The rest come after the one above them
  // if there is room, first where a place was before.
  const placed = Object.fromEntries(PARTS.map((part) => {
    const kept = picks[part].map(({ who }) => who && stored[part].find((p) => p.who === who)?.place)
    let free = [...new Set([...stored[part].map((p) => p.place), ...NUMBERS])].filter((n) => !kept.includes(n))
    let above = 0
    return [part, picks[part].map(({ who }, i) => {
      above = kept[i] || (free.find((n) => n > above) ?? free[0])
      free = free.filter((n) => n !== above)
      return { place: above, who }
    })]
  }))
  // Only what changed is sent, with what was there before, so a swap two people agreed on meanwhile is left alone.
  const at = (all, part, n) => { const found = all[part].find((p) => p.place === n); return found ? found.who || null : NONE }
  const changes = PARTS.flatMap((part) => NUMBERS.map((place) => ({ part, place, was: at(stored, part, place), who: at(placed, part, place) }))).filter((c) => c.was !== c.who)
  useUnsaved(changes.length > 0)
  const save = useAction(async (send) => {
    await run('save_roster', { p_service: service.id, p_changes: changes, p_send: send })
    if (!send) return done(back)
    // Read back, so the message names whoever is on it now, swaps included.
    const [now] = await run('worship_schedule', { p_from: service.day, p_to: service.day })
    setStored(placesIn(now))
    setPicks(rowsOf(placesIn(now)))
    setSent(true)
    setTelling(now)
  }, (error) => (error.message === 'Not on the team' ? t('leftTeam') : ['22023', '23505'].includes(error.code) ? t('rosterChanged') : ''))

  const message = telling && [
    `${t('worshipRoster')}: ${serviceTitle(service.day, language)}`,
    service.rehearsal_at ? t('serviceAndRehearsal', { at: time(service.starts_at, language), rehearsal: time(service.rehearsal_at, language) }) : t('serviceAt', { at: time(service.starts_at, language) }),
    '', ...PARTS.filter((part) => telling.team.some((p) => p.part === part)).map((part) => {
      const places = telling.team.filter((p) => p.part === part)
      const names = places.filter((p) => !isEmpty(p)).map((p) => firstName(p.name))
      const n = places.length - names.length
      return `${t(`part_${part}`)}: ${[...names, ...(n ? [t(n === 1 ? 'neededPart' : 'nNeeded', { n })] : [])].join(language === 'en' ? ', ' : '、')}`
    }),
    '', t('tellTeam'), `${location.origin}/worship/${service.id}`,
  ].join('\n')

  return (
    <SheetForm onSubmit={(e) => { e.preventDefault(); save.run(true) }}>
      <OffNote feature="worship_schedule" />
      {!team.length && <p className="note"><span>{t('noTeamYet')}</span><Link href="/worship/team" className="button white">{t('worshipTeam')}</Link></p>}
      <div className="rows">
        {PARTS.flatMap((part) => picks[part].map(({ key, who, isNew }, i) => {
          const taken = picks[part].filter((r) => r.key !== key)
          const place = service.team.find((p) => p.part === part && p.id === who)
          const person = everyone.find((p) => p.id === who)
          const busy = person ? others.filter((s) => placesOf(s, person).some((p) => p.coming !== false)) : []
          const free = team.filter((p) => p.parts.includes(part) && !isAway(p.id) && !refused(p.id) && !picks[part].some((q) => q.who === p.id)).sort(leastFirst)
          // The first of these that is true is what the leader needs to know. [text, colour]
          const [note, look] = who === NONE ? []
            : !person ? [free.length ? t('isFree', { name: firstName(free[0].name) }) : t('nobodyForPart'), 'alert']
              : refused(person.id) ? [t('saidNo'), 'alert']
                : isAway(person.id) ? [t('awayThatDay'), 'alert']
                  : stored[part].every((p) => p.who !== who) && busy.length < 2 ? [t('freeThatDay'), 'is-ready']
                    : place?.coming ? [t('saidYes'), 'is-ready']
                      : busy.length > 1 ? [t('alsoOn', { days: listDays(busy.map((s) => s.day), language) }), 'alert']
                        : sent && place ? [t('saidNothing'), 'muted'] : []
          const label = i ? t('partN', { part: t(`part_${part}`), n: i + 1 }) : t(`part_${part}`)
          return <Fragment key={key}>
            <Part label={label} labelId={key} person={person} pick={who} onPick={(pick) => change(part, picks[part].map((r) => (r.key === key ? { ...r, who: pick } : r)))} note={note} look={look} served={person && oftenWords(often[person.id], t)} autoFocus={isNew}
              onTakeAway={taken.length > 0 && (() => {
                // On to the row that comes up in its place. Its label, not its list, which some phones would open.
                document.getElementById((picks[part][i + 1] ?? picks[part][i - 1]).key).focus()
                change(part, taken)
              })}
              options={everyone.filter((p) => p.id === who || (p.parts.includes(part) && taken.every((q) => q.who !== p.id))).sort(leastFirst).map((p) => {
                const name = isAway(p.id) ? t('nameAway', { name: p.name }) : p.name
                // For the one chosen it stands below the name, where there is room.
                return [p.id, p.id === who ? name : t('nameOften', { name, often: oftenWords(often[p.id], t) })]
              })} />
            {i === picks[part].length - 1 && i < MOST - 1 && picks[part].every((p) => p.who && p.who !== NONE) && (
              <button type="button" className="link add-place" aria-label={`${t('addAnother')}, ${t(`part_${part}`)}`} onClick={() => add(part)}>
                <Icon name="plus" size={16} weight={2.4} />{t('addAnother')}</button>
            )}
          </Fragment>
        }))}
      </div>
      <p className="muted small push" style={{ textAlign: 'center' }}>{t('rosterHint')}<br />{t('servedHint')}</p>
      <Problem>{save.problem}</Problem>
      <div className="save-or-next" style={{ marginTop: 0 }}>
        <button type="button" className="button" disabled={!last || save.busy} onClick={copy}>{t('copyLastWeek')}</button>
        <button className="button main" disabled={save.busy}>{t(save.busy ? 'saving' : sent ? 'saveChanges' : 'sendToTeam')}</button>
      </div>
      {!sent && <button type="button" className="link" disabled={save.busy} onClick={() => save.run(false)}>{t('saveForLater')}</button>}
      {telling && (
        <Dialog title={t('rosterSent')} onClose={() => done(back, { words: '' })}>
          <p>{t('rosterSentHint')}</p>
          <a className="button green" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(message)}`}><Icon name="chat" />{t('tellOnWhatsApp')}</a>
        </Dialog>
      )}
    </SheetForm>
  )
}

// "2 and 30 January", or "30 January and 6 February".
function listDays(days, language) {
  // 1 月 2 日、9 日、30 日
  if (language !== 'en') return days.map((day, i) => (days[i - 1]?.slice(0, 7) === day.slice(0, 7) ? `${Number(day.slice(8))} 日` : dayMonth(day, language))).join('、')
  const words = days.map((day, i) => (days[i + 1]?.slice(0, 7) === day.slice(0, 7) ? String(Number(day.slice(8))) : dayMonth(day, language)))
  return `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`
}

function Part({ label, labelId, person, pick, onPick, onTakeAway, options, note, look, served, autoFocus }) {
  const { t } = useApp()
  const id = useId()
  return (
    <div className={`part ${pick === NEEDED ? 'empty' : ''}`}>
      {person ? <Face person={person} size={42} /> : <span className="nobody" style={{ width: 42, height: 42 }}>{pick === NEEDED && <Icon name="plus" weight={2.4} />}</span>}
      <label id={labelId} htmlFor={id} tabIndex={-1}>{label}</label>
      <span>
        <select id={id} autoFocus={autoFocus} value={pick} onChange={(e) => onPick(e.target.value)} aria-describedby={note ? `${id}n` : undefined}>
          <option value={NEEDED}>{t('chooseSomeone')}</option>
          {options.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
          {!onTakeAway && <option value={NONE}>{t('notThisTime')}</option>}
        </select>
        <Icon name="down" size={18} />
        <span id={`${id}n`} className={`small ${look ?? ''}`} aria-live="polite">{note}</span>
        {served && <span className="small muted served">{served}</span>}
      </span>
      {onTakeAway && <button type="button" className="round" aria-label={t('takeAway', { part: label })} onClick={onTakeAway}><Icon name="cross" /></button>}
    </div>
  )
}

// ---------------------------------------------------------------- Songs

const KEYS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
const blank = () => ({ title: '', title_zh: '', song_key: '', chords: null, video: '', id: crypto.randomUUID() })
// The video is named only where there is one, as the database has it.
const asStored = ({ title, title_zh, song_key, chords, video }) => ({ title, title_zh, song_key, chords, ...(video && { video }) })
const sameTitle = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase()

export function Songs({ id }) {
  const { t, language, me } = useApp()
  const service = useService(id, me)
  // Songs from other services, the latest first, so a song only has to be typed once.
  const known = useLoad(async () => {
    const all = await ask(supabase.from('worship_songs').select('title, title_zh, song_key, chords, video, worship_services(day)').neq('service_id', id).limit(1000))
    all.sort((a, b) => b.worship_services.day.localeCompare(a.worship_services.day))
    return all.filter((s, i) => all.findIndex((other) => sameTitle(other.title, s.title)) === i)
  }, [id])
  const data = service.data === null ? null : service.data && known.data ? { ...service.data, known: known.data } : undefined
  const state = { data, error: service.error ?? known.error, reload: () => Promise.all([service.reload(), known.reload()]) }
  const back = `/worship/${id}`
  return <Keep state={state} title={() => t('songs')} sub={service.data && serviceTitle(service.data.service.day, language)} back={back}>{(first) => <SongsForm {...first} back={back} />}</Keep>
}

function SongsForm({ service, songs: stored, known, back }) {
  const { t } = useApp()
  const done = useDone()
  const list = useId()
  const [songs, setSongs] = useState(() => (stored.length ? stored.map((s) => ({ ...blank(), title: s.title, title_zh: s.title_zh, song_key: s.song_key, chords: s.chords, video: s.video ?? '' })) : [blank()]))
  const [start] = useState(songs)
  useUnsaved(JSON.stringify(songs.map(asStored)) !== JSON.stringify(start.map(asStored)))
  const change = (id, more) => setSongs((all) => all.map((s) => (s.id === id ? { ...s, ...more } : s)))
  const edit = (id, more) => change(id, { ...more, filled: false })
  const swap = (i) => setSongs((all) => [...all.slice(0, i - 1), all[i], all[i - 1], ...all.slice(i + 1)])
  // A title used before brings its Chinese title, key, sheet and video along, and takes them away again when typing goes on to another.
  // What someone chose by hand is never touched.
  const retitle = (song, title) => {
    if (!song.filled && (song.title_zh || song.song_key || song.chords || song.video)) return change(song.id, { title })
    const { title_zh = '', song_key = '', chords = null, video } = known.find((s) => sameTitle(s.title, title)) ?? {}
    change(song.id, { title, title_zh, song_key, chords, video: video ?? '', filled: true })
  }
  const save = useAction(async () => {
    const kept = songs.filter((s) => s.title.trim() || s.title_zh.trim())
    if (songs.some((s) => (s.song_key || s.chords || s.video.trim()) && !kept.includes(s))) return save.setProblem(t('nameSong'))
    const wrong = songs.find((s) => s.video.trim() && !videoLink(s.video))
    if (wrong) return save.setProblem(t('badVideo', { n: songs.indexOf(wrong) + 1 }))
    await run('save_songs', { p_service: service.id, p_before: stored.map(asStored), p_songs: kept.map((s) => asStored({ ...s, title: s.title.trim() || s.title_zh.trim(), title_zh: s.title_zh.trim(), video: s.video.trim() && videoLink(s.video) })) })
    done(back)
  }, (error) => (error.code === '22023' ? t('songsChanged') : ''))
  return (
    <SheetForm noValidate style={{ paddingTop: 16 }} onSubmit={(e) => { e.preventDefault(); save.run() }}>
      <datalist id={list}>{known.map((s) => <option key={s.title} value={s.title} />)}</datalist>
      {songs.map((s, i) => (
        <section key={s.id} className="card" aria-label={t('songN', { n: i + 1 })}>
          <div className="between"><strong>{t('songN', { n: i + 1 })}</strong>
            <span className="song-tools">
              {i > 0 && <button type="button" className="round" aria-label={t('moveSongUp', { n: i + 1 })} onClick={() => swap(i)}><Icon name="up" /></button>}
              <button type="button" className="round" aria-label={t('removeSong', { n: i + 1 })} onClick={() => setSongs(songs.filter((x) => x !== s))}><Icon name="cross" /></button>
            </span>
          </div>
          <Field label={t('songTitle')} list={list} value={s.title} onChange={(e) => retitle(s, e.target.value)} maxLength={120} autoComplete="off" />
          <div className="two code">
            <Field label={t('inChinese')} aria-label={`${t('songTitle')}, ${t('inChinese')}`} lang="zh-Hans" value={s.title_zh} onChange={(e) => edit(s.id, { title_zh: e.target.value })} maxLength={120} />
            <Field as="select" label={t('songKey')} value={s.song_key} onChange={(e) => edit(s.id, { song_key: e.target.value })}>
              <option value="">{t('noKey')}</option>
              {[...KEYS, ...KEYS.map((k) => `${k}m`)].map((k) => <option key={k}>{k}</option>)}
            </Field>
          </div>
          <Field label={t('songVideo')} type="url" inputMode="url" autoCapitalize="none" spellCheck="false" placeholder="https://youtu.be/…" value={s.video} onChange={(e) => edit(s.id, { video: e.target.value })} maxLength={300} />
          <Sheet song={s} onChange={(more) => edit(s.id, more)} />
        </section>
      ))}
      {songs.length < 12 && <button type="button" className="button" onClick={() => setSongs([...songs, blank()])}><Icon name="plus" weight={2.3} />{t('addSong')}</button>}
      <Problem>{save.problem}</Problem>
      <button className="button main" disabled={save.busy || songs.some((s) => s.uploading)}>{t(save.busy ? 'saving' : 'save')}</button>
    </SheetForm>
  )
}

// The file goes up as soon as it is chosen. It belongs to the song once the songs are saved.
function Sheet({ song, onChange }) {
  const { t } = useApp()
  const input = useRef(null)
  const upload = useAction(async (file) => {
    if (badFile(file)) return upload.setProblem(t(badFile(file)))
    const name = `${crypto.randomUUID()}.${FILES[file.type]}`
    onChange({ uploading: true })
    try {
      await ask(supabase.storage.from('chord-sheets').upload(name, file, { contentType: file.type }))
      onChange({ chords: name })
    } finally { onChange({ uploading: false }) }
  })
  return <>
    <div className="between">
      <span className={song.chords ? 'is-ready small' : 'muted small'} role="status">{t(upload.busy ? 'uploading' : song.chords ? 'sheetAdded' : 'sheetHint')}</span>
      <span className="song-tools">
        {song.chords && <button type="button" className="link" onClick={() => onChange({ chords: null })}>{t('takeOut')}</button>}
        <button type="button" className="button slim" disabled={upload.busy} onClick={() => input.current.click()}>{t(song.chords ? 'change' : 'addSheet')}</button>
      </span>
      <input ref={input} type="file" hidden accept={Object.keys(FILES).join()} aria-label={`${t('chordSheet')}, ${song.title}`}
        onChange={(e) => { const [file] = e.target.files; e.target.value = ''; if (file) upload.run(file) }} />
    </div>
    <Problem>{upload.problem}</Problem>
  </>
}

// ---------------------------------------------------------------- The team

export function Team() {
  const { t, language, me } = useApp()
  const { data, error, reload } = useLoad(async () => {
    const [everyone, { services }] = await Promise.all([people(), loadWorship(me)])
    const tomorrow = dayAfter(inputDate(Date.now()), 1)
    return everyone.map((p) => ({ ...p, often: servedBefore(services, tomorrow, p) }))
  }, [me.id])
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState(null)
  const wanted = search.trim().toLowerCase()
  const found = data?.filter((p) => p.name.toLowerCase().includes(wanted)).sort((a, b) => (b.parts.length > 0) - (a.parts.length > 0))
  return (
    <FormPage title={t('worshipTeam')} back="/worship">
      <main className="sheet" style={{ paddingTop: 16 }}>
        <p className="muted">{t('teamHint')}</p>
        <input className="input" type="search" placeholder={t('findPerson')} aria-label={t('findPerson')} value={search} onChange={(e) => setSearch(e.target.value)} />
        {!found ? error ? <LoadFailed again={reload} /> : <Loading /> : <div className="rows">
          {found.map((p) => (
            <button key={p.id} type="button" className="line person-line" onClick={() => setOpen(p)}><Face person={p} size={42} />
              <span><strong>{p.name}</strong><span className="muted small">{p.parts.map((part) => t(`part_${part}`)).join(language === 'en' ? ', ' : '、') || t('nothingYet')}</span>{p.parts.length > 0 && <><br /><span className="muted small">{t(p.often === 0 ? 'teamNone' : p.often === 1 ? 'teamOnce' : 'teamTimes', { n: p.often })}</span></>}</span><Icon name="next" /></button>
          ))}
          {!found.length && <p>{t('nobodyFound')}</p>}
        </div>}
        {open && <Parts person={open} reload={reload} onClose={() => setOpen(null)} />}
      </main>
    </FormPage>
  )
}

function Parts({ person, reload, onClose }) {
  const { t } = useApp()
  const [parts, setParts] = useState(person.parts)
  const save = useAction(async () => {
    await run('set_worship_parts', { p_person: person.id, p_parts: parts })
    await reload()
    onClose()
  })
  return (
    <Dialog title={t('whatCanDo', { name: firstName(person.name) })} onClose={onClose}>
      <div>
        {PARTS.map((part) => (
          <label key={part} className="tick" style={{ fontSize: 15, minHeight: 44, alignItems: 'center' }}>
            <input type="checkbox" checked={parts.includes(part)} onChange={(e) => setParts(e.target.checked ? [...parts, part] : parts.filter((p) => p !== part))} />{t(`part_${part}`)}
          </label>
        ))}
      </div>
      <Problem>{save.problem}</Problem>
      <button type="button" className="button main" disabled={save.busy} onClick={save.run}>{t(save.busy ? 'saving' : 'save')}</button>
    </Dialog>
  )
}

import { useState } from 'react'
import { Link, Redirect, useLocation } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { inLang } from '../lib/cells.js'
import { dayMonthShort, dayTitle, inputDate } from '../lib/dates.js'
import { kept, keptText, LONGEST, throwAway, useNotes } from '../lib/notes.js'
import { loadSermon, points, useLatestSermon, useSermons } from '../lib/sermons.js'
import { supabase } from '../lib/supabase.js'
import { goOn } from '../lib/trail.js'
import { useAction } from '../lib/useAction.js'
import { useLoad } from '../lib/useLoad.js'
import { Dialog, Field, Icon, LoadFailed, Loading, OffNote, Problem } from '../ui.jsx'
import { Both } from './Both.jsx'
import { Copy } from './Cell.jsx'
import { FormPage, SheetForm, useDone, useUnsaved } from './FormPage.jsx'
import { changed } from './MeetingForm.jsx'

const Notebook = ({ size = 46 }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 48 48">
    <rect x="9" y="6" width="30" height="36" rx="5" fill="#FF9F45" /><rect x="14" y="6" width="25" height="36" rx="4" fill="#FFF6E2" />
    <path d="M20 16 H33 M20 23 H33 M20 30 H27" fill="none" stroke="#D99A3A" strokeWidth="2.6" strokeLinecap="round" />
    <path d="M30 36.6 L41 22.4 L45 25.4 L34 39.6 L29 41.4 Z" fill="#5B7FC7" /><path d="M30 36.6 L34 39.6 L29 41.4 Z" fill="#2B4F94" />
  </svg>
)

const comma = (language) => (language === 'en' ? ', ' : '，')

// On Home: the latest sermon. Nothing until there is one, except for whoever writes them or has unsaved notes on one that is gone.
export function SermonTile() {
  const { t, language, me } = useApp()
  const { data } = useLatestSermon(me)
  const unsent = data === null && kept(me.id).length > 0
  if (data === undefined || (!data && !me.writesSermons && !unsent)) return null
  return (
    <Link href={data ? `/sermons/${data.id}` : '/sermons'} className="tile sermon-tile"><Notebook />
      <span><strong>{t('sermon_notes')}</strong><span>{data ? inLang(data, 'title', language) : t(unsent ? 'sermonUnsent' : 'sermonWriteFirst')}</span></span></Link>
  )
}

export default function Sermons() {
  const { t, language, me } = useApp()
  const { data, error, reload } = useSermons(me)
  return (
    <FormPage title={t('sermon_notes')} back="/" roomy>
      <main className="sheet" style={{ paddingTop: 22 }}>
        {!data ? error ? <LoadFailed again={reload} /> : <Loading /> : <>
          {error && <LoadFailed again={reload} />}
          {data.left.map((id) => <Leftover key={id} person={me.id} sermon={id} onGone={reload} />)}
          {!data.sermons.length && <section className="card"><strong>{t('sermonNone')}</strong><span className="muted">{t('sermonNoneHint')}</span></section>}
          {me.writesSermons && <Link href="/sermons/new" className="button"><Icon name="plus" weight={2.3} />{t('sermonNew')}</Link>}
          <div className="rows many">
            {data.sermons.map((s) => (
              <Link key={s.id} href={`/sermons/${s.id}`} className="line draft sermon-line"><span className="bulb sun"><Notebook size={34} /></span>
                <span><strong>{inLang(s, 'title', language)}</strong><span className="muted small">{[dayMonthShort(s.day, language), s.speaker, s.passage].filter(Boolean).join(comma(language))}</span>
                  {!s.published_at && <span className="alert small">{t('sermonDraft')}</span>}
                  {s.unsent ? <span className="alert small">{t('sermonUnsent')}</span> : s.noted && <span className="noted small">{t('sermonNoted')}</span>}</span><Icon name="next" /></Link>
            ))}
          </div>
        </>}
      </main>
    </FormPage>
  )
}

// Notes that were never saved, on a sermon that has been deleted meanwhile. They are on this phone only.
function Leftover({ person, sermon, onGone }) {
  const { t } = useApp()
  const [asking, setAsking] = useState(false)
  const [text] = useState(() => keptText(person, sermon))
  return (
    <section className="card sun notes" aria-label={t('sermonUnsent')}>
      <strong>{t('sermonGone')}</strong>
      <span>{t('sermonGoneHint')}</span>
      <p className="written left-over" tabIndex={0}>{text}</p>
      <div className="two"><Copy text={text} /><button type="button" className="button slim" onClick={() => setAsking(true)}>{t('sermonThrow')}</button></div>
      {asking && (
        <Dialog title={t('sermonThrowTitle')} onClose={() => setAsking(false)}>
          <p>{t('sermonThrowSure')}</p>
          <button type="button" className="button coral" onClick={() => { throwAway(person, sermon); setAsking(false); onGone() }}>{t('sermonThrow')}</button>
        </Dialog>
      )}
    </section>
  )
}

export function Sermon({ id }) {
  const { t, language, me, reloadMe } = useApp()
  const [, go] = useLocation()
  const { data: s, error, reload } = useLoad(() => loadSermon(id), [id, me.id])
  if (s === null) {
    if (!kept(me.id).includes(id)) return <Redirect to="/sermons" replace />
    return <FormPage title={t('sermon_notes')} back="/sermons"><main className="sheet"><Leftover person={me.id} sermon={id} onGone={() => goOn(go, '/sermons')} /></main></FormPage>
  }
  const outline = s ? points(inLang(s, 'outline', language)) : []
  return (
    <FormPage title={s ? inLang(s, 'title', language) : t('sermon_notes')} sub={s ? dayTitle(s.day, language) : ' '} back="/sermons">
      <main className="sheet sermon">
        {!s ? error ? <LoadFailed again={reload} /> : <Loading /> : <>
          {!s.published_at && <p className="note">{t('sermonDraftHint')}</p>}
          <section className="card">
            {(s.speaker || s.passage) && <p className="sermon-by">{s.speaker && <strong>{s.speaker}</strong>}{s.passage && <span className="muted">{s.passage}</span>}</p>}
            {outline.length ? <ul className="outline">{outline.map((p, i) => <li key={i}>{p.text}{p.under.length > 0 && <ul>{p.under.map((u, n) => <li key={n}>{u}</li>)}</ul>}</li>)}</ul>
              : <p className="muted">{t('sermonNoOutline')}</p>}
          </section>
          {s.published_at && <Notes key={s.id} person={me.id} sermon={s.id} refused={() => { reloadMe(); reload() }} />}
          {me.writesSermons && <Link href={`/sermons/${s.id}/edit`} className="button">{t('sermonChange')}</Link>}
        </>}
      </main>
    </FormPage>
  )
}

function Notes({ person, sermon, refused }) {
  const { t } = useApp()
  const { text, state, write, again } = useNotes(person, sermon, refused)
  return (
    <section className="card sun notes">
      {state === 'loading' ? <Loading /> : state === 'unread' ? <LoadFailed again={again} /> : <>
        <Field as="textarea" label={t('sermonMine')} hint={t('sermonMineHint')} rows={8} maxLength={LONGEST} value={text} onChange={(e) => write(e.target.value)} />
        {state === 'failed' ? <><Problem>{t('sermonNotSaved')}</Problem><button type="button" className="button white" onClick={again}>{t('tryAgain')}</button></>
          : state === 'long' ? <Problem>{t('sermonTooLong', { n: LONGEST })}</Problem>
            : <span className="small saved">{t(state === 'saving' ? 'saving' : text.trim() ? 'sermonSaved' : 'sermonEmpty')}</span>}
      </>}
    </section>
  )
}

const WRITTEN = ['title', 'title_zh', 'speaker', 'passage', 'outline', 'outline_zh']

export function SermonForm({ id }) {
  const { t } = useApp()
  // Keeps what was loaded first, so coming back to the app never wipes what was typed.
  const [first, setFirst] = useState(null)
  const { data, error, reload } = useLoad(() => (id ? loadSermon(id) : { day: inputDate(Date.now()), published_at: null }), [id])
  if (data && !first) setFirst(data)
  if (data === null && !first) return <Redirect to="/sermons" replace />
  return (
    <FormPage title={t(id ? 'sermonChange' : 'sermonNew')} back={id ? `/sermons/${id}` : '/sermons'}>
      {first ? <Form first={first} /> : <main className="sheet">{error ? <LoadFailed again={reload} /> : <Loading />}</main>}
    </FormPage>
  )
}

function Form({ first }) {
  const { t } = useApp()
  const done = useDone()
  // Made here, so saving again after a lost connection finds the one already stored.
  const [id] = useState(() => first.id ?? crypto.randomUUID())
  const [asking, setAsking] = useState(false)
  const [form, setForm] = useState(() => ({ day: first.day, ...Object.fromEntries(WRITTEN.map((key) => [key, first[key] ?? ''])) }))
  const [start] = useState(form)
  useUnsaved(JSON.stringify(form) !== JSON.stringify(start))
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value })
  const save = useAction(async (publish) => {
    const row = { day: form.day, ...Object.fromEntries(WRITTEN.map((key) => [key, form[key].trim()])) }
    // Written only in Chinese still counts.
    for (const key of ['title', 'outline']) row[key] ||= row[`${key}_zh`]
    if (!row.title || !(row.day > '2000')) return save.setProblem(t('sermonNeeds'))
    // The database puts in the time itself.
    const more = publish ? { published_at: new Date().toISOString() } : {}
    const update = (what) => changed(supabase.from('sermons').update(what).eq('id', id).select('id'))
    if (!first.id) {
      const { error } = await supabase.from('sermons').insert({ id, ...row, ...more })
      const alreadyStored = error?.code === '23505'
      if (error && !alreadyStored) throw error
      if (alreadyStored) await update({ ...row, ...more })
    } else {
      // Only what was changed here, so two leaders cannot undo each other's changes.
      const mine = { ...Object.fromEntries(Object.entries(row).filter(([key, value]) => value !== first[key])), ...more }
      if (Object.keys(mine).length) await update(mine)
    }
    done(`/sermons/${id}`, { words: publish ? 'sermonPublished' : 'saved' })
  })
  const remove = useAction(async () => {
    await changed(supabase.from('sermons').delete().eq('id', id).select('id'))
    done('/sermons', { words: 'deleted', past: true })
  }, (error) => (error.code === '23503' ? t('sermonHasNotes') : ''))
  const draft = !first.published_at
  return (
    <SheetForm style={{ paddingTop: 16 }} onSubmit={(e) => { e.preventDefault(); save.run(draft) }}>
      <OffNote feature="sermon_notes" />
      <section className="card">
        <Both label={t('sermonTitle')} name="title" form={form} set={set} maxLength={80} />
        <Field label={t('date')} type="date" value={form.day} onChange={set('day')} />
        <Field label={t('sermonSpeaker')} value={form.speaker} onChange={set('speaker')} maxLength={80} />
        <Field label={t('passage')} value={form.passage} onChange={set('passage')} placeholder="Mark 2:1-12" maxLength={80} />
      </section>
      <section className="card">
        <Both label={t('sermonOutline')} name="outline" form={form} set={set} as="textarea" rows={8} maxLength={6000} />
        <p className="muted small">{t('sermonOutlineHint')}</p>
      </section>
      <Problem>{save.problem}</Problem>
      <button className="button main" disabled={save.busy}>{t(save.busy ? 'saving' : draft ? 'sermonPublish' : 'save')}</button>
      {draft && <button type="button" className="button" disabled={save.busy} onClick={() => save.run(false)}>{t('sermonKeepDraft')}</button>}
      {draft && <p className="muted small">{t('sermonPublishHint')}</p>}
      {first.id && <button type="button" className="button coral" onClick={() => setAsking(true)}>{t('sermonDelete')}</button>}
      {asking && (
        <Dialog title={t('sermonDelete')} onClose={() => setAsking(false)}>
          <p>{t('sermonDeleteSure')}</p>
          <Problem>{remove.problem}</Problem>
          <button type="button" className="button coral" disabled={remove.busy} onClick={remove.run}>{t('sermonDelete')}</button>
        </Dialog>
      )}
    </SheetForm>
  )
}

import { useRef, useState } from 'react'
import { Link } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { followUpList } from '../lib/attendance.js'
import { ourName } from '../lib/cells.js'
import { dayMonthShort, inputDate } from '../lib/dates.js'
import { firstName } from '../lib/names.js'
import { ask, supabase } from '../lib/supabase.js'
import { useAction } from '../lib/useAction.js'
import { useLoad } from '../lib/useLoad.js'
import { Dialog, Face, Field, Icon, Lantern, Loading, LoadFailed, Problem, showMore } from '../ui.jsx'
import { FormPage } from './FormPage.jsx'
import { changed } from './MeetingForm.jsx'

export default function FollowUp() {
  const { t, language, me } = useApp()
  const { data, error, reload } = useLoad(followUpList, [])
  // Whoever follows up one cell needs no headings.
  const many = me.isDeveloper || me.isPastor || me.leads.length > 1
  const cells = [...new Map(data?.map((p) => [p.cell_id, p]))].map(([id, p]) => ({ id, name: t('cellName', { name: ourName({ name: p.cell_name, name_zh: p.cell_name_zh }, language) }) }))
    .sort((a, b) => a.name.localeCompare(b.name))
  return (
    <FormPage title={t('worthMessage')} sub={t('missedThree')} back="/">
      <main className="sheet follow-up">
        {!data ? error ? <LoadFailed again={reload} /> : <Loading /> : <>
          {!data.length && <section className="card"><strong>{t('nobodyMissing')}</strong><span className="muted">{t('nobodyMissingHint')}</span></section>}
          {cells.map((c) => (
            <section key={c.id} className="fields" aria-label={c.name} style={{ gap: 12 }}>
              {many && <h2>{c.name}</h2>}
              {data.filter((p) => p.cell_id === c.id).map((p) => <Person key={p.id} person={p} reload={reload} />)}
            </section>
          ))}
          {data.length > 0 && <p className="muted small">{t('messageHint')}</p>}
          {me.seesTrends && <Link href="/trends?follow-up" className="line"><span><strong>{t('attendance_trends')}</strong><span className="muted small">{t('seeTrends')}</span></span><Icon name="next" /></Link>}
          <p className="push private"><Icon name="lock" size={22} /><span>{t('whoSeesNotes')}</span></p>
        </>}
      </main>
    </FormPage>
  )
}

function Person({ person, reload }) {
  const { t, language } = useApp()
  const [writing, setWriting] = useState(false)
  const [removing, setRemoving] = useState(null)
  const [all, setAll] = useState(false)
  const adder = useRef(null)
  const { weeks, notes } = person
  const came = weeks.filter(Boolean).length
  const first = firstName(person.name)
  return (
    <article className="card missing">
      <div>
        <Face person={person} size={50} />
        <span><strong>{person.name}</strong><span className="muted small">{person.last_came ? t('lastCame', { date: dayMonthShort(person.last_came, language) }) : t('notComeYet')}</span></span>
        <span role="img" className="weeks" aria-label={t('cameWeeks', { n: came, total: weeks.length })}>{weeks.map((w, i) => <Lantern key={i} lit={w} width={14} />)}</span>
      </div>
      {(all ? notes : notes.slice(0, 1)).map((n) => <Note key={n.id} note={n} name={person.name} onRemove={() => setRemoving(n)} />)}
      {!all && notes.length > 1 && <button type="button" className="link" onClick={(e) => showMore(e, () => setAll(true))}>{t(notes.length === 2 ? 'earlierNote' : 'earlierNotes', { n: notes.length - 1 })}</button>}
      <div className="two wide-first">
        <a className="button slim on-no" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(t('missYou', { name: first }))}`} aria-label={t('messagePerson', { name: person.name })}><Icon name="chat" size={19} />{t('message')}</a>
        <button ref={adder} type="button" className="button slim" aria-label={t('addNoteFor', { name: person.name })} onClick={() => setWriting(true)}>{t('addNote')}</button>
      </div>
      {writing && <Write person={person} reload={reload} onClose={() => setWriting(false)} />}
      {removing && <Remove note={removing} reload={async () => { await reload(); adder.current?.focus() }} onClose={() => setRemoving(null)} />}
    </article>
  )
}

function Note({ note, name, onRemove }) {
  const { t, language, me } = useApp()
  return (
    <div className="said-note" tabIndex={-1}>
      <p><strong>{t('noteBy', { name: note.by ? firstName(note.by) : t('someone'), date: dayMonthShort(inputDate(note.at), language) })}</strong> {note.note}</p>
      {(note.mine || me.isDeveloper) && <button type="button" className="round" aria-label={t('removeNoteFor', { name })} onClick={onRemove}><Icon name="cross" size={16} weight={2.2} /></button>}
    </div>
  )
}

function Write({ person, reload, onClose }) {
  const { t } = useApp()
  // Saving again after a lost connection finds the one already stored.
  const [id] = useState(() => crypto.randomUUID())
  const [note, setNote] = useState('')
  const sent = useRef(null)
  const save = useAction(async () => {
    const text = note.trim()
    // Reworded since: the first wording may be stored, and a note is never changed.
    if (sent.current !== null && sent.current !== text) await ask(supabase.from('follow_up_notes').delete().eq('id', id))
    sent.current = text
    await ask(supabase.from('follow_up_notes').upsert({ id, person_id: person.id, note: text }, { ignoreDuplicates: true }))
    onClose()
    await reload()
  })
  return (
    // A note whose answer was lost may be stored, so the list is loaded again to show it.
    <Dialog title={t('noteAbout', { name: person.name })} onClose={() => { onClose(); if (sent.current !== null) reload() }}>
      <form className="fields" onSubmit={(e) => { e.preventDefault(); if (note.trim()) save.run() }}>
        <Field as="textarea" label={t('note')} hint={t('noteHint', { name: firstName(person.name) })} rows={3} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
        <Problem>{save.problem}</Problem>
        <button className="button yes" disabled={save.busy || !note.trim()}>{t('saveNote')}</button>
      </form>
    </Dialog>
  )
}

function Remove({ note, reload, onClose }) {
  const { t } = useApp()
  const lost = useRef(false)
  const remove = useAction(async () => {
    try {
      await changed(supabase.from('follow_up_notes').delete().eq('id', note.id).select('id'))
    } catch (error) {
      // Gone already, by the first try whose answer was lost.
      if (!lost.current || error.code !== '42501') {
        lost.current ||= !error.code
        throw error
      }
    }
    onClose()
    await reload()
  })
  return (
    <Dialog title={t('removeNoteTitle')} onClose={onClose}>
      <p style={{ overflowWrap: 'anywhere' }}>{note.note}</p>
      <Problem>{remove.problem}</Problem>
      <button type="button" className="button coral" disabled={remove.busy} onClick={remove.run}>{t('removeNote')}</button>
    </Dialog>
  )
}

import { useEffect, useRef, useState } from 'react'
import { Link } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { ourName } from '../lib/cells.js'
import { dayNear } from '../lib/dates.js'
import { newOnes, usePrayers } from '../lib/prayer.js'
import { ask, supabase } from '../lib/supabase.js'
import { useAction } from '../lib/useAction.js'
import { Candle, Dialog, Face, Field, Icon, Lantern, LoadFailed, Loading, OffNote, Problem } from '../ui.jsx'
import { FormPage } from './FormPage.jsx'
import { changed } from './MeetingForm.jsx'
import { Pick } from './Pick.jsx'

const requests = () => supabase.from('prayer_requests')

// Refused because someone has just taken it down: loading the wall again takes it off this one too.
const orGone = (reload) => async (error) => {
  if (error.code === '42501') await reload()
  throw error
}

// False once this dialog is closed, so an answer that comes late doesn't close the next one.
function useOpen() {
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => { open.current = false }
  }, [])
  return open
}

export default function Prayer() {
  const { t, me } = useApp()
  const { data, error, reload } = usePrayers(me)
  // With no cell, or with cell groups off, there is only one wall.
  const cells = me.on('cell_groups') && Boolean(me.isDeveloper || me.cell_id || me.leads.length)
  const [scope, setScope] = useState('cell')
  const [asking, setAsking] = useState(false)
  const asker = useRef(null)
  const shown = data?.filter((r) => !cells || (scope === 'cell' ? r.cell_id : r.for_everyone)) ?? []
  const fresh = data ? newOnes(data) : 0
  const mineOnly = me.isDeveloper ? 'allCells' : me.leads.some((id) => id !== me.cell_id) ? 'myCells' : 'myCell'
  return (
    <FormPage title={t('prayer_wall')} sub={data ? t(fresh ? 'newThisWeek' : 'nothingNew', { n: fresh }) : ' '} back="/">
      <main className="sheet prayers">
        {cells && <Pick label={t('whoseRequests')} value={scope} onPick={setScope} options={[['cell', t(mineOnly), newOnes(data?.filter((r) => r.cell_id) ?? [])], ['everyone', t('everyone'), newOnes(data?.filter((r) => r.for_everyone) ?? [])]]} />}
        {!data ? error ? <LoadFailed again={reload} /> : <Loading /> : <>
          {error && <LoadFailed again={reload} />}
          {!shown.length && !error && <section className="card"><strong>{t('noPrayers')}</strong><span className="muted">{t('noPrayersHint')}</span></section>}
          {shown.map((r) => <Request key={r.id} request={r} reload={reload} onGone={() => asker.current?.focus()} />)}
        </>}
        <div className="ask-bar"><button ref={asker} type="button" className="button main" onClick={() => setAsking(true)}><Icon name="plus" weight={2.3} />{t('askPrayer')}</button></div>
      </main>
      {asking && <Ask cell={cells && Boolean(me.cell_id)} onClose={() => setAsking(false)} reload={reload}
        onAsked={(everyone) => { if (!everyone) setScope('cell'); else if (!me.cell_id) setScope('everyone'); scrollTo(0, 0) }} />}
    </FormPage>
  )
}

function Request({ request: r, reload, onGone }) {
  const { t, language, me } = useApp()
  const [open, setOpen] = useState(null)
  // What was just tapped shows at once, and goes back if it could not be saved.
  const [tapped, setTapped] = useState(null)
  const on = tapped ?? r.prayed
  const pray = useAction(async () => {
    setTapped(!on)
    try {
      if (on) await ask(supabase.from('prayers').delete().eq('request_id', r.id)) // no refusal when it is gone
      // Already there: an earlier try whose answer was lost.
      else await ask(supabase.from('prayers').insert({ request_id: r.id })).catch((error) => { if (error.code !== '23505') throw error })
      await reload()
    } catch (error) {
      await orGone(reload)(error)
    } finally { setTapped(null) }
  })
  const name = r.mine ? t(r.is_anonymous ? 'youNoName' : 'you') : r.short ?? t(r.cell_id && r.cell_id === me.cell_id ? 'someoneInCell' : r.cell_id ? 'someoneInThatCell' : 'someoneInGlow')
  const about = [dayNear(r.asked_on, language),
    r.cell_id && r.cell_id !== me.cell_id && t('cellName', { name: ourName({ name: r.cell_name, name_zh: r.cell_name_zh }, language) }),
    r.mine && r.for_everyone && !r.off_wall && t('forEveryone'), r.off_wall && t('offWall')].filter(Boolean)
  const others = r.others
  return (
    <article className="card prayer" aria-label={`${name}, ${about[0]}`}>
      <div>
        {r.name ? <Face person={r} size={42} /> : <span className="unnamed"><Lantern lit width={17} /></span>}
        <span><strong>{name}</strong><span className="muted small">{about.join(language === 'en' ? ', ' : '，')}</span></span>
        {(r.mine || r.minds) && <button type="button" className="round" aria-label={t(r.mine ? 'takeDownMine' : 'takeDownFor', { name })} onClick={() => setOpen('remove')}><Icon name="cross" size={16} weight={2.2} /></button>}
      </div>
      <p>{r.body}</p>
      {r.updates.length > 0 && <ul className="updates" aria-label={t('prayerNews')}>{r.updates.map((u) => <Update key={u.id} update={u} mine={r.mine} reload={reload} />)}</ul>}
      {r.answered && <span className="answered"><Lantern lit width={13} /><span>{r.answer ? t('answeredWith', { answer: r.answer }) : t('answered')}</span></span>}
      {r.mine ? <>
        <span className="muted small">{t(others === 0 ? 'nobodyPrayed' : others === 1 ? 'onePrayed' : 'somePrayed', { n: others })}</span>
        <button type="button" className="button slim" onClick={() => setOpen('answer')}>{t(r.answered ? 'changeAnswer' : 'markAnswered')}</button>
        {me.on('prayer_updates') && !r.answered && !r.off_wall && <button type="button" className="button slim" onClick={() => setOpen('news')}>{t('prayerNewsAdd')}</button>}
      </> : !r.answered && (
        <button type="button" className="button slim pray" aria-pressed={on} aria-disabled={pray.busy} onClick={pray.run}><Icon name="heart" />
          {t(!on ? 'iPrayed' : others === 0 ? 'youPrayed' : others === 1 ? 'prayedWithOne' : 'prayedWith', { n: others })}</button>
      )}
      {!r.mine && r.minds && r.is_anonymous && <button type="button" className="link" onClick={() => setOpen('who')}>{t('whoAsked')}</button>}
      <Problem>{pray.problem}</Problem>
      {open === 'answer' && <Answer request={r} reload={reload} onClose={() => setOpen(null)} />}
      {open === 'news' && <AddNews request={r} reload={reload} onClose={() => setOpen(null)} />}
      {open === 'remove' && <Remove request={r} reload={reload} onGone={onGone} onClose={() => setOpen(null)} />}
      {open === 'who' && <Who request={r} onClose={() => setOpen(null)} />}
    </article>
  )
}

const tooMany = (t) => (error) => (error.hint === 'enough' ? t('enoughToday') : '')

function Ask({ cell, onClose, onAsked, reload }) {
  const { t, me } = useApp()
  const open = useOpen()
  // Asking again after a lost connection finds the one already stored.
  const [id] = useState(() => crypto.randomUUID())
  const [body, setBody] = useState('')
  // Never everyone without choosing it, whichever wall was open.
  const [everyone, setEveryone] = useState(!cell)
  const [unnamed, setUnnamed] = useState(false)
  const sent = useRef(null)
  const send = useAction(async () => {
    const row = { id, body: body.trim(), for_everyone: everyone, is_anonymous: unnamed }
    const same = JSON.stringify(row)
    // Changed since: the first version may be stored, and a request is never reworded.
    if (sent.current !== null && sent.current !== same) await ask(requests().delete().eq('id', id))
    sent.current = same
    await ask(requests().upsert(row, { ignoreDuplicates: true }))
    if (open.current) {
      onClose()
      onAsked(everyone)
    }
    await reload()
  }, tooMany(t))
  return (
    // One whose answer was lost may be up, so the wall is loaded again to show it.
    <Dialog title={t('askPrayer')} onClose={() => { onClose(); if (sent.current !== null) reload() }}>
      <form className="fields" onSubmit={(e) => { e.preventDefault(); if (body.trim()) send.run() }}>
        <Field as="textarea" label={t('whatToPray')} hint={t('whatToPrayHint')} rows={3} maxLength={300} value={body} onChange={(e) => setBody(e.target.value)} />
        {cell && <Pick label={t('whoCanSee')} value={everyone ? 'everyone' : 'cell'} onPick={(v) => setEveryone(v === 'everyone')} options={[['cell', t('myCell')], ['everyone', t('everyone')]]} />}
        {me.off('prayer_wall') ? <OffNote feature="prayer_wall" /> : <p className="muted small" aria-live="polite">{t(everyone ? 'seenByEveryone' : 'seenByCell')}</p>}
        <label className="tick"><input type="checkbox" checked={unnamed} onChange={(e) => setUnnamed(e.target.checked)} /><span><strong>{t('hideMyName')}</strong><br /><span className="muted">{t(me.cell_id ? 'hideMyNameHint' : 'hideMyNameHintNoCell')}{cell && everyone && ` ${t('hideMyNameCell')}`}</span></span></label>
        <p className="note small">{t('needHelpNow')}</p>
        <Problem>{send.problem}</Problem>
        <button className="button yes" disabled={send.busy || !body.trim()}>{t(send.busy ? 'saving' : 'putOnWall')}</button>
      </form>
    </Dialog>
  )
}

// A few words on how it is going, from whoever asked.
function Update({ update: u, mine, reload }) {
  const { t, language } = useApp()
  const [asking, setAsking] = useState(false)
  const remove = useAction(async () => {
    // Gone already is what was wanted.
    await ask(supabase.from('prayer_updates').delete().eq('id', u.id))
    await reload()
  })
  return (
    <li><span className="muted small">{dayNear(u.on, language)}</span><span>{u.words}</span>
      {mine && <button type="button" className="link small" onClick={() => setAsking(true)} aria-label={`${t('takeDown')}: ${u.words}`}>{t('takeDown')}</button>}
      {asking && (
        <Dialog title={t('prayerNewsTakeDown')} onClose={() => setAsking(false)}>
          <p style={{ overflowWrap: 'anywhere' }}>{u.words}</p>
          <Problem>{remove.problem}</Problem>
          <button type="button" className="button coral" disabled={remove.busy} onClick={remove.run}>{t('takeDown')}</button>
        </Dialog>
      )}
    </li>
  )
}

function AddNews({ request, reload, onClose }) {
  const { t, me } = useApp()
  const open = useOpen()
  // Sending again after a lost connection finds the one already stored.
  const [id] = useState(() => crypto.randomUUID())
  const [words, setWords] = useState('')
  const sent = useRef(null)
  const send = useAction(async () => {
    // Changed since: the first version may be stored, and it is never reworded.
    if (sent.current !== null && sent.current !== words) await ask(supabase.from('prayer_updates').delete().eq('id', id))
    sent.current = words
    const { error } = await supabase.from('prayer_updates').insert({ id, request_id: request.id, words: words.trim() })
    if (error && error.code !== '23505') await orGone(reload)(error)
    if (open.current) onClose()
    await reload()
  }, (error) => (error.hint === 'enough' ? t('prayerNewsEnough') : ''))
  return (
    <Dialog title={t('prayerNewsTitle')} onClose={() => { onClose(); if (sent.current !== null) reload() }}>
      <form className="fields" onSubmit={(e) => { e.preventDefault(); if (words.trim()) send.run() }}>
        <Field as="textarea" label={t('prayerNewsWords')} hint={t('whatToPrayHint')} rows={3} maxLength={200} value={words} onChange={(e) => setWords(e.target.value)} />
        {me.off('prayer_updates') ? <OffNote feature="prayer_updates" /> : null}
        <p className="muted small">{t(request.for_everyone ? 'prayerNewsSeenAll' : 'prayerNewsSeenCell')} {t('prayerNewsTold')}</p>
        {request.is_anonymous && <p className="muted small">{t('prayerNewsNoName')} {t(request.cell_id ? 'hideMyNameHint' : 'hideMyNameHintNoCell')}</p>}
        <Problem>{send.problem}</Problem>
        <button className="button yes" disabled={send.busy || !words.trim()}>{t(send.busy ? 'saving' : 'prayerNewsAdd')}</button>
      </form>
    </Dialog>
  )
}

function Answer({ request, reload, onClose }) {
  const { t, me } = useApp()
  const open = useOpen()
  const [words, setWords] = useState(request.answer ?? '')
  const save = useAction(async (answer) => {
    await changed(requests().update({ answer }).eq('id', request.id).select('id')).catch(orGone(reload))
    if (open.current) onClose()
    await reload()
  })
  return (
    <Dialog title={t('howAnswered')} onClose={onClose}>
      <form className="fields" onSubmit={(e) => { e.preventDefault(); save.run(words.trim()) }}>
        <Field label={t('goodNews')} hint={t('goodNewsHint')} maxLength={100} value={words} onChange={(e) => setWords(e.target.value)} />
        {me.on('prayer_updates') && !request.answered && request.others > 0 && <p className="muted small">{t('answerTold')}</p>}
        <Problem>{save.problem}</Problem>
        <button className="button yes" disabled={save.busy}>{t(request.answered ? 'saveAnswer' : 'markAnswered')}</button>
        {request.answered && <button type="button" className="button" disabled={save.busy} onClick={() => save.run(null)}>{t('notAnsweredYet')}</button>}
      </form>
    </Dialog>
  )
}

function Remove({ request, reload, onGone, onClose }) {
  const { t } = useApp()
  const open = useOpen()
  const lost = useRef(false)
  const remove = useAction(async () => {
    try {
      await changed(requests().delete().eq('id', request.id).select('id'))
    } catch (error) {
      // Gone already, by the first try whose answer was lost.
      if (!lost.current || error.code !== '42501') {
        lost.current ||= !error.code
        await orGone(reload)(error)
      }
    }
    const here = open.current
    if (here) onClose()
    await reload()
    if (here) onGone()
  })
  return (
    <Dialog title={t('takeDownTitle')} onClose={onClose}>
      <p style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-line' }}>{request.body}</p>
      <p className="muted small">{t(request.mine ? 'takeDownSure' : 'takeDownSureOther')}</p>
      <Problem>{remove.problem}</Problem>
      <button type="button" className="button coral" disabled={remove.busy} onClick={remove.run}>{t('takeDown')}</button>
    </Dialog>
  )
}

function Who({ request, onClose }) {
  const { t } = useApp()
  const [name, setName] = useState(null)
  const look = useAction(async () => {
    // Logged first, on its own: the name is only given to someone whose look is in the log.
    await ask(supabase.rpc('note_look', { p_request: request.id }))
    setName(await ask(supabase.rpc('who_asked', { p_request: request.id })))
  })
  return (
    <Dialog title={t('whoAsked')} onClose={onClose}>
      <p role="status">{name ? <strong style={{ overflowWrap: 'anywhere' }}>{name}</strong> : t('whoAskedSure')}</p>
      <Problem>{look.problem}</Problem>
      {!name && <button type="button" className="button yes" disabled={look.busy} onClick={look.run}>{t('showName')}</button>}
    </Dialog>
  )
}

export function PrayerTile() {
  const { t, me } = useApp()
  const { data } = usePrayers(me)
  const n = data ? newOnes(data) : 0
  return (
    <Link href="/prayer" className="tile prayer-tile"><Candle />
      <span><strong>{t('prayer_wall')}</strong><span>{n ? t('someNew', { n }) : t('askOrPray')}</span></span></Link>
  )
}

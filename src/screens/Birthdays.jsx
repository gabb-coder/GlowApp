import { useState } from 'react'
import { useApp } from '../lib/app.jsx'
import { comingUp, daysIn } from '../lib/birthdays.js'
import { dayMonth, inputDate, monthShort } from '../lib/dates.js'
import { ask, supabase } from '../lib/supabase.js'
import { useAction } from '../lib/useAction.js'
import { useLoad } from '../lib/useLoad.js'
import { Dialog, Face, Field, Loading, LoadFailed, Problem } from '../ui.jsx'

// On the cell page. Nothing at all when nobody's is near.
export function ComingUp({ cell }) {
  const { t, language, me } = useApp()
  const { data, error, reload } = useLoad(async () => (await ask(supabase.from('birthdays')
    .select('month, day, profiles!inner(id, name, avatar, photo)').eq('profiles.cell_id', cell.id))).map(({ profiles, ...on }) => ({ ...profiles, ...on })), [cell.id], 'cell birthdays')
  if (!data) return error ? <LoadFailed again={reload} /> : null
  const today = inputDate(Date.now())
  const near = comingUp(data, today)
  if (!near.length) return null
  return (
    <section className="card" aria-labelledby="birthdays">
      <h2 id="birthdays">{t('birthdaysNear')}</h2>
      <ul className="near">
        {near.map((p) => (
          <li key={p.id} className={p.on === today ? 'now' : undefined}><Face person={p} size={40} /><strong>{p.id === me.id ? t('you') : p.name}</strong>
            <span>{p.on === today ? t('todayShort') : dayMonth(p.on, language)}</span></li>
        ))}
      </ul>
    </section>
  )
}

// In Settings. Only ever your own.
export const myBirthday = async (me) => (await ask(supabase.from('birthdays').select('month, day').eq('person_id', me.id)))[0] ?? null

export function MyBirthday({ onClose }) {
  const { t, me } = useApp()
  const { data, error, reload } = useLoad(() => myBirthday(me), [me.id])
  return (
    <Dialog title={t('birthday')} onClose={onClose}>
      {data === undefined ? error ? <LoadFailed again={reload} /> : <Loading /> : <Choose first={data} onClose={onClose} />}
    </Dialog>
  )
}

// Any leap year will do: it is only for the words.
const dayOf = ({ month, day }) => `2028-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`

function Choose({ first, onClose }) {
  const { t, language, me, reloadMe } = useApp()
  // Kept from when it opened, so coming back to the app does not undo what was picked.
  const [had] = useState(first)
  const [on, setOn] = useState({ month: had?.month ?? '', day: had?.day ?? '' })
  const set = (more) => setOn((now) => { const next = { ...now, ...more }; return next.day > daysIn(next.month) ? { ...next, day: '' } : next })
  const save = useAction(async () => {
    if (!on.month || !on.day) return save.setProblem(t('needBirthday'))
    await ask(supabase.from('birthdays').upsert({ person_id: me.id, ...on }))
    onClose()
  })
  const remove = useAction(async () => {
    // Removing nothing is not an error to the database: they may have been paused meanwhile, or it went from another phone.
    if (!(await ask(supabase.from('birthdays').delete().eq('person_id', me.id).select('person_id'))).length) {
      reloadMe()
      return remove.setProblem(t('birthdayStays'))
    }
    onClose()
  })
  const pick = (key, last, say) => (
    <Field key={key} as="select" label={t(key === 'day' ? 'birthDay' : 'birthMonth')} value={on[key]} onChange={(e) => set({ [key]: Number(e.target.value) || '' })}>
      <option value="">–</option>{Array.from({ length: last }, (_, i) => <option key={i} value={i + 1}>{say(i + 1)}</option>)}
    </Field>
  )
  const busy = save.busy || remove.busy
  const removing = had && <button type="button" className="button coral" disabled={busy} onClick={remove.run}>{t('removeBirthday')}</button>
  // Switched off, one that is stored can only be removed.
  if (!me.on('birthdays')) return <>
    {had ? <><strong>{dayMonth(dayOf(had), language)}</strong><p className="note">{t('birthdaysOff')}</p></> : <p>{t('noBirthday')}</p>}
    <Problem>{remove.problem}</Problem>
    {removing}
  </>
  const picks = [pick('day', daysIn(on.month), (n) => n), pick('month', 12, (month) => monthShort(dayOf({ month, day: 1 }), language))]
  return (
    <form className="fields" onSubmit={(e) => { e.preventDefault(); save.run() }}>
      <div className="two">{language === 'en' ? picks : picks.reverse()}</div>
      {on.month === 2 && on.day === 29 && <p className="muted small">{t('birthdayLeap')}</p>}
      <p className="note">{t('birthdaySeen')}</p>
      <Problem>{save.problem || remove.problem}</Problem>
      <button className="button main" disabled={busy}>{t(save.busy ? 'saving' : 'save')}</button>
      {removing}
    </form>
  )
}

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
    .select('month, day, profiles!inner(id, name, avatar, photo)').eq('profiles.cell_id', cell.id))).map(({ profiles, ...on }) => ({ ...profiles, ...on })), [cell.id])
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
export function MyBirthday({ onClose }) {
  const { t, me } = useApp()
  const { data, error, reload } = useLoad(async () => (await ask(supabase.from('birthdays').select('month, day').eq('person_id', me.id)))[0] ?? null, [me.id])
  return (
    <Dialog title={t('birthday')} onClose={onClose}>
      {data === undefined ? error ? <LoadFailed again={reload} /> : <Loading /> : <Choose first={data} onClose={onClose} />}
    </Dialog>
  )
}

function Choose({ first, onClose }) {
  const { t, language, me } = useApp()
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
    await ask(supabase.from('birthdays').delete().eq('person_id', me.id))
    onClose()
  })
  const pick = (key, last, say) => (
    <Field as="select" label={t(key === 'day' ? 'birthDay' : 'birthMonth')} value={on[key]} onChange={(e) => set({ [key]: Number(e.target.value) || '' })}>
      <option value="">–</option>{Array.from({ length: last }, (_, i) => <option key={i} value={i + 1}>{say(i + 1)}</option>)}
    </Field>
  )
  const busy = save.busy || remove.busy
  return (
    <form className="fields" onSubmit={(e) => { e.preventDefault(); save.run() }}>
      <div className="two">
        {pick('day', daysIn(on.month), (n) => n)}
        {pick('month', 12, (n) => monthShort(`2028-${String(n).padStart(2, '0')}-01`, language))}
      </div>
      {on.month === 2 && on.day === 29 && <p className="muted small">{t('birthdayLeap')}</p>}
      <p className="note">{t('birthdaySeen')}</p>
      <Problem>{save.problem || remove.problem}</Problem>
      <button className="button main" disabled={busy}>{t(save.busy ? 'saving' : 'save')}</button>
      {had && <button type="button" className="button coral" disabled={busy} onClick={remove.run}>{t('removeBirthday')}</button>}
    </form>
  )
}

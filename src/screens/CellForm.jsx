import { useState } from 'react'
import { Redirect, useSearchParams } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { ask, supabase } from '../lib/supabase.js'
import { useAction } from '../lib/useAction.js'
import { useLoad } from '../lib/useLoad.js'
import { Field, LoadFailed, Loading, OffNote, Problem } from '../ui.jsx'
import { FormPage, SheetForm, useDone, useUnsaved } from './FormPage.jsx'
import { changed } from './MeetingForm.jsx'

const KEYS = ['name', 'name_zh', 'place', 'place_zh', 'whatsapp_url']
const WHATSAPP = /^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9]+$/

// Without ?cell= this makes a new cell, which only developers can do.
export default function CellForm() {
  const { t, me } = useApp()
  const [params] = useSearchParams()
  const cellId = params.get('cell')
  const [first, setFirst] = useState(cellId ? null : {})
  const { error, reload } = useLoad(async () => {
    if (!cellId) return
    const [cell] = await ask(supabase.from('cells').select('*').eq('id', cellId))
    if (!cell) throw new Error('No such cell')
    setFirst((old) => old ?? cell)
  }, [cellId])
  if (!(me.isDeveloper || me.leads.includes(cellId))) return <Redirect to="/cell" replace />
  const back = params.get('from') === 'console' ? '/console/cells' : `/cell?cell=${cellId}`
  return (
    <FormPage title={t(cellId ? 'cellDetails' : 'newCell')} back={back}>
      {first ? <Form first={first} back={back} /> : <main className="sheet">{error ? <LoadFailed again={reload} /> : <Loading />}</main>}
    </FormPage>
  )
}

function Form({ first, back }) {
  const { t } = useApp()
  const done = useDone()
  const [form, setForm] = useState(() => Object.fromEntries(KEYS.map((k) => [k, first[k] ?? ''])))
  const [start] = useState(form)
  useUnsaved(JSON.stringify(form) !== JSON.stringify(start))
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value })
  const save = useAction(async () => {
    const row = Object.fromEntries(KEYS.map((k) => [k, form[k].trim() || null]))
    if (!row.name) return save.setProblem(t('needCellName'))
    // WhatsApp adds tracking after a "?", which the button does not need.
    row.whatsapp_url = row.whatsapp_url?.split('?')[0].replace(/\/$/, '') ?? null
    if (row.whatsapp_url && !WHATSAPP.test(row.whatsapp_url)) return save.setProblem(t('badWhatsApp'))
    if (first.id) await changed(supabase.from('cells').update(row).eq('id', first.id).select('id'))
    else await ask(supabase.from('cells').insert(row))
    done(back)
  }, (error) => (error.code === '23505' ? t('nameTaken') : ''))
  const zh = (label) => ({ label: t('inChinese'), 'aria-label': `${label}, ${t('inChinese')}` })
  return (
    <SheetForm style={{ paddingTop: 16 }} noValidate onSubmit={(e) => { e.preventDefault(); save.run() }}>
      <OffNote feature="cell_groups" />
      <section className="card">
        <Field label={t('cellNameLabel')} hint={t('cellNameHint')} value={form.name} onChange={set('name')} maxLength={60} />
        <Field label={t('inChinese')} aria-label={t('cellNameChinese')} hint={t('cellNameHintChinese')} lang="zh-Hans" placeholder="灯笼" value={form.name_zh} onChange={set('name_zh')} maxLength={60} />
      </section>
      <section className="card">
        <Field label={t('place')} value={form.place} onChange={set('place')} maxLength={120} />
        <Field {...zh(t('place'))} lang="zh-Hans" value={form.place_zh} onChange={set('place_zh')} maxLength={120} />
        <Field label={t('whatsappLink')} type="url" inputMode="url" value={form.whatsapp_url} onChange={set('whatsapp_url')} placeholder="https://chat.whatsapp.com/…" autoCapitalize="none" />
      </section>
      <Problem>{save.problem}</Problem>
      <button className="button main" disabled={save.busy}>{t(save.busy ? 'saving' : 'save')}</button>
    </SheetForm>
  )
}

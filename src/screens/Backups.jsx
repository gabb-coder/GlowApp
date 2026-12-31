import { useState } from 'react'
import { useApp } from '../lib/app.jsx'
import { lock } from '../lib/backup.js'
import { inputDate, logTime } from '../lib/dates.js'
import { giveFile } from '../lib/file.js'
import { ask, noteGuess, supabase } from '../lib/supabase.js'
import { useAction } from '../lib/useAction.js'
import { useLoad } from '../lib/useLoad.js'
import { Dialog, Icon, Loading, LoadFailed, Password, Problem } from '../ui.jsx'

const MONTH = 30 * 864e5

// For the owner only. The database checks.
export function Backups() {
  const { t, language } = useApp()
  const [open, setOpen] = useState(false)
  const { data, error, reload } = useLoad(() => ask(supabase.rpc('backup_state')), [])
  const old = data && !(Date.now() - Date.parse(data.downloaded) < MONTH)
  return <>
    <h1>{t('backups')}</h1>
    {!data ? error ? <LoadFailed again={reload} /> : <Loading /> : (
      <section className="panel backups" aria-label={t('backups')}>
        <p className="muted small">{t(data.nightly ? 'backupNightly' : 'backupNone', { at: data.nightly && logTime(data.nightly, language) })}</p>
        <p className={old ? 'alert small' : 'muted small'}>{data.downloaded ? t('backupLast', { at: logTime(data.downloaded, language) }) : t('backupNever')}</p>
        <button type="button" className="button slim" onClick={() => setOpen(true)}><Icon name="lock" />{t('backupGet')}</button>
      </section>
    )}
    {open && <Download onClose={() => { setOpen(false); reload() }} />}
  </>
}

function Download({ onClose }) {
  const { t } = useApp()
  const [mine, setMine] = useState('')
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  // A phone shares a file only right after a tap, so it is made first and saved with a second tap.
  const [ready, setReady] = useState(null)
  const [saved, setSaved] = useState(false)
  const make = useAction(async () => {
    if (!mine) return make.setProblem(t('needYourPassword'))
    if (password.length < 12) return make.setProblem(t('backupShort'))
    if (password !== again) return make.setProblem(t('backupDiffer'))
    if (!await noteGuess('password', mine)) return make.setProblem(t('tooManyTries'))
    const copy = await ask(supabase.rpc('download_backup', { p_password: mine }))
    if (!copy) return make.setProblem(t('wrongCurrent'))
    setReady({ name: `glow-gen-${inputDate(copy.taken_at)}.backup`, content: await lock(JSON.stringify(copy), password) })
  })
  const save = useAction(async () => { if (await giveFile(ready.name, 'application/octet-stream', ready.content)) setSaved(true) })
  return (
    <Dialog title={t('backupGet')} onClose={onClose}>
      {ready ? <>
        <p role="status">{t(saved ? 'backupSaved' : 'backupReady')}</p>
        <Problem>{save.problem}</Problem>
        <button type="button" className={saved ? 'button' : 'button main'} disabled={save.busy} onClick={save.run}>{t('backupSave')}</button>
      </> : (
        <form className="fields" noValidate onSubmit={(e) => { e.preventDefault(); make.run() }}>
          <p>{t('backupWhat')}</p>
          <p className="muted small">{t('backupLeftOut')}</p>
          <Password label={t('backupYours')} value={mine} onChange={(e) => setMine(e.target.value)} autoComplete="current-password" />
          <Password label={t('backupPassword')} hint={t('backupPasswordHint')} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" />
          <Password label={t('backupPasswordAgain')} value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="off" />
          <Problem>{make.problem}</Problem>
          <button className="button main" disabled={make.busy}>{t(make.busy ? 'backupMaking' : 'backupMake')}</button>
        </form>
      )}
    </Dialog>
  )
}

import { useApp } from '../lib/app.jsx'
import { firstName } from '../lib/names.js'
import { useAction } from '../lib/useAction.js'
import { Icon, Languages, Problem, Screen } from '../ui.jsx'

export default function Locked() {
  const { t, me, reloadMe, signOut } = useApp()
  const waiting = me.status === 'waiting_for_parent'
  const check = useAction(async () => { if (await reloadMe() === false) throw new Error('offline') })
  return (
    <Screen scene="join">
      <header className="sky low">
        <div style={{ alignSelf: 'flex-end' }}><Languages /></div>
        <h1 style={{ maxWidth: 270 }}>{waiting ? t('waitingTitle', { name: firstName(me.name) }) : t('pausedTitle')}</h1>
      </header>
      <main className="sheet" style={{ paddingTop: 26 }}>
        {waiting ? <>
          <div className="note"><span className="row"><Icon name="heart" size={24} /><span>{t('waitingLead')}</span></span></div>
          <p>{t(me.cell_id ? 'waitingText' : 'waitingTextTeam')}</p>
          <p className="muted">{t(me.cell_id ? 'waitingStuck' : 'waitingStuckTeam')}</p>
          <Problem>{check.problem}</Problem>
          <button type="button" className="button main push" disabled={check.busy} onClick={check.run}>{t('checkAgain')}</button>
        </> : <p>{t('pausedText')}</p>}
        <button type="button" className={`link ${waiting ? '' : 'push'}`} onClick={signOut}>{t('signOut')}</button>
      </main>
    </Screen>
  )
}

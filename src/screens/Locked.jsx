import { useApp } from '../lib/app.jsx'
import { Languages, Screen } from '../ui.jsx'

export default function Locked() {
  const { t, signOut } = useApp()
  return (
    <Screen scene="join">
      <header className="sky low">
        <div style={{ alignSelf: 'flex-end' }}><Languages /></div>
        <h1 style={{ maxWidth: 270 }}>{t('pausedTitle')}</h1>
      </header>
      <main className="sheet" style={{ paddingTop: 26 }}>
        <p>{t('pausedText')}</p>
        <button type="button" className="link push" onClick={signOut}>{t('signOut')}</button>
      </main>
    </Screen>
  )
}

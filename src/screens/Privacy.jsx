import { useLayoutEffect } from 'react'
import { useApp } from '../lib/app.jsx'
import { Icon, Screen } from '../ui.jsx'

export default function Privacy() {
  const { t } = useApp()
  // Opened from the foot of a form, so it would otherwise start part-way down.
  useLayoutEffect(() => { scrollTo(0, 0) }, [])
  return (
    <Screen scene="form">
      <header className="form-top">
        <button type="button" className="round" aria-label={t('back')} onClick={() => (history.length > 1 ? history.back() : location.assign('/'))}><Icon name="back" size={22} weight={2.1} /></button>
        <h1>{t('privacyTitle')}</h1>
      </header>
      <main className="sheet">
        {['Keep', 'See', 'Camp', 'Extra', 'Phone', 'Copies', 'Ask'].map((part) => (
          <section key={part} className="card" style={{ gap: 6 }}><h2>{t(`privacy${part}Title`)}</h2><p>{t(`privacy${part}`)}</p></section>
        ))}
      </main>
    </Screen>
  )
}

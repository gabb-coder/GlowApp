import { Link } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { Icon, Screen } from '../ui.jsx'

export function FormPage({ title, back, children }) {
  const { t } = useApp()
  return (
    <Screen scene="form">
      <header className="form-top"><Link href={back} className="round" aria-label={t('back')}><Icon name="back" size={22} weight={2.1} /></Link><h1>{title}</h1></header>
      {children}
    </Screen>
  )
}

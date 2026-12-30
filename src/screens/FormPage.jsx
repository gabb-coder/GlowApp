import { Link } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { Icon, Screen } from '../ui.jsx'

export function FormPage({ title, sub, back, scene = 'form', children }) {
  const { t } = useApp()
  return (
    <Screen scene={scene}>
      <header className="form-top"><Link href={back} className="round" aria-label={t('back')}><Icon name="back" size={22} weight={2.1} /></Link>
        {sub ? <span><h1>{title}</h1><span className="small">{sub}</span></span> : <h1>{title}</h1>}</header>
      {children}
    </Screen>
  )
}

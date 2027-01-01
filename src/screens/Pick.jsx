import { useApp } from '../lib/app.jsx'

// A few choices side by side. Each option is [key, words, how many are new].
export function Pick({ label, value, onPick, options }) {
  const { t } = useApp()
  return (
    <div className="pick" role="group" aria-label={label}>
      {options.map(([key, text, n]) => <button key={key} type="button" aria-pressed={value === key} aria-label={text} aria-description={n ? t('someNew', { n }) : undefined} onClick={() => onPick(key)}>{text}{n > 0 && <small>{n}</small>}</button>)}
    </div>
  )
}

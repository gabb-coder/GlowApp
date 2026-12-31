import { useApp } from '../lib/app.jsx'
import { Field } from '../ui.jsx'

// A field in English and the same in Chinese, which may be left empty.
export function Both({ label, name, form, set, hint, ...more }) {
  const { t } = useApp()
  return <>
    <Field label={label} hint={hint} value={form[name]} onChange={set(name)} {...more} />
    <Field label={t('inChinese')} aria-label={`${label}, ${t('inChinese')}`} lang="zh-Hans" value={form[`${name}_zh`]} onChange={set(`${name}_zh`)} {...more} />
  </>
}

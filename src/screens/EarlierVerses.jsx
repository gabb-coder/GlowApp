import { useState } from 'react'
import { useSearchParams } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { dayBefore, dayTitle } from '../lib/dates.js'
import { useKept, useVerse, verseFor, verseNamed } from '../lib/verse.js'
import { LoadFailed, Loading, showMore } from '../ui.jsx'
import { FormPage } from './FormPage.jsx'
import { Pick } from './Pick.jsx'
import { KeepVerse, ShareVerse } from './Verse.jsx'

const DAYS = 30
const FEW = 10

// The verses of the last month, and the ones you saved.
export default function EarlierVerses() {
  const { t, language, me } = useApp()
  const [params, setParams] = useSearchParams()
  const { day, list, noList } = useVerse()
  const kept = useKept(me)
  const [most, setMost] = useState(FEW)
  const which = params.has('saved') ? 'saved' : 'earlier'
  const saved = list && kept.data?.map((id) => ({ key: id, verse: verseNamed(id, list) })).filter((v) => v.verse)
  const all = which === 'saved' ? saved
    : list && Array.from({ length: DAYS }, (_, i) => dayBefore(day, i + 1)).map((date) => ({ key: date, date, verse: verseFor(date, list) }))
  return (
    <FormPage title={t('verseEarlier')} back="/verse" roomy>
      <main className="sheet" style={{ paddingTop: 22 }}>
        <Pick label={t('verseWhich')} value={which} onPick={(key) => { setMost(FEW); setParams(key === 'saved' ? { saved: '' } : {}, { replace: true }) }} options={[['earlier', t('verseLastDays', { n: DAYS })], ['saved', t('verseSaved')]]} />
        {noList || (kept.error && !kept.data) ? <LoadFailed again={() => (noList ? location.reload() : kept.reload())} /> : !all ? <Loading /> : !all.length
          ? <section className="card"><strong>{t('verseNoneSaved')}</strong><span className="muted">{t('verseNoneSavedHint')}</span></section>
          : <div className="rows many">
              {all.slice(0, most).map(({ key, date, verse }) => (
                <article key={key} className="card old-verse" tabIndex={-1} aria-label={verse[language].ref}>
                  {date && <span className="muted small">{dayTitle(date, language)}</span>}
                  <p className="serif">{verse[language].text}</p>
                  <span className="ref small">{verse[language].ref}{verse[language].from}</span>
                  <div className="two"><KeepVerse verse={verse} kept={kept} /><ShareVerse verse={verse} /></div>
                </article>
              ))}
              {all.length > most && <button type="button" className="button" onClick={(e) => showMore(e, () => setMost(all.length))}>{t('showMore')}</button>}
            </div>}
      </main>
    </FormPage>
  )
}

import { useState } from 'react'
import { Redirect, useSearchParams } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { inLang, ourName } from '../lib/cells.js'
import { shortDate } from '../lib/dates.js'
import { ask, supabase } from '../lib/supabase.js'
import { useLoad } from '../lib/useLoad.js'
import { LoadFailed, Loading, showMore } from '../ui.jsx'
import { FormPage } from './FormPage.jsx'

const FEW = 12

// What a cell has read and talked about, the latest first. The database gives back only cells this person is in or leads.
const load = async (cell) => {
  // One is over three hours after it starts. Until then it is on the cell page.
  const until = new Date(Date.now() - 3 * 36e5).toISOString()
  const [cells, meetings] = await Promise.all([
    ask(supabase.from('cells').select('id, name, name_zh').eq('id', cell)),
    ask(supabase.from('cell_meetings').select('id, starts_at, passage, passage_zh, study_questions(*)').eq('cell_id', cell).is('cancelled_at', null)
      .lt('starts_at', until).order('starts_at', { ascending: false }).limit(200)),
  ])
  if (!cells.length) return null
  for (const m of meetings) m.study_questions.sort((a, b) => a.position - b.position)
  return { cell: cells[0], meetings: meetings.filter((m) => inLang(m, 'passage', 'en') || m.study_questions.length) }
}

export default function PastMeetings() {
  const { t, language, me } = useApp()
  const [params] = useSearchParams()
  const id = params.get('cell') || me.cell_id
  const { data, error, reload } = useLoad(() => (/^[0-9a-f-]{36}$/.test(id ?? '') ? load(id) : null), [id, me.id])
  const [most, setMost] = useState(FEW)
  if (data === null || !me.on('cell_groups')) return <Redirect to="/cell" replace />
  return (
    <FormPage title={t('pastMeetings')} sub={data ? t('cellName', { name: ourName(data.cell, language) }) : ' '} back={`/cell?cell=${id}`} roomy>
      <main className="sheet" style={{ paddingTop: 22 }}>
        {!data ? error ? <LoadFailed again={reload} /> : <Loading /> : !data.meetings.length
          ? <section className="card"><strong>{t('pastNone')}</strong><span className="muted">{t('pastNoneHint')}</span></section>
          : <div className="rows many">{data.meetings.slice(0, most).map((m) => <Past key={m.id} meeting={m} />)}
            {data.meetings.length > most && <button type="button" className="button" onClick={(e) => showMore(e, () => setMost(most + FEW))}>{t('showMore')}</button>}</div>}
      </main>
    </FormPage>
  )
}

function Past({ meeting: m }) {
  const { t, language } = useApp()
  const passage = inLang(m, 'passage', language)
  return (
    <article className="card sun past" tabIndex={-1} aria-label={shortDate(m.starts_at, language)}>
      <span className="small">{shortDate(m.starts_at, language)}</span>
      <h2>{passage || t('toTalkAbout')}</h2>
      {m.study_questions.length > 0 && <ol>{m.study_questions.map((q) => <li key={q.id}>{inLang(q, 'question', language)}</li>)}</ol>}
    </article>
  )
}

import { useState } from 'react'
import { useSearchParams } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { ourName } from '../lib/cells.js'
import { dayMonthShort, monthTitle, shortDay } from '../lib/dates.js'
import { ask, supabase } from '../lib/supabase.js'
import { lately, scale } from '../lib/trends.js'
import { useLoad } from '../lib/useLoad.js'
import { Loading, LoadFailed } from '../ui.jsx'
import { FormPage } from './FormPage.jsx'

const FEW = 8

export default function Trends() {
  const { t, language, me } = useApp()
  const [params, setParams] = useSearchParams()
  const { data, error, reload } = useLoad(() => ask(supabase.rpc('attendance_trends')), [me.id])
  const cell = data?.length === 1 ? data[0] : data?.find((c) => c.cell_id === params.get('cell'))
  const show = (id) => setParams((now) => { now.delete('cell'); if (id) now.set('cell', id); return now }, { replace: true })
  const named = (c) => t('cellName', { name: ourName(c, language) })
  const back = params.has('follow-up') ? '/follow-up' : cell && (me.isDeveloper || me.leads.includes(cell.cell_id)) ? `/cell?cell=${cell.cell_id}` : '/cell'
  return (
    <FormPage title={t('attendance_trends')} sub={data?.length === 1 ? named(cell) : undefined} back={back} roomy>
      <main className="sheet follow-up">
        {!data ? error ? <LoadFailed again={reload} /> : <Loading /> : !data.length ? <Empty /> : <>
          {data.length > 1 && (
            <label><span className="hidden">{t('chooseCell')}</span>
              <select className="input" value={cell?.cell_id ?? ''} onChange={(e) => show(e.target.value)}>
                <option value="">{t('allCells')}</option>
                {data.map((c) => <option key={c.cell_id} value={c.cell_id}>{named(c)}</option>)}
              </select>
            </label>
          )}
          <div className="pairs">{cell ? <OneCell key={cell.cell_id} cell={cell} /> : <AllCells cells={data} named={named} show={show} />}</div>
          <p className="muted small">{t('trendsHint')}</p>
        </>}
      </main>
    </FormPage>
  )
}

const Empty = () => {
  const { t } = useApp()
  return <section className="card"><strong>{t('noTrends')}</strong><span className="muted">{t('noTrendsHint')}</span></section>
}

const most = (meetings) => Math.max(...meetings.map((m) => m.total))

function OneCell({ cell }) {
  const { t, language } = useApp()
  const [all, setAll] = useState(false)
  const { meetings, joined } = cell
  const latest = meetings.toReversed()
  const top = Math.max(1, ...joined.map((j) => j.people))
  return <>
    {meetings.length < 2 ? <Empty /> : (
      <section className="card" aria-labelledby="came">
        <Lately id="came" meetings={meetings} />
        <Chart meetings={meetings} top={scale(most(meetings))} />
        <table className="counts">
          <thead><tr><th scope="col">{t('date')}</th><th scope="col">{t('cameShort')}</th><th scope="col">{t('onTheList')}</th><th scope="col">{t('visitors')}</th></tr></thead>
          <tbody>{(all ? latest : latest.slice(0, FEW)).map((m, i) => <tr key={i}><th scope="row">{shortDay(m.day, language)}</th><td>{m.here}</td><td>{m.total}</td><td>{m.visitors}</td></tr>)}</tbody>
        </table>
        {meetings.length > FEW && <button type="button" className="button slim" aria-expanded={all} onClick={() => setAll(!all)}>{t(all ? 'showFewer' : 'showMore')}</button>}
      </section>
    )}
    {joined.length > 0 && (
      <section className="card" aria-labelledby="joined">
        <h2 id="joined">{t('newInCell')}</h2>
        <dl className="months-joined">
          {joined.map((j) => <div key={j.month}><dt>{monthTitle(j.month, language)}</dt><dd><i aria-hidden="true" style={{ width: `${j.people / top * 100}%` }} /><b>{j.people}</b></dd></div>)}
        </dl>
        <p className="muted small">{t('newInCellHint')}</p>
      </section>
    )}
  </>
}

// Every chart has the same scale, so the cells can be compared.
function AllCells({ cells, named, show }) {
  const { t, language } = useApp()
  const enough = cells.filter((c) => c.meetings.length > 1)
  const top = scale(Math.max(1, ...enough.map((c) => most(c.meetings))))
  return cells.map((c) => (
    <section key={c.cell_id} className="card" aria-label={named(c)}>
      <h2 style={{ overflowWrap: 'anywhere' }}>{named(c)}</h2>
      {enough.includes(c) ? <><Lately meetings={c.meetings} /><Chart meetings={c.meetings} top={top} small /></> : <span className="muted">{t('noTrends')}</span>}
      {c.joined.length > 0 && <p className="small">{t('joinedSince', { n: c.joined.reduce((sum, j) => sum + j.people, 0), month: monthTitle(c.joined[0].month, language) })}</p>}
      <button type="button" className="button slim" aria-label={`${t('seeNumbers')}, ${named(c)}`} onClick={() => { show(c.cell_id); scrollTo(0, 0) }}>{t('seeNumbers')}</button>
    </section>
  ))
}

function Lately({ id, meetings }) {
  const { t, language } = useApp()
  const { n, now, before } = lately(meetings)
  if (now === null) return null
  return <div className="lately"><strong id={id}>{t('percentCame', { n: now })}</strong><span className="muted small">{[t('lastMeetings', { n }), before !== null && t('fourBefore', { n: before })].filter(Boolean).join(language === 'en' ? ' ' : '')}</span></div>
}

// One column for each meeting: as tall as the list, and filled as far as people came.
// The table has every number, so this only adds to it.
function Chart({ meetings, top, small }) {
  const { t, language } = useApp()
  const [at, setAt] = useState(null)
  const shown = meetings[at] ?? meetings.at(-1)
  const said = (m) => [`${shortDay(m.day, language)}${language === 'en' ? ': ' : '：'}${t('countCame', { n: m.here, total: m.total })}`,
    m.visitors && t(m.visitors === 1 ? 'oneVisitor' : 'someVisitors', { n: m.visitors })].filter(Boolean).join(language === 'en' ? ', ' : '，')
  const point = (e) => {
    // Asks the browser what is there. Where things are drawn larger, older ones do not measure the pointer and the chart alike.
    const under = document.elementFromPoint(e.clientX, e.clientY)
    const i = [...e.currentTarget.children].findIndex((column) => column.contains(under))
    if (i >= 0) setAt(i)
  }
  return (
    <figure className="trend">
      <div role="img" aria-label={t('chartOf', { n: meetings.length, from: dayMonthShort(meetings[0].day, language), to: dayMonthShort(meetings.at(-1).day, language) })}>
        <div className="scale" style={{ height: small ? 90 : 140 }}>{[top, top / 2, 0].map((n) => <span key={n}><b>{n}</b></span>)}</div>
        <div className={`columns ${at === null ? '' : 'picked'}`} style={{ height: small ? 90 : 140 }} onPointerDown={point} onPointerMove={point}>
          {meetings.map((m, i) => <span key={i} className={m === shown ? 'now' : undefined}><i style={{ height: `${m.total / top * 100}%` }} /><i style={{ height: `${m.here / top * 100}%` }} /></span>)}
        </div>
        <div className="ends"><span>{dayMonthShort(meetings[0].day, language)}</span><span>{dayMonthShort(meetings.at(-1).day, language)}</span></div>
      </div>
      <figcaption><span className="keys"><span><i />{t('cameShort')}</span><span><i />{t('onTheList')}</span></span>
        <span className="muted small">{said(shown)}</span></figcaption>
    </figure>
  )
}

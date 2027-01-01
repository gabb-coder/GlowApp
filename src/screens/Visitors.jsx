import { Redirect, useSearchParams } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { openCode, ourName } from '../lib/cells.js'
import { shortDay } from '../lib/dates.js'
import { firstName } from '../lib/names.js'
import { ask, supabase } from '../lib/supabase.js'
import { useLoad } from '../lib/useLoad.js'
import { Icon, LoadFailed, Loading, OffNote } from '../ui.jsx'
import { FormPage } from './FormPage.jsx'

const load = async (cell) => {
  const [cells, visitors, people, code] = await Promise.all([
    ask(supabase.from('cells').select('id, name, name_zh').eq('id', cell)),
    ask(supabase.rpc('regular_visitors', { p_cell: cell })),
    ask(supabase.from('profiles').select('name').eq('cell_id', cell)),
    openCode(cell),
  ])
  return cells.length ? { cell: cells[0], visitors, people, code } : null
}

// Visitors who came to this cell more than once, each with an invitation ready to send.
export default function Visitors() {
  const { t, language, me } = useApp()
  const [params] = useSearchParams()
  const id = params.get('cell')
  const mine = me.takesAttendance && me.on('visitor_invites') && /^[0-9a-f-]{36}$/.test(id ?? '') && (me.isDeveloper || me.leads.includes(id))
  const { data, error, reload } = useLoad(() => (mine ? load(id) : null), [id, me.id, mine])
  if (data === null || !mine) return <Redirect to="/cell" replace />
  const name = data && t('cellName', { name: ourName(data.cell, language) })
  const joined = (visitor) => data.people.some((p) => firstName(p.name).toLowerCase() === visitor.name.trim().toLowerCase() || p.name.toLowerCase() === visitor.name.trim().toLowerCase())
  const message = (visitor) => [t('visitorInvite', { name: visitor.name, cell: name }), t('inviteOpen', { link: location.origin }), t('inviteUse', { code: data.code.code })].join('\n')
  return (
    <FormPage title={t('regularVisitors')} sub={name ?? ' '} back={`/cell?cell=${id}`} roomy>
      <main className="sheet" style={{ paddingTop: 22 }}>
        <OffNote feature="visitor_invites" />
        {!data ? error ? <LoadFailed again={reload} /> : <Loading /> : !data.visitors.length
          ? <section className="card"><strong>{t('visitorsNone')}</strong><span className="muted">{t('visitorsNoneHint')}</span></section> : <>
            <p className="muted">{t('visitorsWhat')}</p>
            {!data.code && <p className="note">{t('noCode')}</p>}
            <div className="rows many">
              {data.visitors.map((v) => (
                <section key={v.name} className="card visitor" aria-label={v.name}>
                  <span><strong>{v.name}</strong><span className="muted small">{t('cameTimes', { n: v.times, date: shortDay(v.last_came, language) })}</span>
                    {joined(v) && <span className="noted small">{t('visitorJoined')}</span>}</span>
                  {data.code && <a className="button slim green" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(message(v))}`} aria-label={`${t('inviteSend')}, ${v.name}`}><Icon name="chat" />{t('inviteSend')}</a>}
                </section>
              ))}
            </div>
          </>}
      </main>
    </FormPage>
  )
}

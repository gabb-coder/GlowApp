import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, Redirect } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { ourName } from '../lib/cells.js'
import { quizName } from '../lib/quiz.js'
import { inputDate, logTime, mayBeUnder18, shortDate, shortDay } from '../lib/dates.js'
import { ask, supabase } from '../lib/supabase.js'
import { clearFolder, clearPhotos } from '../lib/photos.js'
import { useAction } from '../lib/useAction.js'
import { useLoad } from '../lib/useLoad.js'
import { Dialog, Face, Field, Icon, Loading, LoadFailed, Problem, usePageTitle } from '../ui.jsx'
import { Copy } from './Cell.jsx'
import { changed } from './MeetingForm.jsx'
import { SendToParent } from './SendToParent.jsx'
import { Backups } from './Backups.jsx'
import scene from '../art/scene-console.svg'

const LEVELS = ['member', 'leader', 'developer']
const FEATURES = ['quiz', 'worship_schedule', 'cell_groups', 'attendance_and_follow_up', 'events_and_camp', 'prayer_wall', 'todays_verse',
  'announcements', 'sermon_notes', 'reading_plan', 'birthdays', 'attendance_trends', 'add_to_calendar', 'camp_medical', 'camp_album', 'notifications']
const PAGE = 20

const run = (name, args) => ask(supabase.rpc(name, args))

const whyNot = (t) => (error) => (/not active/.test(error.message) ? t('needsActive') : '')

// Supabase returns at most 1,000 rows at a time, so ask again until there are no more.
async function everyone(columns) {
  const all = []
  for (;;) {
    const page = await ask(supabase.from('profiles')
      .select(columns).order('created_at').order('id').range(all.length, all.length + 999))
    all.push(...page)
    if (page.length < 1000) return all
  }
}

const allCells = () => ask(supabase.from('cells').select('*').order('name'))

function useCellName(cells) {
  const { t, language } = useApp()
  return (id) => {
    const cell = cells?.find((c) => c.id === id)
    return cell ? t('cellName', { name: ourName(cell, language) }) : t('noParticularCell')
  }
}

// Each part is a page of its own, at /console and /console/<id>.
const PARTS = [
  { id: '', name: 'people', icon: 'people', Page: People },
  { id: 'features', name: 'features', icon: 'switch', Page: Features },
  { id: 'changes', name: 'changes', icon: 'clock', Page: Changes },
  { id: 'cells', name: 'cells', icon: 'cells', Page: Cells },
  { id: 'backups', name: 'backups', icon: 'lock', Page: Backups, ownerOnly: true },
]

export default function Console({ part = '' }) {
  const { me } = useApp()
  const parts = PARTS.filter((p) => !p.ownerOnly || me.isOwner)
  const here = parts.find((p) => p.id === part)
  return here ? <Frame parts={parts} here={here} /> : <Redirect to="/console" replace />
}

function Frame({ parts, here }) {
  const { t, me, reloadMe } = useApp()
  const page = usePageTitle()
  useLayoutEffect(() => { scrollTo(0, 0) }, [here])
  // Kept here, so a switch that is still being saved finishes, or says it failed, after they open another part.
  const again = useRef(null)
  const flip = useAction(async (key, on) => {
    await changed(supabase.from('feature_switches').update({ is_on: on }).eq('key', key).select('key'))
    await Promise.all([again.current?.(), reloadMe()])
  })
  return (
    <div ref={page} className="console">
      <aside className="side">
        <div className="side-top">
          <div className="side-head">
            <Link href="/" className="round out" aria-label={t('backToApp')} title={t('backToApp')}><Icon name="back" size={26} weight={2.8} /></Link>
            <span><span className="serif">Glow Gen</span><small>{t('console')}</small></span>
          </div>
          <nav aria-label={t('console')}>
            {parts.map(({ id, name, icon }) => (
              <Link key={id} href={id ? `/console/${id}` : '/console'} aria-current={id === here.id ? 'page' : undefined}><Icon name={icon} />{t(name)}</Link>
            ))}
          </nav>
        </div>
        <div className="side-scene"><img src={scene} alt="" /></div>
        <div className="side-me"><Face person={me} size={42} /><span><strong>{me.name}</strong><br />{t(me.isOwner ? 'owner' : 'developer')}</span></div>
      </aside>
      <main className="board"><here.Page flip={flip} again={again} /><Problem>{flip.problem}</Problem></main>
    </div>
  )
}

function People() {
  const { t } = useApp()
  // The title is drawn again once the list is here, and must keep the focus.
  const page = usePageTitle()
  const [open, setOpen] = useState(null)
  const { data, error, reload } = useLoad(async () => {
    const [people, cells, owners, codes, links] = await Promise.all([
      everyone('id, name, avatar, photo, level, status, cell_id, person_details(email, birth_year), leader_areas(area, cell_id), parent_approvals(parent_phone, answer)'),
      allCells(),
      ask(supabase.from('owner').select('person_id')),
      ask(supabase.from('invite_codes').select('*').is('stopped_at', null).gt('expires_at', new Date().toISOString()).order('created_at', { ascending: false })),
      ask(supabase.rpc('parent_links')),
    ])
    const owner = owners[0]?.person_id
    // The owner first, then whoever has the most access, as in the design.
    people.sort((a, b) => (b.id === owner) - (a.id === owner) || LEVELS.indexOf(b.level) - LEVELS.indexOf(a.level) || a.name.localeCompare(b.name))
    return { people, cells, owner, codes: codes.filter((c) => c.uses < c.max_uses), links }
  }, [])
  const cellName = useCellName(data?.cells)
  const person = data?.people.find((p) => p.id === open?.id)
  const close = () => setOpen(null)
  if (!data) return <div ref={page} className="whole"><h1>{t('peopleAndAccess')}</h1>{error ? <LoadFailed again={reload} /> : <Loading />}</div>
  return <div ref={page} className="whole">
    <List data={data} cellName={cellName} onOpen={setOpen} />
    {open?.kind === 'code' && <NewCode data={data} cellName={cellName} refresh={reload} onClose={close} />}
    {open?.kind === 'person' && person && <Person key={person.id} person={person} made={data.links.find((l) => l.person_id === person.id)} owner={data.owner} cells={data.cells} cellName={cellName} refresh={reload} onRemove={() => setOpen({ kind: 'remove', person })} onClose={close} />}
    {/* Keeps the person itself: they leave the list before their files are gone. */}
    {open?.kind === 'remove' && <Remove person={open.person} refresh={reload} onClose={close} />}
    {open?.kind === 'level' && person && <Level person={person} level={open.level} refresh={reload} onClose={close}
      onDone={() => setOpen(open.level === 'leader' ? { kind: 'person', id: person.id } : null)} />}
  </div>
}

function List({ data, cellName, onOpen }) {
  const { t, language, me } = useApp()
  const [search, setSearch] = useState('')
  const [size, setSize] = useState(PAGE)
  const wanted = search.trim().toLowerCase()
  const found = data.people.filter((p) => `${p.name} ${p.person_details?.email}`.toLowerCase().includes(wanted))
  const shown = found.slice(0, size)
  // The database refuses these too. This only keeps people from trying.
  const fixed = (p) => p.id === me.id || p.id === data.owner || (p.level === 'developer' && !me.isOwner)
  const levels = (p) => LEVELS.filter((l) => l !== 'developer' || me.isOwner || p.level === 'developer')

  // Always asks first: one arrow key on this list picks the next level.
  const choose = (person, next) => next !== person.level && onOpen({ kind: 'level', id: person.id, level: next })
  const area = (p) => {
    if (p.level === 'developer') return t('everything')
    const leads = p.leader_areas.map((a) => (a.area === 'cell' ? cellName(a.cell_id) : t(a.area)))
    if (p.level === 'leader') return leads.join(language === 'en' ? ', ' : '、') || <span className="alert">{t('leadsNothing')}</span>
    return p.cell_id ? cellName(p.cell_id) : t('none')
  }

  return <>
    <div className="board-top">
      <h1>{t('peopleAndAccess')}</h1>
      <div>
        <input className="input" type="search" placeholder={t('findPerson')} aria-label={t('findPerson')} value={search} onChange={(e) => { setSearch(e.target.value); setSize(PAGE) }} />
        <button type="button" className="button main" onClick={() => onOpen({ kind: 'code' })}><Icon name="plus" weight={2.3} />{t('newInviteCode')}</button>
      </div>
    </div>
    <section className="panel" aria-label={t('people')}>
      <div className="scroll">
        <table role="table">
          <thead role="rowgroup"><tr role="row">
            <th scope="col" role="columnheader" style={{ width: '27%' }}>{t('person')}</th><th scope="col" role="columnheader" style={{ width: 140 }}>{t('accountLevel')}</th>
            <th scope="col" role="columnheader">{t('cellOrArea')}</th><th scope="col" role="columnheader" className="how">{t('status')}</th><th scope="col" role="columnheader" style={{ width: 58 }}><span className="hidden">{t('change')}</span></th>
          </tr></thead>
          <tbody role="rowgroup">
            {shown.map((p) => (
              <tr key={p.id} role="row">
                <th scope="row" role="rowheader"><span className="person"><Face person={p} size={40} /><span><strong>{p.name}</strong><small>{p.person_details?.email}</small></span></span></th>
                <td role="cell">
                  <span className={`level ${p.level}`}>
                    <select aria-label={t('levelFor', { name: p.name })} value={p.level} disabled={fixed(p)} onChange={(e) => choose(p, e.target.value)}>
                      {levels(p).map((l) => <option key={l} value={l}>{t(p.id === data.owner ? 'owner' : l)}</option>)}
                    </select>
                    <Icon name="down" size={16} weight={2.4} />
                  </span>
                </td>
                <td role="cell" className="leads">{area(p)}</td>
                <td role="cell"><span className={`badge ${p.status}`}>{t(p.status)}</span></td>
                <td role="cell" className="open"><button type="button" className="link" aria-label={t('editPerson', { name: p.name })} onClick={() => onOpen({ kind: 'person', id: p.id })}>{t('edit')}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!found.length && <p style={{ paddingTop: 14 }}>{t('nobodyFound')}</p>}
      <p className="muted small" style={{ paddingTop: 14 }}>{t('showing', { n: shown.length, total: data.people.length })}</p>
      {found.length > size && <button type="button" className="button slim" style={{ marginTop: 12 }} onClick={() => setSize(size + 50)}>{t('showMore')}</button>}
    </section>
  </>
}

function Changes() {
  const { t } = useApp()
  const [size, setSize] = useState(PAGE)
  const { data, error, reload } = useLoad(async () => {
    const [people, cells, gone, log] = await Promise.all([
      everyone('id, name, avatar, photo'),
      allCells(),
      ask(supabase.from('activity_log').select('person_id, details').eq('action', 'person_removed').order('id', { ascending: false })),
      ask(supabase.from('activity_log').select('*').order('id', { ascending: false }).limit(size + 1)),
    ])
    // The log can still name whoever was removed.
    return { people: [...people, ...gone.map((g) => ({ id: g.person_id, name: g.details.name }))], cells, log: log.slice(0, size), more: log.length > size }
  }, [size])
  // Keep showing the shorter list while a longer one loads.
  const [shown, setShown] = useState(null)
  if (data && data !== shown) setShown(data)
  const cellName = useCellName(shown?.cells)
  return <>
    <h1>{t('recentChanges')}</h1>
    {!shown && !error && <Loading />}
    {shown && (
      <section className="panel" aria-label={t('recentChanges')}>
        <ul className="log">{shown.log.map((entry) => <Change key={entry.id} entry={entry} people={shown.people} cellName={cellName} />)}</ul>
        {shown.log.length === 0 && <p className="muted">{t('noChanges')}</p>}
        {shown.more && !error && <button type="button" className="button slim" disabled={!data} onClick={() => setSize(size + PAGE)}>{t('showMore')}</button>}
      </section>
    )}
    {error && <LoadFailed again={reload} />}
  </>
}

function Cells() {
  const { t } = useApp()
  const { data, error, reload } = useLoad(allCells, [])
  const cellName = useCellName(data)
  return <>
    <div className="board-top">
      <h1>{t('cells')}</h1>
      <Link href="/cell/details?from=console" className="button main"><Icon name="plus" weight={2.3} />{t('newCell')}</Link>
    </div>
    {!data ? error ? <LoadFailed again={reload} /> : <Loading /> : (
      <section className="panel" aria-label={t('cells')}>
        <ul className="log">
          {data.map((c) => (
            <li key={c.id} className="between"><span>{cellName(c.id)}</span>
              <Link href={`/cell/details?cell=${c.id}&from=console`} className="link" aria-label={`${t('change')}: ${cellName(c.id)}`}>{t('change')}</Link></li>
          ))}
        </ul>
        {data.length === 0 && <p className="muted">{t('noChanges')}</p>}
      </section>
    )}
  </>
}

function Change({ entry, people, cellName }) {
  const { t, language } = useApp()
  const find = (id) => people.find((p) => p.id === id)
  const d = entry.details
  const actor = find(entry.actor_id)
  const byParent = ['parent_approved', 'parent_declined', 'event_parent_approved', 'event_parent_declined', 'photo_parent_yes', 'photo_parent_no'].includes(entry.action)
  // Whoever opened the link was not signed in, so name the developer who made it.
  const maker = entry.action === 'password_changed' && d.link_made_by
  const who = maker ? t('linkFrom', { name: find(maker)?.name ?? t('someone') }) : actor?.name ?? (byParent ? t('byParent') : entry.action === 'event_place_got' ? t('byItself') : entry.actor_id ? t('someone') : t('bySetup'))
  let key = entry.action
  if (key === 'feature_switched') key += d.on ? '_on' : '_off'
  if (['moved_cell', 'code_made', 'code_stopped', 'news_changed', 'news_removed', 'plan_made', 'plan_ended'].includes(key) && !entry.cell_id) key += '_none'
  const area = d.area === 'cell' ? cellName(entry.cell_id) : t(`area_${d.area}`)
  return (
    <li>
      <Face person={actor ?? find(entry.person_id)} size={34} />
      <span>{t(`log_${key}`, {
        person: find(entry.person_id)?.name ?? t('someone'), cell: cellName(entry.cell_id), area,
        to: language === 'en' ? t(d.to).toLowerCase() : t(d.to), feature: t(d.feature), quiz: d.book && quizName(d, language), date: d.day ? shortDay(d.day, language) : d.starts_at && shortDate(d.starts_at, language), part: d.part && t(`part_${d.part}`),
        event: d.event && ourName({ name: d.event, name_zh: d.event_zh }, language),
      })}<small>{logTime(entry.at, language)}{language === 'en' ? ', ' : '，'}{who}</small></span>
    </li>
  )
}

function Features({ flip, again }) {
  const { t } = useApp()
  const { data, error, reload } = useLoad(() => ask(supabase.from('feature_switches').select('*')), [])
  const isOn = (key) => Boolean(data.find((s) => s.key === key)?.is_on)
  useEffect(() => { again.current = reload; return () => { again.current = null } }, [again, reload])
  return <>
    <div><h1>{t('whatPeopleCanUse')}</h1><p className="muted" style={{ marginTop: 6 }}>{t('switchHint')}</p></div>
    {!data ? error ? <LoadFailed again={reload} /> : <Loading /> : (
      <section className="panel" aria-label={t('features')}>
        <div className="switches">
          {FEATURES.map((key) => (
            <button key={key} type="button" role="switch" aria-checked={isOn(key)} className="switch" aria-disabled={flip.busy} onClick={() => flip.run(key, !isOn(key))}>
              <span>{t(key)}</span><span>{t(isOn(key) ? 'on' : 'off')}<i /></span>
            </button>
          ))}
        </div>
        {!isOn('cell_groups') && <p className="muted small">{t('cellsOffHint')}</p>}
      </section>
    )}
  </>
}

function Level({ person, level, refresh, onClose, onDone }) {
  const { t } = useApp()
  const up = level === 'developer'
  const down = person.level === 'developer'
  const title = up ? 'askDeveloperTitle' : down ? 'stepDownTitle' : level === 'leader' ? 'makeLeaderTitle' : 'makeMemberTitle'
  const text = up ? 'askDeveloper' : down ? 'stepDown' : level === 'leader' ? 'makeLeader' : 'makeMember'
  const go = useAction(async () => {
    await run('set_level', { p_person: person.id, p_level: level })
    await refresh()
    onDone()
  }, whyNot(t))
  return (
    <Dialog title={t(title, { name: person.name })} onClose={onClose}>
      <p>{t(text, { level: t(level).toLowerCase() })}</p>
      <Problem>{go.problem}</Problem>
      <button type="button" className={`button ${up || level === 'leader' && !down ? 'yes' : 'coral'}`} disabled={go.busy} onClick={go.run}>{t('confirm')}</button>
    </Dialog>
  )
}

function Person({ person, made, owner, cells, cellName, refresh, onRemove, onClose }) {
  const { t, me, reloadMe } = useApp()
  const self = person.id === me.id
  // Only the owner changes a developer, and nobody changes the owner.
  const locked = self || person.id === owner || (person.level === 'developer' && !me.isOwner)
  const [picked, setPicked] = useState(null)
  const cell = picked ?? person.cell_id ?? ''
  const act = useAction(async (name, args) => {
    await run(name, { p_person: person.id, ...args })
    await Promise.all([refresh(), self && reloadMe()])
    if (name === 'move_to_cell') setPicked(null)
  })
  const has = (area, cell = null) => person.leader_areas.some((a) => a.area === area && a.cell_id === cell)
  const areas = [...cells.map((c) => ['cell', c.id, cellName(c.id)]), ...['pastor', 'worship', 'quizzes', 'camp', 'announcements', 'sermons'].map((a) => [a, null, t(a)])]
  return (
    <Dialog title={person.name} onClose={onClose}>
      <Field as="select" label={t('cell')} value={cell} disabled={locked && !self} onChange={(e) => setPicked(e.target.value)}>
        <option value="">{t('noCellOption')}</option>
        {cells.map((c) => <option key={c.id} value={c.id}>{cellName(c.id)}</option>)}
      </Field>
      {cell !== (person.cell_id ?? '') && <button type="button" className="button yes" disabled={act.busy} onClick={() => act.run('move_to_cell', { p_cell: cell || null })}>{t('saveCell')}</button>}
      {person.level !== 'developer' && (
        <fieldset className="divided" style={{ border: 0, borderTop: '1px solid var(--line)', margin: 0, paddingInline: 0 }}>
          <legend className="label" style={{ float: 'left' }}>{t('leadsAreas')}</legend>
          {person.level === 'leader' ? areas.map(([area, areaCell, label]) => (
            <label key={`${area}${areaCell}`} className="tick" style={{ fontSize: 15, minHeight: 44, alignItems: 'center' }}>
              <input type="checkbox" checked={has(area, areaCell)} aria-disabled={act.busy}
                onChange={() => act.run(has(area, areaCell) ? 'take_leader_area' : 'give_leader_area', { p_area: area, p_cell: areaCell })} />{label}
            </label>
          )) : <p className="muted small">{t('leadsOnlyLeaders')}</p>}
        </fieldset>
      )}
      {person.status === 'waiting_for_parent' && (
        <div className="divided"><span className="label">{t('waitingPeople')}</span><SendToParent plain person={person} approval={person.parent_approvals} made={made} reload={refresh} /></div>
      )}
      {!locked && person.status !== 'waiting_for_parent' && !person.parent_approvals && <MarkUnder18 person={person} refresh={refresh} />}
      {!locked && person.photo && <PhotoDown person={person} refresh={refresh} />}
      <Problem>{act.problem}</Problem>
      {!locked && <PasswordLink person={person} refresh={refresh} />}
      {!self && locked && <p className="divided muted small">{t('ownerOnly')}</p>}
      {!locked && (
        <div className="divided">
          {person.status !== 'paused' && <span className="muted small">{t(person.level === 'developer' ? 'pauseHintDeveloper' : 'pauseHint')}</span>}
          <button type="button" className={`button ${person.status === 'paused' ? 'yes' : 'coral'}`} disabled={act.busy} onClick={() => act.run('set_paused', { p_paused: person.status !== 'paused' })}>
            {t(person.status === 'paused' ? 'unpause' : 'pause')}</button>
        </div>
      )}
      {!locked && (
        <div className="divided">
          <span className="muted small">{t('kickHint')}</span>
          <button type="button" className="button coral" onClick={onRemove}>{t('kick')}</button>
        </div>
      )}
    </Dialog>
  )
}

function Remove({ person, refresh, onClose }) {
  const { t } = useApp()
  // It opens where the last button was, so the second tap of a double tap must not count.
  const [ready, setReady] = useState(false)
  useEffect(() => { const wait = setTimeout(() => setReady(true), 700); return () => clearTimeout(wait) }, [])
  const go = useAction(async () => {
    await run('remove_person', { p_person: person.id })
    // The database cannot delete files, so the app does. Until they are gone this stays open, so they can try again.
    const cleared = await Promise.all(['photos', 'receipts'].map((bucket) => clearFolder(bucket, person.id)))
    if (cleared.includes(false)) throw new Error('files left')
    await refresh()
    onClose()
  }, (error) => (error.message === 'files left' ? t('kickFiles') : ''))
  return (
    <Dialog title={t('kickTitle', { name: person.name })} onClose={onClose}>
      <p>{t('kickText')}</p>
      <p>{t('kickMoney')}</p>
      <p className="muted small">{t(person.level === 'developer' ? 'kickNoteDeveloper' : 'kickNote')}</p>
      <Problem>{go.problem}</Problem>
      <button type="button" className="button coral" disabled={go.busy || !ready} onClick={go.run}>{t('kickGo')}</button>
    </Dialog>
  )
}

// For a photo that should not be there.
function PhotoDown({ person, refresh }) {
  const { t } = useApp()
  const take = useAction(async () => {
    await run('remove_photo', { p_person: person.id })
    // Until the file is gone the button stays, so they can try again.
    if (!await clearPhotos(person.id)) throw new Error('offline')
    await refresh()
  })
  return (
    <div className="divided">
      <span className="photo-down"><Face person={person} size={64} /><span className="muted small">{t('photoDownHint')}</span></span>
      <button type="button" className="button coral" disabled={take.busy} onClick={take.run}>{t('photoDown')}</button>
      <Problem>{take.problem}</Problem>
    </div>
  )
}

// There are no emails to reset a password with, so a developer passes on a link that works once.
function PasswordLink({ person, refresh }) {
  const { t } = useApp()
  const [link, setLink] = useState('')
  const make = useAction(async () => {
    const token = await run('create_password_link', { p_person: person.id })
    // After the # so the key in the link is never sent to the web host or its logs.
    setLink(`${location.origin}/password#${token}`)
    await refresh()
  })
  return (
    <div className="divided">
      <span className="label">{t('forgotPassword')}</span>
      <span className="muted small">{t(link ? 'passwordLinkReady' : 'passwordLinkHint', { name: person.name })}</span>
      {link ? (
        <div className="two">
          <Copy text={link} />
          <a className="button slim green" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(t('passwordMessage', { name: person.name, link }))}`}><Icon name="chat" />{t('whatsapp')}</a>
        </div>
      ) : <button type="button" className="button" disabled={make.busy} onClick={make.run}>{t('makePasswordLink')}</button>}
      <Problem>{make.problem}</Problem>
    </div>
  )
}

function MarkUnder18({ person, refresh }) {
  const { t } = useApp()
  const [form, setForm] = useState({ year: '', phone: '' })
  const mark = useAction(async () => {
    const year = Number(form.year)
    const thisYear = Number(inputDate(Date.now()).slice(0, 4))
    if (!/^\d{4}$/.test(form.year) || year > thisYear || !mayBeUnder18(year)) return mark.setProblem(t('needUnder18Year', { year: thisYear - 18 }))
    await run('mark_under_18', { p_person: person.id, p_birth_year: year, p_parent_phone: form.phone })
    await refresh()
  }, (error) => (error.code === '22023' && /phone/.test(error.message) ? t('badPhone') : ''))
  return (
    <details className="divided">
      <summary className="label">{t('markUnder18')}</summary>
      <form className="rows" style={{ paddingTop: 10 }} onSubmit={(e) => { e.preventDefault(); mark.run() }}>
        <p className="muted small">{t('markUnder18Hint')}</p>
        <Field label={t('yearOfBirth')} inputMode="numeric" maxLength={4} value={form.year} onChange={(e) => setForm({ ...form, year: e.target.value })} />
        <Field label={t('parentPhone')} type="tel" placeholder="01X-XXX XXXX" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
        <Problem>{mark.problem}</Problem>
        <button className="button" disabled={mark.busy}>{t('markUnder18Go')}</button>
      </form>
    </details>
  )
}

function NewCode({ data, cellName, refresh, onClose }) {
  const { t, language } = useApp()
  const [cell, setCell] = useState(data.cells[0]?.id ?? '')
  const [code, setCode] = useState('')
  const make = useAction(async () => { setCode(await run('create_invite_code', { p_cell: cell || null })); await refresh() })
  const stop = useAction(async (c) => { await run('stop_invite_code', { p_code_id: c.id }); if (c.code === code) setCode(''); await refresh() })
  return (
    <Dialog title={t('newInviteCode')} onClose={onClose}>
      {code ? <><div className="shown-code">{code}</div><p className="muted small">{t('codeReady')}</p><Copy key={code} text={code} /></> : <>
        <Field as="select" label={t('codeCell')} value={cell} onChange={(e) => setCell(e.target.value)}>
          {data.cells.map((c) => <option key={c.id} value={c.id}>{cellName(c.id)}</option>)}
          <option value="">{t('noCellOption')}</option>
        </Field>
        <button type="button" className="button yes" disabled={make.busy} onClick={make.run}>{t('codeMake')}</button>
      </>}
      <Problem>{make.problem || stop.problem}</Problem>
      {data.codes.length > 0 && (
        <div className="divided">
          <span className="label">{t('openCodes')}</span>
          {data.codes.map((c) => (
            <div key={c.id} className="between">
              <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}><strong>{c.code}</strong><br /><span className="muted small">{cellName(c.cell_id)}. {t('codeUntil', { date: shortDate(c.expires_at, language), left: c.max_uses - c.uses })}</span></span>
              <button type="button" className="button slim" aria-label={t('stopCodeFor', { code: c.code })} disabled={stop.busy} onClick={() => stop.run(c)}>{t('stopCode')}</button>
            </div>
          ))}
        </div>
      )}
    </Dialog>
  )
}

import { useRef, useState } from 'react'
import { Link, Redirect } from 'wouter'
import { useFile, useNear } from '../lib/album.js'
import { useApp } from '../lib/app.jsx'
import { inLang, ourName } from '../lib/cells.js'
import { dayAfter, dayMonth, dayNear, inputDate } from '../lib/dates.js'
import { pieces, runsOn } from '../lib/links.js'
import { audiences, canPost, useNews } from '../lib/news.js'
import { asAddress, clearFolder, shrinkPhoto } from '../lib/photos.js'
import { ask, supabase } from '../lib/supabase.js'
import { useAction } from '../lib/useAction.js'
import { useLoad } from '../lib/useLoad.js'
import { Dialog, Field, Icon, Loading, LoadFailed, OffNote, Problem } from '../ui.jsx'
import { Both } from './Both.jsx'
import { FormPage, SheetForm, useDone, useUnsaved } from './FormPage.jsx'
import { changed } from './MeetingForm.jsx'

const forWhom = (cell, t, language) => (cell.name ? t('cellName', { name: ourName(cell, language) }) : t('everyone'))
// "Today, Lantern cell, from Rachel"
const about = (n, t, language) => [dayNear(n.posted_on, language), forWhom({ name: n.cell_name, name_zh: n.cell_name_zh }, t, language), n.by_name && t('newsFrom', { name: n.by_name })]
  .filter(Boolean).join(language === 'en' ? ', ' : '，')

const WithLinks = ({ text }) => pieces(text).map((p, i) => (p.href ? <a key={i} href={p.href} target="_blank" rel="noopener noreferrer">{p.text}</a> : <span key={i}>{p.text}</span>))

// On Home: the two newest, or nothing at all.
export function NewsCards() {
  const { t, language, me } = useApp()
  const { data } = useNews(me)
  if (!data) return null
  const now = data.filter((n) => !n.is_over)
  if (!now.length) return canPost(me) ? <Link href="/news/new" className="button"><Icon name="plus" weight={2.3} />{t('newsPost')}</Link> : null
  return (
    <section className="rows" aria-labelledby="news">
      <div className="heading"><h2 id="news" style={{ fontSize: 23 }}>{t('announcements')}</h2><Link href="/news" className="link see-all">{t('newsSeeAll')}</Link></div>
      {now.slice(0, 2).map((n) => (
        <Link key={n.id} href="/news" className="card news-card">{n.pinned && <span className="pinned">{t('newsPinned')}</span>}<strong>{inLang(n, 'title', language)}</strong><span className="few">{inLang(n, 'words', language)}</span><span className="muted small">{about(n, t, language)}</span></Link>
      ))}
    </section>
  )
}

export default function News() {
  const { t, me } = useApp()
  const { data, error, reload } = useNews(me)
  const now = data?.filter((n) => !n.is_over) ?? []
  const past = data?.filter((n) => n.is_over) ?? []
  return (
    <FormPage title={t('announcements')} back="/">
      <main className="sheet" style={{ paddingTop: 22 }}>
        <OffNote feature="announcements" />
        {!data ? error ? <LoadFailed again={reload} /> : <Loading /> : <>
          {error && <LoadFailed again={reload} />}
          {!now.length && <section className="card"><strong>{t('newsNone')}</strong><span className="muted">{t('newsNoneHint')}</span></section>}
          {now.map((n) => <Post key={n.id} news={n} reload={reload} />)}
          {canPost(me) && <Link href="/news/new" className="button"><Icon name="plus" weight={2.3} />{t('newsPost')}</Link>}
          {past.length > 0 && <section className="rows" style={{ marginTop: 8 }} aria-labelledby="earlier">
            <h2 id="earlier">{t('newsEarlier')}</h2><p className="muted small">{t('newsEarlierHint')}</p>
            {past.map((n) => <Post key={n.id} news={n} reload={reload} />)}
          </section>}
        </>}
      </main>
    </FormPage>
  )
}

// Downloaded as whoever is signed in, once it is near, and then it stays, so the page doesn't jump.
function Picture({ name, title }) {
  const { t } = useApp()
  const box = useRef(null)
  const near = useNear(box)
  const [wanted, setWanted] = useState(false)
  if (near && !wanted) setWanted(true)
  const { src, failed, retry } = useFile('news-pictures', name, wanted)
  return (
    <div ref={box} className="news-picture">
      {src ? <img src={src} alt={t('newsPictureOf', { title })} onError={failed} /> : src === null ? <button type="button" className="button white" onClick={retry}>{t('newsPictureAgain')}</button> : <Loading />}
    </div>
  )
}

function Post({ news: n, reload }) {
  const { t, language } = useApp()
  const [asking, setAsking] = useState(false)
  const title = inLang(n, 'title', language)
  const remove = useAction(async () => {
    // If it stops halfway, what stays up has no picture, and not one that cannot open.
    if (n.picture) await ask(supabase.from('announcements').update({ picture: null }).eq('id', n.id))
    // All its files first, also one left from before: once the announcement is gone, a leader could no longer clear away what another leader added.
    if (!await clearFolder('news-pictures', n.id)) throw new Error('The pictures are still there')
    // Gone already is what was wanted, whoever took it down.
    await ask(supabase.from('announcements').delete().eq('id', n.id))
    setAsking(false)
    await reload()
  })
  return (
    <article className="card news" aria-label={title}>
      {n.pinned && !n.is_over && <span className="pinned">{t('newsPinned')}</span>}
      <h2>{title}</h2>
      {n.picture && <Picture name={n.picture} title={title} />}
      <p className="written"><WithLinks text={inLang(n, 'words', language)} /></p>
      <span className="muted small">{about(n, t, language)}{n.minds && <><br />{t(n.is_over ? 'newsShowed' : 'newsShows', { date: dayMonth(n.shown_until, language) })}</>}</span>
      {n.minds && <div className="two">
        <Link href={`/news/${n.id}/edit`} className="button slim" aria-label={`${t('change')}: ${title}`}>{t('change')}</Link>
        <button type="button" className="button slim" aria-label={`${t('takeDown')}: ${title}`} onClick={() => setAsking(true)}>{t('takeDown')}</button>
      </div>}
      {asking && (
        <Dialog title={t('newsRemoveTitle')} onClose={() => setAsking(false)}>
          <p style={{ overflowWrap: 'anywhere' }}>{title}</p>
          <p className="muted small">{t('newsRemoveSure')}</p>
          <Problem>{remove.problem}</Problem>
          <button type="button" className="button coral" disabled={remove.busy} onClick={remove.run}>{t('takeDown')}</button>
        </Dialog>
      )}
    </article>
  )
}

const WRITTEN = ['title', 'title_zh', 'words', 'words_zh']
const LONGEST = 60

export function NewsForm({ id }) {
  const { t, me } = useApp()
  // Keeps what was loaded first, so coming back to the app never wipes what was typed.
  const [first, setFirst] = useState(null)
  const { data, error, reload } = useLoad(async () => {
    if (id) {
      const news = (await ask(supabase.rpc('news'))).find((n) => n.id === id && n.minds)
      return news ? { news, places: [{ id: news.cell_id ?? '', name: news.cell_name, name_zh: news.cell_name_zh }] } : null
    }
    const places = await audiences(me)
    return places.length ? { news: null, places } : null
  }, [id, me.id])
  if (data && !first) setFirst(data)
  if (data === null && !first) return <Redirect to="/news" replace />
  return (
    <FormPage title={t(id ? 'newsChange' : 'newsPost')} back="/news">
      {first ? <Form first={first.news} places={first.places} /> : <main className="sheet">{error ? <LoadFailed again={reload} /> : <Loading />}</main>}
    </FormPage>
  )
}

function Form({ first, places }) {
  const { t, language, me } = useApp()
  const done = useDone()
  // Made here, so posting again after a lost connection finds the one already stored.
  const [id] = useState(() => first?.id ?? crypto.randomUUID())
  const [today] = useState(() => inputDate(Date.now()))
  const [form, setForm] = useState(() => ({ ...Object.fromEntries(WRITTEN.map((key) => [key, first?.[key] ?? ''])), cell: places[0].id, picture: first?.picture ?? null, pinned: first?.pinned ?? false, until: first?.shown_until ?? dayAfter(today, 14) }))
  const [start] = useState(form)
  useUnsaved(JSON.stringify(form) !== JSON.stringify(start))
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value })
  // The one chosen here, made smaller. It goes up when the announcement is saved.
  const [chosen, setChosen] = useState(null)
  const [waiting, setWaiting] = useState(false)
  // What earlier tries sent and added. Their answers may have been lost, so they may be stored.
  const sent = useRef(first)
  const added = useRef([])
  const save = useAction(async () => {
    const row = { ...Object.fromEntries(WRITTEN.map((key) => [key, form[key].trim()])), shown_until: form.until || null, picture: form.picture, pinned: form.pinned }
    // Written only in Chinese still counts.
    for (const key of ['title', 'words']) row[key] ||= row[`${key}_zh`]
    if (!row.title || !row.words) return save.setProblem(t('newsNeedWords'))
    if (row.shown_until !== first?.shown_until && !(row.shown_until >= today && row.shown_until <= dayAfter(today, LONGEST))) return save.setProblem(t('newsBadDay'))
    if (chosen && form.picture === chosen.name) {
      added.current.push(chosen.name)
      const { error } = await supabase.storage.from('news-pictures').upload(chosen.name, chosen.file, { contentType: 'image/jpeg' })
      // Already there, from a try whose answer was lost.
      if (error && String(error.statusCode) !== '409') throw error
    }
    if (!first) {
      const { error } = await supabase.from('announcements').insert({ id, cell_id: form.cell || null, ...row })
      const alreadyStored = error?.code === '23505'
      if (error && !alreadyStored) throw error
      // It cannot move to other people, so one stored for the wrong ones is taken down first.
      if (alreadyStored) {
        await ask(supabase.from('announcements').delete().eq('id', id))
        await ask(supabase.from('announcements').insert({ id, cell_id: form.cell || null, ...row }))
      }
    } else {
      // Only what was changed here, so two leaders cannot undo each other's changes.
      const more = Object.fromEntries(Object.entries(row).filter(([key, value]) => value !== first[key] || value !== sent.current[key]))
      sent.current = { ...sent.current, ...more }
      if (Object.keys(more).length) await changed(supabase.from('announcements').update(more).eq('id', id).select('id'))
    }
    // The one it had when this was opened, or one from an earlier try, and never one another leader has added since.
    // If this fails, nobody can open it, and it goes when the announcement does.
    const old = [first?.picture, ...added.current].filter((name) => name && name !== form.picture)
    if (old.length) await supabase.storage.from('news-pictures').remove(old).catch(() => {})
    done('/news', { words: first ? 'saved' : 'newsPosted', anywhere: true })
  }, (error) => (error.hint === 'last_day' ? t('newsBadDay') : ''))
  const whom = places.find((p) => p.id === form.cell)
  const cut = runsOn(form.words) ?? runsOn(form.words_zh)
  return (
    <SheetForm style={{ paddingTop: 16 }} onSubmit={(e) => { e.preventDefault(); save.run() }}>
      <section className="card">
        {places.length > 1
          ? <Field as="select" label={t('newsWho')} value={form.cell} onChange={set('cell')}>{places.map((p) => <option key={p.id} value={p.id}>{forWhom(p, t, language)}</option>)}</Field>
          : <p><span className="muted">{t('newsWho')}</span><br /><strong>{forWhom(whom, t, language)}</strong></p>}
        {me.off('announcements') ? <OffNote feature="announcements" /> : <p className="muted small" aria-live="polite">{form.cell ? t('newsSeenCell') : t('newsSeenAll')}</p>}
      </section>
      <section className="card">
        <Both label={t('newsTitle')} name="title" form={form} set={set} maxLength={80} />
        <Both label={t('newsWords')} name="words" form={form} set={set} as="textarea" rows={5} maxLength={1000} />
        <div aria-live="polite"><p className="muted small">{t('newsWordsHint')}</p>{cut && <p className="note news-cut">{t('newsLinkCut', { link: cut })}</p>}</div>
      </section>
      <section className="card">
        <ChoosePicture name={form.picture} chosen={chosen} onChoose={(picture) => { setChosen(picture); setForm((now) => ({ ...now, picture: picture.name })) }} onRemove={() => setForm({ ...form, picture: null })} onBusy={setWaiting} id={id} />
      </section>
      <section className="card">
        <Field label={t('newsLast')} hint={t('newsLastHint')} type="date" value={form.until} min={today} max={dayAfter(today, LONGEST)} onChange={set('until')} />
        <label className="tick"><input type="checkbox" checked={form.pinned} onChange={(e) => setForm({ ...form, pinned: e.target.checked })} /><span><strong>{t('newsPin')}</strong><br /><span className="muted">{t('newsPinHint')}</span></span></label>
      </section>
      <p className="muted small">{t('newsTell')}</p>
      <Problem>{save.problem}</Problem>
      <button className="button main" disabled={save.busy || waiting}>{t(save.busy ? 'saving' : first ? 'save' : 'newsGo')}</button>
    </SheetForm>
  )
}

function ChoosePicture({ id, name, chosen, onChoose, onRemove, onBusy }) {
  const { t } = useApp()
  const input = useRef(null)
  const button = useRef(null)
  const choose = useAction(async (file) => {
    onBusy(true)
    try {
      const small = await shrinkPhoto(file)
      onChoose({ name: `${id}/${crypto.randomUUID()}.jpg`, file: small, src: await asAddress(small) })
    } catch { choose.setProblem(t('badPhoto')) } finally { onBusy(false) }
  })
  return <>
    <span className="label">{t('newsPicture')}</span>
    {name && (name === chosen?.name ? <div className="news-picture"><img src={chosen.src} alt={t('newsPictureNew')} /></div> : <Picture name={name} title={t('newsPicture')} />)}
    <div className={name ? 'two' : 'fields'}>
      <button ref={button} type="button" className="button slim" disabled={choose.busy} onClick={() => input.current.click()}>{t(name ? 'newsPictureChange' : 'newsPictureAdd')}</button>
      {name && <button type="button" className="button slim" onClick={() => { onRemove(); button.current.focus() }}>{t('takeOut')}</button>}
    </div>
    <input ref={input} type="file" hidden accept="image/*" aria-label={t('newsPictureAdd')} onChange={(e) => { const [file] = e.target.files; e.target.value = ''; if (file) choose.run(file) }} />
    <p className="muted small">{t('newsPictureHint')}</p>
    <Problem>{choose.problem}</Problem>
  </>
}

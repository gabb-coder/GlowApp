import { useState } from 'react'
import { useApp } from '../lib/app.jsx'
import { calendarFile, googleLink } from '../lib/calendar.js'
import { useAction } from '../lib/useAction.js'
import { Dialog, Icon, Problem } from '../ui.jsx'

// items: [{ uid, title, start, end, place }]. More than one for a service with a rehearsal.
export function AddToCalendar({ items }) {
  const { t, me } = useApp()
  const [open, setOpen] = useState(false)
  if (!me.on('add_to_calendar')) return null
  return <>
    <button type="button" className="button slim" onClick={() => setOpen(true)}><Icon name="calendar" />{t('add_to_calendar')}</button>
    {open && <Choose items={items} onClose={() => setOpen(false)} />}
  </>
}

function Choose({ items, onClose }) {
  const { t } = useApp()
  const other = useAction(async () => {
    const file = new File([calendarFile(items)], 'glow-gen.ics', { type: 'text/calendar' })
    // Opened from an iPhone's home screen, the app cannot download, but it can share.
    if (navigator.canShare?.({ files: [file] })) {
      try { return await navigator.share({ files: [file] }) } catch (error) { if (error.name === 'AbortError') return }
    }
    const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: file.name })
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 6e4)
  })
  return (
    <Dialog title={t('add_to_calendar')} onClose={onClose}>
      {items.map((item) => (
        <a key={item.uid} className="button" style={{ padding: '8px 20px', lineHeight: 1.25 }} href={googleLink(item)} target="_blank" rel="noopener noreferrer">
          {t('googleCalendar')}{items.length > 1 && `: ${item.title}`}</a>
      ))}
      <button type="button" className="button" disabled={other.busy} onClick={other.run}>{t('otherCalendar')}</button>
      <Problem>{other.problem}</Problem>
      <p className="muted small">{t(items.some((item) => item.place) ? 'calendarHint' : 'calendarHintNoPlace')}</p>
    </Dialog>
  )
}

import { useEffect, useState } from 'react'
import { useApp } from '../lib/app.jsx'
import { askToInstall, device, notNow, useInstall } from '../lib/install.js'
import { tell } from '../lib/tell.js'
import { Dialog, Icon } from '../ui.jsx'
import { Copy } from './Cell.jsx'

// Icon, then the words, for each thing to do.
const ways = {
  iphone: [['share', 'addShare'], ['add', 'addIphone'], ['tick', 'addAdd']],
  android: [['dots', 'addMenu'], ['add', 'addAndroid'], ['tick', 'addConfirm']],
  inside: [['dots', 'addInsideMenu'], ['globe', 'addInsideOpen'], ['phone', 'addInsideThen']],
  mac: [['share', 'addMac'], ['tick', 'addAdd']],
  computer: [['globe', 'addComputer'], ['add', 'addComputerBar']],
}

export function Steps() {
  const { t } = useApp()
  return <>
    {device === 'inside' && <p>{t('addInside')}</p>}
    <ol className="steps-to-add">{ways[device]?.map(([icon, words]) => <li key={words}><span className="bulb"><Icon name={icon} size={24} weight={icon === 'dots' ? 3.2 : 1.9} /></span><span>{t(words)}</span></li>)}</ol>
    {device === 'inside' && <>
      {/* Shown too, because some apps refuse to copy. */}
      <p>{t('addInsideCopy')}</p>
      <p className="pay-to">{location.host}</p>
      <Copy text={location.origin} />
    </>}
    {device === 'iphone' && <p className="note small">{t('addSignIn')}</p>}
  </>
}

// The browser's own question where there is one, and otherwise what to tap.
export function useInstallButton() {
  const { t } = useApp()
  const [open, setOpen] = useState(false)
  // Done by hand from the browser's menu: the steps are no longer needed.
  useEffect(() => {
    const close = () => setOpen(false)
    addEventListener('appinstalled', close)
    return () => removeEventListener('appinstalled', close)
  }, [])
  const start = async () => {
    const answer = await askToInstall()
    if (answer === 'accepted') tell(t('installDone'))
    else if (!answer) setOpen(true)
  }
  return { start, steps: open && <Dialog title={t('install')} onClose={() => setOpen(false)}><Steps /></Dialog> }
}

const first = { iphone: 'installFirst', inside: 'installInside' }
// joining: on the page where people join, where it must leave room for the form.
export function InstallOffer({ joining }) {
  const { t } = useApp()
  const { offer } = useInstall()
  const { start, steps } = useInstallButton()
  // The steps stay open if the browser finds its own question meanwhile.
  if (!offer) return steps || null
  const what = <><img src="/logo-192.png" alt="" width={48} height={48} /><span><strong id="install">{t('install')}</strong><span className="muted small">{t((joining && first[device]) || 'installWhat')}</span></span></>
  return (
    <section className={joining ? 'card install joining' : 'card install'} aria-labelledby="install">
      {joining ? <div className="what">{what}<button type="button" className="button slim main" onClick={start}>{t('installGo')}</button></div> : <>
        <div className="what">{what}</div>
        <div className="two">
          <button type="button" className="button slim main" onClick={start}>{t('installGo')}</button>
          <button type="button" className="button slim" onClick={notNow}>{t('notNow')}</button>
        </div>
      </>}
      {steps}
    </section>
  )
}

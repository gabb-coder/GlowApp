// Shows notifications while the app is closed. It keeps no pages, so the app is always the newest one.
self.addEventListener('push', (event) => {
  const { title = 'Glow Gen', body = '', url = '/', tag } = event.data?.json() ?? {}
  event.waitUntil(self.registration.showNotification(title, { body, tag, icon: '/logo-192.png', data: { url } }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = new URL(event.notification.data?.url ?? '/', self.location.origin)
  event.waitUntil((async () => {
    const [open] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    if (!open) return self.clients.openWindow(url.origin === self.location.origin ? url.href : '/')
    await open.focus()
    // Asked of the app rather than forced on it, so a half-filled form is not lost.
    open.postMessage({ open: url.pathname })
  })())
})

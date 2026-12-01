// Service worker mínimo do Clareia: notificações do Pomodoro no celular e o critério
// para o navegador oferecer "Instalar aplicativo". Não guarda nada em cache.
// O listener de fetch não chama respondWith: cada pedido segue normal.

self.addEventListener('fetch', () => undefined);

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      const existing = windows.find((w) => 'focus' in w);
      if (existing) return existing.focus();
      return self.clients.openWindow(self.registration.scope);
    }),
  );
});

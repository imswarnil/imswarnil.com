// Shows a notification and opens its page. It keeps no copies of the site and touches no request.
self.addEventListener('push', (event) => {
  let message = {};
  try {
    message = event.data?.json() ?? {};
  } catch {
    // Not ours: the plain words below are shown.
  }
  event.waitUntil(
    self.registration.showNotification(message.title || 'Something new is out', {
      body: message.body || '',
      icon: '/favicon.svg',
      data: { path: message.path || '/' },
    }),
  );
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const address = new URL(event.notification.data?.path || '/', self.location.origin);
  // Only ever a page of this site.
  const page = address.origin === self.location.origin ? address.href : '/';
  event.waitUntil(self.clients.openWindow(page));
});

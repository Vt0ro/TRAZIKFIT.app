/* TrazikFit Service Worker notification click & lock-screen deep-link handler */

self.addEventListener('notificationclick', function (event) {
  var notification = event.notification;
  var data = (notification && notification.data) || {};
  notification.close();

  var targetUrl = typeof data.url === 'string' && data.url ? data.url : '/';

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(function (clientList) {
        var sameOriginClient = null;
        for (var i = 0; i < clientList.length; i++) {
          var client = clientList[i];
          if (!client.url) continue;
          try {
            var cUrl = new URL(client.url);
            if (cUrl.origin === self.location.origin) {
              sameOriginClient = client;
              if (client.focused) break;
            }
          } catch (e) {
            // ignore malformed client URL
          }
        }

        if (sameOriginClient) {
          sameOriginClient.postMessage({
            type: 'TF_NOTIF_CLICK',
            payload: data,
          });
          if (typeof sameOriginClient.focus === 'function') {
            return sameOriginClient.focus();
          }
          return undefined;
        }

        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
  );
});

self.addEventListener('push', function (event) {
  if (!event.data) return;
  var payload = {};
  try {
    payload = event.data.json();
  } catch (e) {
    payload = { title: 'TrazikFit', body: event.data.text() };
  }
  var title = payload.title || 'TrazikFit';
  var options = {
    body: payload.body || 'Tienes una nueva actualización en TrazikFit.',
    icon: payload.icon || '/pwa-192x192.png',
    badge: payload.badge || '/brand/android/ic_launcher_monochrome.png',
    lang: 'es',
    tag: payload.tag || 'trazikfit-push',
    renotify: true,
    vibrate: [120, 60, 120],
    data: payload.data || { url: payload.url || '/' },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

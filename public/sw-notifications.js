/* TrazikFit Service Worker notification click, closed-app Web Push & lock-screen deep-link handler */

function sanitizeRelativeUrl(raw) {
  if (typeof raw !== 'string') return '/';
  var trimmed = raw.trim();
  if (!trimmed || trimmed.charAt(0) !== '/' || trimmed.indexOf('//') === 0) {
    return '/';
  }
  var qIdx = trimmed.indexOf('?');
  var pathPart = qIdx >= 0 ? trimmed.slice(0, qIdx) : trimmed;
  if (pathPart.indexOf(':') >= 0) return '/';
  return trimmed.slice(0, 260);
}

self.addEventListener('notificationclick', function (event) {
  var notification = event.notification;
  var data = (notification && notification.data) || {};
  notification.close();

  var targetUrl = sanitizeRelativeUrl(typeof data.url === 'string' ? data.url : '/');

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
            payload: Object.assign({}, data, { url: targetUrl }),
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
  var payload = {};
  if (event.data) {
    try {
      payload = event.data.json();
    } catch (e) {
      payload = { title: 'TrazikFit', body: event.data.text() };
    }
  }
  var title = typeof payload.title === 'string' && payload.title.trim() ? payload.title.trim().slice(0, 90) : 'TrazikFit';
  var body =
    typeof payload.body === 'string' && payload.body.trim()
      ? payload.body.trim().slice(0, 240)
      : 'Tienes un nuevo mensaje en TrazikFit.';
  var rawData = payload.data && typeof payload.data === 'object' ? payload.data : {};
  var targetUrl = sanitizeRelativeUrl(rawData.url || payload.url || '/');
  var tag = typeof payload.tag === 'string' && payload.tag.trim() ? payload.tag.trim().slice(0, 80) : 'trazikfit-push';

  var options = {
    body: body,
    icon: '/pwa-192x192.png',
    badge: '/brand/android/ic_launcher_monochrome.png',
    lang: 'es',
    tag: tag,
    renotify: true,
    vibrate: [150, 70, 150],
    data: Object.assign({}, rawData, { url: targetUrl }),
  };

  event.waitUntil(
    self.registration.showNotification(title, options).then(function () {
      // Also wake up any open client tabs to refresh UI badge immediately if needed
      return self.clients
        .matchAll({ type: 'window', includeUncontrolled: true })
        .then(function (clientList) {
          for (var i = 0; i < clientList.length; i++) {
            try {
              clientList[i].postMessage({
                type: 'TF_PUSH_RECEIVED',
                payload: Object.assign({}, rawData, { title: title, body: body, url: targetUrl }),
              });
            } catch (e) {
              // ignore
            }
          }
        });
    })
  );
});

self.addEventListener('pushsubscriptionchange', function (event) {
  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(function (clientList) {
        for (var i = 0; i < clientList.length; i++) {
          try {
            clientList[i].postMessage({ type: 'TF_PUSH_SUB_CHANGE' });
          } catch (e) {
            // ignore
          }
        }
      })
  );
});

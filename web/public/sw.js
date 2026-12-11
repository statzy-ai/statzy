/* global self, URL, URLSearchParams */
/*
 * The app's service worker: it only shows pushes (a mention, a reply, an alert) while the app is closed, and opens
 * where one leads when it is clicked. It handles no requests and keeps nothing: the app works the same without it.
 * Registered with a scope no page has (/push/), so it controls no page of the app.
 */
'use strict';

self.addEventListener('install', function () {
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil(self.clients.claim());
});

/** A path of the app: anything else opens the home page. */
function appPath(href) {
  return typeof href === 'string' && href.charAt(0) === '/' && href.charAt(1) !== '/' && href.charAt(1) !== '\\' ? href : '/';
}

self.addEventListener('push', function (event) {
  var message;
  try {
    message = (event.data && event.data.json()) || {};
  } catch (err) {
    message = {};
  }
  var title = typeof message.title === 'string' && message.title ? message.title : 'Statzy';
  event.waitUntil(
    self.registration.showNotification(title, {
      body: typeof message.body === 'string' ? message.body : '',
      tag: typeof message.tag === 'string' ? message.tag : undefined,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      data: { href: appPath(message.href), team: typeof message.team === 'string' ? message.team : '' },
    }),
  );
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var data = event.notification.data || {};
  var href = appPath(data.href);
  var team = typeof data.team === 'string' ? data.team : '';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (windows) {
      // A window of the app already open goes there; otherwise a new one opens.
      for (var i = 0; i < windows.length; i++) {
        var w = windows[i];
        if (new URL(w.url).origin === self.location.origin && 'focus' in w) {
          w.postMessage({ type: 'statzy-open', href: href, team: team });
          return w.focus();
        }
      }
      // The app opens it in its team (/push/open switches to it first).
      return self.clients.openWindow('/push/open?' + new URLSearchParams({ team: team, to: href }).toString());
    }),
  );
});

// CineSentinel Service Worker: Offline Shell + Web Push Notifications
const CACHE_NAME = "cinesentinel-v1";
const SHELL_ASSETS = ["/", "/index.html", "/manifest.webmanifest", "/icon.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET" || req.url.includes("supabase.co") || req.url.includes("api.kichole.com")) {
    return;
  }
  event.respondWith(
    fetch(req).catch(() => caches.match(req).then((cached) => cached || caches.match("/index.html")))
  );
});

self.addEventListener("push", (event) => {
  let data = {
    title: "CineSentinel Alert",
    body: "Movie availability update detected.",
    url: "/",
    severity: "info",
    tag: "cinesentinel-alert",
  };

  if (event.data) {
    try {
      data = { ...data, ...event.data.json() };
    } catch {
      data.body = event.data.text();
    }
  }

  const options = {
    body: data.body,
    icon: "/icon.svg",
    badge: "/icon.svg",
    tag: data.tag || "cinesentinel-alert",
    renotify: true,
    requireInteraction: data.severity === "critical",
    vibrate: data.severity === "critical" ? [200, 100, 200, 100, 300] : [150, 75, 150],
    data: {
      url: data.bookingUrl || data.url || data.movieUrl || "/",
    },
    actions: data.bookingUrl
      ? [{ action: "book", title: "Book Tickets" }]
      : [{ action: "open", title: "View Monitor" }],
  };

  event.waitUntil(self.registration.showNotification(data.title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || "/";

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      if (targetUrl.startsWith("http")) {
        return self.clients.openWindow(targetUrl);
      }
      for (const client of clients) {
        if ("focus" in client) {
          client.navigate(targetUrl);
          return client.focus();
        }
      }
      return self.clients.openWindow(targetUrl);
    })
  );
});

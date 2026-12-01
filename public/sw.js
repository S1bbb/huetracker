const CACHE_NAME = 'huetracker-shell-v5';
const APP_FILES = [
  './', './app.js', './route.js', './slippy-map.js', './splits.js', './styles.css', './luzhniki.svg', './manifest.webmanifest',
  './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png',
  './fonts/oswald-cyrillic.woff2', './fonts/oswald-latin.woff2', './fonts/roboto-cyrillic.woff2', './fonts/roboto-latin.woff2',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys
    .filter((name) => name.startsWith('huetracker-shell-') && name !== CACHE_NAME)
    .map((name) => caches.delete(name))).then(() => self.clients.claim())));
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  const fallback = request.mode === 'navigate' ? './' : request;
  event.respondWith(fetch(request).catch(() => caches.match(fallback).then((response) => response || Response.error())));
});

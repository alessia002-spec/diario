/* Service worker: fa funzionare il diario anche senza connessione
   (in montagna, in aereo…). Mostra subito la copia salvata e, se c'è rete,
   scarica in sottofondo la versione nuova per la prossima apertura.
   Quando cambi i file dell'app, aumenta VERSIONE. */
const VERSIONE = 'diario-20261204-0942';
const FILE_APP = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSIONE).then((cache) => cache.addAll(FILE_APP)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((chiavi) => Promise.all(chiavi.filter((k) => k !== VERSIONE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;

  event.respondWith(
    caches.open(VERSIONE).then(async (cache) => {
      const salvata = await cache.match(req, { ignoreSearch: true });
      // no-cache: chiede sempre al sito se il file è cambiato (risposta veloce se è uguale),
      // così gli aggiornamenti arrivano subito invece che dopo i 10 minuti di cache di GitHub
      const dallaRete = fetch(req, { cache: 'no-cache' })
        .then((risposta) => {
          if (risposta.ok) cache.put(req, risposta.clone());
          return risposta;
        })
        .catch(() => null);
      if (salvata) {
        event.waitUntil(dallaRete);
        return salvata;
      }
      const risposta = await dallaRete;
      return risposta || (req.mode === 'navigate' ? cache.match('./index.html') : Response.error());
    })
  );
});

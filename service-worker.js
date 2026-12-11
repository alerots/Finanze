// Incrementa questo numero ogni volta che aggiorni index.html o gli altri file,
// così il service worker capisce che deve scaricare la nuova versione.
const CACHE_VERSION = 'v28';
const CACHE_NAME = `finanze-app-cache-${CACHE_VERSION}`;

// Se la rete non risponde entro questo tempo, l'app si apre subito dalla copia salvata
const NAVIGATION_TIMEOUT_MS = 4000;

// File dell'app (locali) da mettere in cache per il funzionamento offline
const APP_SHELL = [
    './',
    './index.html',
    './manifest.json',
    './icon-192.png',
    './icon-512.png',
    './icon-maskable-192.png',
    './icon-maskable-512.png',
    './apple-touch-icon.png'
];

// Librerie esterne (CDN) usate dall'app: le mettiamo in cache così funzionano anche offline
const EXTERNAL_ASSETS = [
    'https://cdn.tailwindcss.com/3.4.16',
    'https://cdn.jsdelivr.net/npm/chart.js@4.4.7',
    'https://cdn.jsdelivr.net/npm/chartjs-plugin-datalabels@2.0.0',
    'https://unpkg.com/lucide@0.468.0'
];

// Salva una libreria esterna in cache. Prima prova con CORS (risposta verificabile);
// se il CDN non lo permette, ripiega su una richiesta "no-cors" (risposta opaca, ma valida per i tag <script>).
async function cacheExternalAsset(cache, url) {
    try {
        const res = await fetch(url, { mode: 'cors' });
        if (res.ok) { await cache.put(url, res); return; }
    } catch (err) { /* si prova senza CORS */ }
    try {
        const res = await fetch(url, { mode: 'no-cors' });
        await cache.put(url, res);
    } catch (err) { /* offline durante l'installazione: verrà salvata al primo utilizzo */ }
}

self.addEventListener('install', (event) => {
    self.skipWaiting();
    event.waitUntil(
        caches.open(CACHE_NAME).then(async (cache) => {
            // I file locali devono andare a buon fine
            await cache.addAll(APP_SHELL);
            // Le risorse esterne le proviamo una per una: se una fallisse
            // (es. offline durante l'installazione) non blocchiamo tutto il resto
            await Promise.allSettled(EXTERNAL_ASSETS.map((url) => cacheExternalAsset(cache, url)));
        })
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((keys) =>
            Promise.all(
                keys
                    .filter((key) => key !== CACHE_NAME)
                    .map((key) => caches.delete(key))
            )
        ).then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', (event) => {
    const req = event.request;

    // Solo richieste GET (i file locali dell'utente non passano mai dalla rete)
    if (req.method !== 'GET') return;

    // Per la pagina principale: prova prima la rete (per prendere aggiornamenti).
    // Se non c'è connessione, risponde in modo anomalo (errore 404/500...) o impiega più
    // di NAVIGATION_TIMEOUT_MS, usa la copia salvata. In cache entrano solo risposte valide.
    if (req.mode === 'navigate') {
        event.respondWith((async () => {
            const network = fetch(req).then((res) => {
                if (res.ok) {
                    const copy = res.clone();
                    caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
                }
                return res;
            });
            network.catch(() => {}); // evita errori non gestiti se perde la gara con il timeout

            const timeout = new Promise((resolve) => setTimeout(() => resolve(null), NAVIGATION_TIMEOUT_MS));
            let first = null;
            try { first = await Promise.race([network, timeout]); } catch (err) { /* offline */ }

            if (first && first.ok) return first;
            const cached = await caches.match('./index.html');
            if (cached) return cached;
            return first || network; // nessuna copia salvata: non resta che aspettare la rete
        })());
        return;
    }

    // Per tutto il resto (librerie, icone): usa la cache se disponibile,
    // altrimenti scarica dalla rete e salvala per la prossima volta
    event.respondWith(
        caches.match(req).then((cached) => {
            if (cached) return cached;
            return fetch(req).then((res) => {
                // Le librerie CDN caricate da <script> arrivano come risposte "opache" (ok = false):
                // per quelle note vanno salvate lo stesso, altrimenti offline mancherebbero
                const isKnownExternal = res.type === 'opaque' && EXTERNAL_ASSETS.includes(req.url);
                if (res.ok || isKnownExternal) {
                    const resClone = res.clone();
                    caches.open(CACHE_NAME).then((cache) => cache.put(req, resClone));
                }
                return res;
            });
        })
    );
});

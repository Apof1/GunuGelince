// Service worker: kabuğu çevrimdışına saklar, bildirimi gösterir. /api/ altına hiç dokunmaz.
import { UYGULAMA_ADI } from "../shared/metin.ts";

// TypeScript'in dom ve webworker tipleri aynı projede çakışıyor; kullanılan kadarı burada.
interface Olay extends Event {
  request: Request;
  data: { json(): any } | null;
  notification: Notification;
  waitUntil(is: Promise<unknown>): void;
  respondWith(yanit: Promise<Response>): void;
}
interface Pencere {
  focus(): Promise<unknown>;
  navigate(adres: string): Promise<unknown>;
}
const sw = globalThis as unknown as {
  addEventListener(tur: string, is: (o: Olay) => void): void;
  location: Location;
  registration: ServiceWorkerRegistration;
  clients: { claim(): Promise<void>; matchAll(x: { type: "window" }): Promise<Pencere[]>; openWindow(adres: string): Promise<unknown> };
  skipWaiting(): Promise<void>;
};
const ONBELLEK = "kabuk-1"; // KABUK listesi değişince artır, eskisi silinir
const KABUK = [
  "/",
  "/app.js",
  "/tasarim.css",
  "/ek.css",
  "/manifest.webmanifest",
  "/muhur.svg",
  "/mum-yumusak.svg",
  "/ikon.svg",
  "/ikonlar/ikon-180.png",
  "/ikonlar/ikon-192.png",
  ...["el-400", "okul-400", "okul-700", "okul-ext-400", "okul-ext-700"].map((f) => `/fonts/${f}.woff2`),
];

sw.addEventListener("install", (o) => {
  o.waitUntil(caches.open(ONBELLEK).then((c) => c.addAll(KABUK.map((y) => new Request(y, { cache: "reload" })))));
  void sw.skipWaiting();
});
sw.addEventListener("activate", (o) => {
  o.waitUntil(
    caches
      .keys()
      .then((k) => Promise.all(k.filter((x) => x !== ONBELLEK).map((x) => caches.delete(x))))
      .then(() => sw.clients.claim()),
  );
});

// Önce ağ: yeni sürüm hemen gelsin. Ağ yoksa ya da 4 saniyede yanıt gelmezse saklanan kabuk.
sw.addEventListener("fetch", (o) => {
  const { origin, pathname } = new URL(o.request.url);
  if (o.request.method !== "GET" || origin !== sw.location.origin || !KABUK.includes(pathname)) return;
  o.respondWith(
    (async () => {
      const onbellek = await caches.open(ONBELLEK);
      try {
        const yanit = await fetch(o.request, { signal: AbortSignal.timeout(4000) });
        if (yanit.ok) o.waitUntil(onbellek.put(pathname, yanit.clone()));
        return yanit;
      } catch (h) {
        const eski = await onbellek.match(pathname);
        if (eski) return eski;
        throw h;
      }
    })(),
  );
});

/** Bildirim yalnızca bu sitenin sayfasını açabilir. */
function guvenliAdres(x: unknown): string {
  try {
    const u = new URL(String(x ?? "/"), sw.location.origin);
    if (u.origin === sw.location.origin) return u.href;
  } catch {}
  return `${sw.location.origin}/`;
}

sw.addEventListener("push", (o) => {
  let n: { title?: string; body?: string; navigate?: string } = {};
  try {
    n = o.data?.json().notification ?? {};
  } catch {} // iOS sessiz push'u cezalandırır: yük bozuk olsa da bir şey göster
  o.waitUntil(
    sw.registration.showNotification(n.title ?? UYGULAMA_ADI, { body: n.body ?? "Bir mesajınız var.", lang: "tr", icon: "/ikonlar/ikon-192.png", data: guvenliAdres(n.navigate) }),
  );
});

sw.addEventListener("notificationclick", (o) => {
  o.notification.close();
  const adres = guvenliAdres(o.notification.data);
  o.waitUntil(
    (async () => {
      const [acik] = await sw.clients.matchAll({ type: "window" });
      if (!acik) return sw.clients.openWindow(adres);
      await acik.focus();
      return acik.navigate(adres).catch(() => sw.clients.openWindow(adres));
    })(),
  );
});

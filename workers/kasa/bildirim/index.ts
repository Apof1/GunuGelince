// Haber verme: açılış, hatırlatma, yıllık posta ve hesap postaları. Kurallar: docs/SOZLESME.md "Bildirim".
import { WorkerEntrypoint } from "cloudflare:workers";
import { type Rol, uuidMi, yerMi } from "../../../shared/bicim.ts";
import { haberYaz, hatirlatmaYaz, UYGULAMA_ADI } from "../../../shared/metin.ts";
import type { BildirimDurumu, BildirimRpc, HesapPostasi } from "../../../shared/rpc.ts";
import { istanbulGunu, istanbulSaati } from "../../../shared/tarih.ts";
import { type Bag, bagTutar } from "../damga.ts";
import { anahtarDegisti } from "../kasa.ts";
import { type KasaEnv, ortam } from "../ortam.ts";
import { hesapPostasi, mektupPostasi, yillikPosta } from "./eposta.ts";
import { type Abonelik, abonelikOku, pushAdresi, pushGonder, type VapidAnahtari, vapidAcik } from "./webpush.ts";

const ILK_SAAT = 9; // gece kimse uyandırılmaz: gecikenler ve yeniden denemeler de sabahı bekler
const EN_COK_CIHAZ = 10;
const DAKIKA = 60_000;
const KIRA = 10 * DAKIKA; // ilk deneme aralığı da bu; her denemede ikiye katlanır, en çok 21 saat
// shortcut: turda 20 gönderim (günde 1200), ücretsiz plandaki 50 dış istek ve 10 ms işlemci için; yetmezse ücretli planda artır
const TUR = 20;

// shortcut: her tur günü gelmiş bütün mektupların dizinini okur; ~40.000 açılmış mektupta D1'in ücretsiz okuma sınırına dayanır, o zaman ücretli plan
const GELDI = "FROM mektup AS m LEFT JOIN takip AS t ON t.yazan_id = m.yazan_id AND t.mektup_id = m.id WHERE m.acilis <= ?1 AND coalesce(t.sonraki, m.acilis) <= ?1";
/** Aşaması gelmiş mektupların kimlikleri ve okurlarının bağları. LIMIT: uzun duruştan sonra tek işleme sığsın, kalan sonraki tura. */
const BAK = `SELECT g.id, y.* FROM (SELECT m.yazan_id, m.id ${GELDI} ORDER BY m.acilis, m.yazan_id LIMIT 5000) AS g
  JOIN okur AS o ON o.yazan_id = g.yazan_id AND o.mektup_id = g.id LEFT JOIN yer_bagi AS y ON y.yer_id = o.kimlik`;
/** ?1 = bugün, ?2 = simdi, ?3 = BAK'ın gördüğü mektuplar, ?4 = damgası tutan bağlar. Arada mühürlenen mektubun bağı denetlenmedi, sonraki tura kalır. */
const GELEN = `gelen AS (SELECT m.yazan_id, m.id, m.yazan_ad, m.acilis, m.yazilis, coalesce(t.asama, 0) AS asama ${GELDI} AND m.id IN (SELECT value FROM json_each(?3))),
  bag AS NOT MATERIALIZED (SELECT yer_id, uye_id FROM yer_bagi WHERE yer_id || uye_id IN (SELECT value FROM json_each(?4)))`;
/** Okuyacaklardan birinin hesabı henüz yok: haber yazana ve eşine de gider ki hiç kimseye gitmeden kalmasın. */
const KATILMAYAN_VAR = `EXISTS (SELECT 1 FROM okur AS c WHERE c.yazan_id = g.yazan_id AND c.mektup_id = g.id AND c.yazan <> 'kendim'
  AND NOT EXISTS (SELECT 1 FROM bag WHERE yer_id = c.kimlik) AND NOT EXISTS (SELECT 1 FROM iletisim WHERE uye_id = c.kimlik))`;

/** Aşaması gelenleri bir kanala dizer. Aynı yazan, açılış ve yazılış günü tek satırdır; iki kimlikle okuyan hesap bir kez sayılır. */
const diz = (tablo: "iletisim" | "cihaz", hedef: string) => `WITH ${GELEN}, okuyan AS (
    SELECT g.*, o.yazan AS rol, o.kimlik, coalesce(y.uye_id, o.kimlik) AS uye_id
    FROM gelen AS g JOIN okur AS o ON o.yazan_id = g.yazan_id AND o.mektup_id = g.id LEFT JOIN bag AS y ON y.yer_id = o.kimlik
    WHERE o.bildir = 1 OR (o.yazan IN ('kendim', 'es') AND ${KATILMAYAN_VAR}))
  INSERT INTO gonderim (uye_id, hedef, tur, yazan_id, mektup_id, mektuplar, rol, yazan_ad, yazilis, sonraki_ms)
  SELECT k.uye_id, ${hedef}, iif(o.asama = 0, 'acilis', 'hatirlatma'), o.yazan_id, min(o.id), json_group_array(DISTINCT o.id),
    coalesce(max(iif(o.kimlik = o.uye_id, o.rol, NULL)), max(o.rol)), max(o.yazan_ad), o.yazilis, ?2
  FROM okuyan AS o JOIN ${tablo} AS k ON k.uye_id = o.uye_id
  GROUP BY k.uye_id, ${hedef}, o.yazan_id, o.acilis, o.yazilis, o.asama = 0
  ON CONFLICT DO NOTHING`;

/** Hepsi tek işlem: aynı anda çalışan ikinci tur sıraya konacak bir şey bulamaz. */
async function planla(env: KasaEnv, simdi: number): Promise<void> {
  const bugun = istanbulGunu(simdi);
  const db = env.MEKTUPLAR;
  const { results } = await db.prepare(BAK).bind(bugun).all<{ id: string } & (Bag | Record<keyof Bag, null>)>();
  const gorulen = JSON.stringify([...new Set(results.map((r) => r.id))]);
  const tutan = await Promise.all(results.map(async (r) => (r.yer_id !== null && (await bagTutar(env, r)) ? [r.yer_id + r.uye_id] : [])));
  const baglar = JSON.stringify(tutan.flat());
  const mektuplar = [
    diz("iletisim", "''"),
    diz("cihaz", "k.endpoint"),
    // Sistem durduysa kaçan aşamalar üst üste gitmez: sıradaki en erken bir hafta sonradır.
    `WITH ${GELEN}, sira AS (SELECT *, CASE asama WHEN 0 THEN date(acilis, '+7 days') WHEN 1 THEN date(acilis, '+30 days') ELSE '9999-12-31' END AS gun FROM gelen)
     INSERT INTO takip (yazan_id, mektup_id, asama, sonraki)
     SELECT yazan_id, id, asama + 1, iif(gun > ?1, gun, date(?1, '+7 days')) FROM sira WHERE true
     ON CONFLICT DO UPDATE SET asama = excluded.asama, sonraki = excluded.sonraki`,
  ].map((sql) => db.prepare(sql).bind(bugun, simdi, gorulen, baglar));
  await db.batch([
    ...(results.length ? mektuplar : []),
    db.prepare("INSERT INTO gonderim (uye_id, hedef, tur, sonraki_ms) SELECT uye_id, '', 'yillik', ?2 FROM iletisim WHERE yillik <= ?1 ON CONFLICT DO NOTHING").bind(bugun, simdi),
    db.prepare("UPDATE iletisim SET yillik = date(?1, '+1 year') WHERE yillik <= ?1").bind(bugun),
  ]);
}

interface Gonderim {
  sira: number;
  uye_id: string;
  hedef: string;
  tur: "acilis" | "hatirlatma" | "yillik" | "eposta-degisti";
  mektuplar: string;
  rol: Rol;
  yazan_ad: string;
  yazilis: string;
  eposta: string | null;
  p256dh: string | null;
  auth: string | null;
}

/** Sıradan alır; alınan satır kirası bitene kadar başka tura verilmez. Başarısız olanın kirası, yeniden deneme anıdır. */
async function al(env: KasaEnv, simdi: number): Promise<Gonderim[]> {
  const db = env.MEKTUPLAR;
  const [, alinan] = await db.batch<Gonderim>([
    // Hatırlatma yalnızca hâlâ açmamış hesaba: ilk denemede de, sonraki her denemede de burada elenir.
    db
      .prepare(
        `DELETE FROM gonderim WHERE sonraki_ms <= ? AND tur = 'hatirlatma' AND NOT EXISTS (
           SELECT 1 FROM json_each(mektuplar) AS j WHERE NOT EXISTS (
             SELECT 1 FROM acildi AS a WHERE a.yazan_id = gonderim.yazan_id AND a.mektup_id = j.value AND a.uye_id = gonderim.uye_id))`,
      )
      .bind(simdi),
    // Yeniler önce: sürekli hata verenler diğerlerinin yolunu kapatmasın.
    db
      .prepare(
        `UPDATE gonderim SET deneme = deneme + 1, sonraki_ms = ?1 + (${KIRA} << min(deneme, 7)) WHERE sira IN
           (SELECT sira FROM gonderim WHERE sonraki_ms <= ?1 ORDER BY tur = 'yillik', deneme, sonraki_ms LIMIT ${TUR})
         RETURNING *, (SELECT eposta FROM iletisim AS i WHERE i.uye_id = gonderim.uye_id) AS eposta,
           (SELECT p256dh FROM cihaz AS c WHERE c.endpoint = hedef AND c.uye_id = gonderim.uye_id) AS p256dh,
           (SELECT auth FROM cihaz AS c WHERE c.endpoint = hedef AND c.uye_id = gonderim.uye_id) AS auth`,
      )
      .bind(simdi),
  ]);
  return alinan!.results;
}

const vapid = (env: KasaEnv) => JSON.parse(env.VAPID_OZEL_ANAHTAR) as VapidAnahtari;

/** true: gitti ya da artık böyle bir cihaz yok. */
async function pushla(env: KasaEnv, a: Abonelik, metin: string, adres: string, simdi: number): Promise<boolean> {
  const yuk = { web_push: 8030, notification: { title: UYGULAMA_ADI, body: metin, navigate: adres, lang: "tr", silent: false } };
  const durum = await pushGonder(a, JSON.stringify(yuk), vapid(env), env.SITE_ADRESI, simdi);
  const olu = durum === 404 || durum === 410;
  if (olu) await env.MEKTUPLAR.prepare("DELETE FROM cihaz WHERE endpoint = ?").bind(a.endpoint).run();
  return olu || (durum >= 200 && durum < 300);
}

async function yolla(env: KasaEnv, g: Gonderim, simdi: number): Promise<boolean> {
  const site = env.SITE_ADRESI;
  if (g.tur === "eposta-degisti") return (await hesapPostasiYolla(env, g.hedef, g.tur, null)).tamam;
  const mektuplar = JSON.parse(g.mektuplar) as string[];
  const metin = g.tur === "acilis" ? haberYaz(g.rol, g.yazan_ad, g.yazilis, mektuplar.length) : hatirlatmaYaz(g.yazilis);
  const adres = mektuplar.length === 1 ? `${site}/#/mektup/${mektuplar[0]}` : `${site}/#/raf`;
  if (g.hedef) return !g.p256dh || !g.auth || pushla(env, { endpoint: g.hedef, p256dh: g.p256dh, auth: g.auth }, metin, adres, simdi);
  if (g.eposta) await ortam.epostaGonder(env, { kime: g.eposta, ...(g.tur === "yillik" ? yillikPosta(site) : mektupPostasi(site, metin, adres)) });
  return true;
}

const gonderildi = (env: KasaEnv, sira: number) => env.MEKTUPLAR.prepare("DELETE FROM gonderim WHERE sira = ?").bind(sira).run();

/** Cron turu: önce sıraya koy, sonra al, gönder, sil. */
export async function zamanlanmis(env: KasaEnv): Promise<void> {
  const simdi = await ortam.simdi(env);
  if (istanbulSaati(simdi) < ILK_SAAT) return;
  // Yanlış anahtarla bütün bağlar tutmaz görünür, çocuk haberini kaçırırdı. İşleteni kasa uyarır, plan düzelince telafi edilir.
  const planlandi = (await anahtarDegisti(env)) || await planla(env, simdi).then(() => true, () => false); // plan bozuksa bile sıradakiler gitsin
  let olmayan = 0;
  for (const g of await al(env, simdi)) {
    if ((await ortam.simdi(env)) > simdi + KIRA / 2) break; // kirası bitmek üzere olanı başka tur alabilir
    try {
      if (await yolla(env, g, simdi)) await gonderildi(env, g.sira);
      else olmayan++;
    } catch {
      olmayan++;
    }
  }
  if (olmayan) console.error(`bildirim: ${olmayan} gonderim olmadi, yeniden denenecek`);
  if (!planlandi) throw new Error("bildirim planlanamadi");
}

const hesapMi = (x: unknown) => uuidMi(x) && !yerMi(x);
const epostaMi = (x: unknown): x is string => typeof x === "string" && x.length <= 254 && /^[^\s@]+@[^\s@]+$/.test(x);

async function iletisimAyarla(env: KasaEnv, uyeId: string, eposta: string): Promise<void> {
  if (!hesapMi(uyeId) || !epostaMi(eposta)) throw new Error("iletisim gecersiz");
  const simdi = await ortam.simdi(env);
  const db = env.MEKTUPLAR;
  const [degisen] = await db.batch<{ sira: number; hedef: string }>([
    // Eski adrese haber, değişiklikle aynı işlemde sıraya girer: posta servisi bozuksa da kaybolmaz.
    db
      .prepare(
        `INSERT INTO gonderim (uye_id, hedef, tur, deneme, sonraki_ms) SELECT uye_id, eposta, 'eposta-degisti', 1, ?3 FROM iletisim WHERE uye_id = ?1 AND eposta <> ?2
         ON CONFLICT DO NOTHING RETURNING sira, hedef`,
      )
      .bind(uyeId, eposta, simdi + KIRA),
    db.prepare("INSERT INTO iletisim (uye_id, eposta, yillik) VALUES (?, ?, date(?, '+1 year')) ON CONFLICT DO UPDATE SET eposta = excluded.eposta").bind(uyeId, eposta, istanbulGunu(simdi)),
  ]);
  const eski = degisen!.results[0];
  if (!eski) return;
  try {
    await hesapPostasiYolla(env, eski.hedef, "eposta-degisti", null);
    await gonderildi(env, eski.sira);
  } catch {
    console.error("bildirim: adres degisikligi haberi gitmedi, yeniden denenecek");
  }
}

async function hesapPostasiYolla(env: KasaEnv, eposta: string, tur: HesapPostasi, kod: string | null) {
  const posta = epostaMi(eposta) && hesapPostasi(env.SITE_ADRESI, tur, kod);
  if (!posta) return { tamam: false };
  await ortam.epostaGonder(env, { kime: eposta, ...posta });
  return { tamam: true };
}

/** Hesabın bütün cihazlarına hemen gider; push servisinin kabul ettiği sayıyı döner. */
async function hesapUyarisi(env: KasaEnv, uyeId: string, cumle: string): Promise<number> {
  const simdi = await ortam.simdi(env);
  const { results } = await env.MEKTUPLAR.prepare("SELECT endpoint, p256dh, auth FROM cihaz WHERE uye_id = ?").bind(uyeId).all<Abonelik>();
  const giden = await Promise.allSettled(results.map((c) => pushla(env, c, cumle, `${env.SITE_ADRESI}/#/raf`, simdi)));
  const olmayan = giden.filter((s) => s.status === "rejected" || !s.value).length;
  if (olmayan) console.error(`bildirim: ${olmayan} hesap uyarisi gitmedi`);
  return results.length - olmayan;
}

async function durum(env: KasaEnv, uyeId: string): Promise<BildirimDurumu> {
  const n = await env.MEKTUPLAR.prepare("SELECT count(*) AS n FROM cihaz WHERE uye_id = ?").bind(uyeId).first<number>("n");
  return { cihazSayisi: n ?? 0, vapidAcik: vapidAcik(vapid(env)) };
}

async function pushEkle(env: KasaEnv, uyeId: string, abonelik: unknown) {
  const a = await abonelikOku(abonelik);
  if (!a || !hesapMi(uyeId)) return { tamam: false };
  const db = env.MEKTUPLAR;
  await db.batch([
    // REPLACE: aynı abonelik eski hesabından düşer ve en yeni sırayı alır.
    db.prepare("INSERT OR REPLACE INTO cihaz (uye_id, endpoint, p256dh, auth) VALUES (?, ?, ?, ?)").bind(uyeId, a.endpoint, a.p256dh, a.auth),
    // Yeni telefon reddedilmez, en eskisi düşer: ölü abonelikler yıllarca yer tutabilir.
    db.prepare(`DELETE FROM cihaz WHERE uye_id = ?1 AND sira NOT IN (SELECT sira FROM cihaz WHERE uye_id = ?1 ORDER BY sira DESC LIMIT ${EN_COK_CIHAZ})`).bind(uyeId),
  ]);
  return { tamam: true };
}

async function pushSil(env: KasaEnv, uyeId: string, endpoint: unknown) {
  await env.MEKTUPLAR.prepare("DELETE FROM cihaz WHERE uye_id = ? AND endpoint = ?").bind(uyeId, pushAdresi(endpoint) ?? "").run();
  return { tamam: true as const };
}

async function pushHepsiniSil(env: KasaEnv, uyeId: string): Promise<void> {
  const db = env.MEKTUPLAR;
  await db.batch([
    db.prepare("DELETE FROM cihaz WHERE uye_id = ?").bind(uyeId),
    db.prepare("DELETE FROM gonderim WHERE uye_id = ? AND hedef LIKE 'https://%'").bind(uyeId),
  ]);
}

/** Hata nesnesi ne günlüğe ne web'e çıkar: içinde adres ya da anahtar parçası olabilir. */
async function guvenli<T>(ad: string, is: Promise<T>): Promise<T> {
  try {
    return await is;
  } catch {
    throw new Error(`bildirim: ${ad} tamamlanamadi`);
  }
}

// Buradaki her metot RPC ile çağrılabilir: yardımcılar bilerek sınıfın dışında.
export class BildirimKapisi extends WorkerEntrypoint<KasaEnv> implements BildirimRpc {
  async iletisimAyarla(uyeId: string, eposta: string) {
    return guvenli("iletisimAyarla", iletisimAyarla(this.env, uyeId, eposta));
  }
  async hesapPostasi(eposta: string, tur: HesapPostasi, kod: string | null) {
    return hesapPostasiYolla(this.env, eposta, tur, kod).catch(() => {
      console.error("bildirim: hesap postasi gonderilemedi");
      return { tamam: false };
    });
  }
  async kurtarmaUyarisi(uyeId: string) {
    await guvenli("kurtarmaUyarisi", hesapUyarisi(this.env, uyeId, "Hesabın için kurtarma istendi. Sen değilsen girip iptal et."));
  }
  async yeniCihazUyarisi(uyeId: string) {
    await guvenli("yeniCihazUyarisi", hesapUyarisi(this.env, uyeId, "Yeni bir cihaz hesabına girmek istiyor. Sen değilsen onaylama."));
  }
  async denemeBildirimi(uyeId: string) {
    return { giden: await guvenli("denemeBildirimi", hesapUyarisi(this.env, uyeId, "Bildirimler çalışıyor. Mektubunun günü gelince de böyle haber vereceğiz.")) };
  }
  async durum(uyeId: string) {
    return guvenli("durum", durum(this.env, uyeId));
  }
  async pushEkle(uyeId: string, abonelik: unknown) {
    return guvenli("pushEkle", pushEkle(this.env, uyeId, abonelik));
  }
  async pushSil(uyeId: string, endpoint: unknown) {
    return guvenli("pushSil", pushSil(this.env, uyeId, endpoint));
  }
  async pushHepsiniSil(uyeId: string) {
    return guvenli("pushHepsiniSil", pushHepsiniSil(this.env, uyeId));
  }
}

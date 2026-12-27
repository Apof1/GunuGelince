// Mektupların yaşadığı yer. Akışların sırası ve nedenleri: docs/SOZLESME.md "Kasa".
import { WorkerEntrypoint } from "cloudflare:workers";
import { adOku, BEKLEME_MS, EN_UZAK_YIL, type Icerik, icerikOku, type Okur, type Rol, uuidMi, yerMi, type Zarf, zarfOku } from "../../shared/bicim.ts";
import { anahtarNo, zarfAc } from "../../shared/kripto.ts";
import type { AcSonucu, BekleyenIcerik, GonderSonucu, KasaRpc, Liste, MektupOzeti } from "../../shared/rpc.ts";
import { UYGULAMA_ADI } from "../../shared/metin.ts";
import { gunEkle, istanbulGunu, yilEkle } from "../../shared/tarih.ts";
import { type Bag, bagDamgala, bagTutar, damgala, damgaTutar, type Etiket, kasaAcik, ozelAnahtar } from "./damga.ts";
import { type KasaEnv, ortam } from "./ortam.ts";

const SAAT = 3_600_000;
const GUN = 24 * SAAT;
const EN_COK_MEKTUP = 1000; // hesap başına toplam
const GUNLUK_MEKTUP = 30; // hesap başına son 24 saatte
const TUR = 25; // cron başına mühürlenen ve onarılan
const TARAMA = 5; // cron başına damgası denetlenen mühürlü mektup: günde 480, ücretsiz plandaki 10 ms işlemciye sığar

const GECERSIZ = { tamam: false, hata: "gecersiz" } as const;
const TEKRAR = { tamam: false, hata: "tekrar-dene" } as const;

const ZARF = "v, id AS mektupId, yazan_id AS yazanId, yazan_ad AS yazanAd, acilis, yazilis, anahtar_no AS anahtarNo, kasa_acik AS kasaAcik, epk, iv, sifre";
/** mektup satırının okur listesi, bekleyen.okurlar ile aynı biçimde. */
const OKURLAR = `(SELECT json_group_array(json_object('kimlik', kimlik, 'yazan', yazan, 'bildir', bildir)) FROM okur
  WHERE okur.yazan_id = mektup.yazan_id AND okur.mektup_id = mektup.id) AS okurlar`;
/** ?1 yazan, ?2 mektup, ?3 simdi */
const DEGISEBILIR = "yazan_id = ?1 AND id = ?2 AND muhur_ms > ?3 AND muhurleniyor = 0";

type Satir = Record<string, unknown> & { okurlar: string; muhurMs: number; damga: string };

const okurlariCoz = (json: string): Okur[] =>
  (JSON.parse(json) as { kimlik: string; yazan: Rol; bildir: boolean | number }[])
    .map((o) => ({ kimlik: o.kimlik, yazan: o.yazan, bildir: Boolean(o.bildir) }))
    .sort((a, b) => (a.kimlik < b.kimlik ? -1 : 1));

/** Satırı zarfa çevirir. Damgası tutmayan satırı kasa yazmamıştır: null. */
async function dogrula(env: KasaEnv, etiket: Etiket, s: Satir | null): Promise<Zarf | null> {
  if (!s) return null;
  const zarf = zarfOku({ ...s, okurlar: okurlariCoz(s.okurlar) });
  return zarf && (await damgaTutar(env, etiket, zarf, s.muhurMs, s.damga)) ? zarf : null;
}

const coz = (env: KasaEnv, zarf: Zarf): Promise<Icerik> => zarfAc(zarf, ozelAnahtar(env));

/** Yazma yolu: zarf bu yazanın, bu kasanın ve gerçekten açılıyor mu? Ad ve uzunluk kuralları yalnızca burada, eski mektup okunurken aranmaz. */
async function denetle(env: KasaEnv, yazanId: string, gelen: unknown): Promise<Zarf | null> {
  const zarf = zarfOku(gelen);
  if (!zarf || adOku(zarf.yazanAd) !== zarf.yazanAd || zarf.yazanId !== yazanId || yerMi(yazanId) || zarf.kasaAcik !== kasaAcik(env)) return null;
  return coz(env, zarf).then((icerik) => icerikOku(icerik) && zarf, () => null);
}

/** Aynı zarf daha önce kaydedildiyse mühür anı. */
async function kayitliMuhur(env: KasaEnv, z: Zarf): Promise<number | null> {
  const s = await env.MEKTUPLAR.prepare(
    `SELECT 'bekleyen' AS etiket, muhur_ms AS ms, damga FROM bekleyen WHERE yazan_id = ?1 AND id = ?2 AND iv = ?3 AND sifre = ?4
     UNION ALL SELECT 'muhurlu', muhurlendi_ms, damga FROM mektup WHERE yazan_id = ?1 AND id = ?2 AND iv = ?3 AND sifre = ?4`,
  )
    .bind(z.yazanId, z.mektupId, z.iv, z.sifre)
    .first<{ etiket: Etiket; ms: number; damga: string }>();
  return s && (await damgaTutar(env, s.etiket, z, s.ms, s.damga)) ? s.ms : null;
}

/** Kasada başka bir anahtarla yazılmış mektup var mı? Varsa secret yanlışlıkla değişmiştir. */
export async function anahtarDegisti(env: KasaEnv): Promise<boolean> {
  const no = await (async () => anahtarNo(kasaAcik(env)))().catch(() => ""); // hiç okunamayan anahtar da değişmiş sayılır
  const baska = (tablo: string) => `EXISTS (SELECT 1 FROM ${tablo} WHERE anahtar_no < ?1 OR anahtar_no > ?1)`; // "<>" dizini kullanmaz
  return Boolean(await env.MEKTUPLAR.prepare(`SELECT ${baska("mektup")} OR ${baska("bekleyen")} AS v`).bind(no).first<number>("v"));
}

const acilisUygun = (acilis: string, simdi: number, muhurMs: number) => acilis > istanbulGunu(muhurMs) && acilis <= yilEkle(istanbulGunu(simdi), EN_UZAK_YIL);

async function gonder(env: KasaEnv, yazanId: string, gelen: unknown): Promise<GonderSonucu> {
  const z = await denetle(env, yazanId, gelen);
  if (!z) return GECERSIZ;
  const onceki = await kayitliMuhur(env, z);
  if (onceki !== null) return { tamam: true, muhurMs: onceki };

  const simdi = await ortam.simdi(env);
  const bugun = istanbulGunu(simdi);
  if (z.yazilis !== bugun && z.yazilis !== gunEkle(bugun, -1)) return GECERSIZ;
  if (!acilisUygun(z.acilis, simdi, simdi + BEKLEME_MS)) return GECERSIZ;
  if (await anahtarDegisti(env)) return TEKRAR;

  const muhurMs = simdi + BEKLEME_MS;
  const varMi = "EXISTS (SELECT 1 FROM bekleyen WHERE id = ?2) OR EXISTS (SELECT 1 FROM mektup WHERE id = ?2)";
  const eklenen = await env.MEKTUPLAR.prepare(
    `INSERT INTO bekleyen (yazan_id, id, v, yazan_ad, acilis, yazilis, okurlar, anahtar_no, kasa_acik, epk, iv, sifre, gonderim_ms, muhur_ms, damga)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15
     WHERE NOT (${varMi})
       AND (SELECT count(*) FROM bekleyen WHERE yazan_id = ?1) + (SELECT count(*) FROM mektup WHERE yazan_id = ?1) < ${EN_COK_MEKTUP}
       AND (SELECT count(*) FROM bekleyen WHERE yazan_id = ?1 AND gonderim_ms > ?13 - ${GUN})
         + (SELECT count(*) FROM mektup WHERE yazan_id = ?1 AND muhurlendi_ms > ?14 - ${GUN}) < ${GUNLUK_MEKTUP}
     RETURNING muhur_ms AS ms`,
  )
    .bind(yazanId, z.mektupId, z.v, z.yazanAd, z.acilis, z.yazilis, JSON.stringify(z.okurlar), z.anahtarNo, z.kasaAcik, z.epk, z.iv, z.sifre, simdi, muhurMs, await damgala(env, "bekleyen", z, muhurMs))
    .first<number>("ms");
  if (eklenen !== null) return { tamam: true, muhurMs };

  // Aynı istek aynı anda iki kez geldiyse diğeri kaydetmiştir.
  const es = await kayitliMuhur(env, z);
  if (es !== null) return { tamam: true, muhurMs: es };
  const kimlikDolu = await env.MEKTUPLAR.prepare(`SELECT ${varMi.replaceAll("?2", "?1")} AS v`).bind(z.mektupId).first<number>("v");
  return kimlikDolu ? GECERSIZ : { tamam: false, hata: "sinir" };
}

async function bekleyeniDegistir(env: KasaEnv, yazanId: string, gelen: unknown): Promise<GonderSonucu> {
  const z = await denetle(env, yazanId, gelen);
  if (!z) return GECERSIZ;
  const onceki = await kayitliMuhur(env, z);
  if (onceki !== null) return { tamam: true, muhurMs: onceki };

  const satir = await env.MEKTUPLAR.prepare(`SELECT ${ZARF}, okurlar, muhur_ms AS muhurMs, damga FROM bekleyen WHERE yazan_id = ? AND id = ?`)
    .bind(yazanId, z.mektupId)
    .first<Satir>();
  const ilk = await dogrula(env, "bekleyen", satir); // oynanmış bir mühür anına yeni damga basılmasın
  const simdi = await ortam.simdi(env);
  if (!satir || !ilk || z.yazilis !== ilk.yazilis || !acilisUygun(z.acilis, simdi, satir.muhurMs)) return GECERSIZ;

  const degisen = await env.MEKTUPLAR.prepare(
    `UPDATE bekleyen SET v = ?4, yazan_ad = ?5, acilis = ?6, okurlar = ?7, anahtar_no = ?8, kasa_acik = ?9, epk = ?10, iv = ?11, sifre = ?12, damga = ?13
     WHERE ${DEGISEBILIR} AND muhur_ms = ?14 AND damga = ?15 RETURNING id`, // okunan satır arada vazgeçilip yeniden gönderilmiş olabilir
  )
    .bind(yazanId, z.mektupId, simdi, z.v, z.yazanAd, z.acilis, JSON.stringify(z.okurlar), z.anahtarNo, z.kasaAcik, z.epk, z.iv, z.sifre, await damgala(env, "bekleyen", z, satir.muhurMs), satir.muhurMs, satir.damga)
    .first();
  return degisen ? { tamam: true, muhurMs: satir.muhurMs } : GECERSIZ;
}

async function bekleyeniGetir(env: KasaEnv, yazanId: string, mektupId: string): Promise<BekleyenIcerik> {
  const satir = await env.MEKTUPLAR.prepare(`SELECT ${ZARF}, okurlar, muhur_ms AS muhurMs, damga FROM bekleyen WHERE ${DEGISEBILIR}`)
    .bind(yazanId, mektupId, await ortam.simdi(env))
    .first<Satir>();
  const zarf = await dogrula(env, "bekleyen", satir);
  if (!satir || !zarf) return { tamam: false };
  return { tamam: true, icerik: await coz(env, zarf), acilis: zarf.acilis, yazilis: zarf.yazilis, okurlar: zarf.okurlar, muhurMs: satir.muhurMs };
}

async function bekleyendenVazgec(env: KasaEnv, yazanId: string, mektupId: string) {
  const silinen = await env.MEKTUPLAR.prepare(`DELETE FROM bekleyen WHERE ${DEGISEBILIR} RETURNING id`)
    .bind(yazanId, mektupId, await ortam.simdi(env))
    .first();
  return { tamam: silinen !== null };
}

/** Üyenin okuduğu kimlikler (JSON dizi): kendisi ve ona bağlanmış "ileride katılacak kişi" kayıtları. */
async function kimlikleri(env: KasaEnv, uyeId: string): Promise<string> {
  const { results } = await env.MEKTUPLAR.prepare("SELECT * FROM yer_bagi WHERE uye_id = ?").bind(uyeId).all<Bag>();
  const tutan = await Promise.all(results.map((b) => bagTutar(env, b)));
  // Kasa anahtarı yanlışken bağlar da tutmaz: eksik raf "mektuplar kayboldu" gibi görünmesin.
  if (tutan.includes(false) && (await anahtarDegisti(env))) throw new Error("kasa anahtarı değişmiş");
  return JSON.stringify([uyeId, ...results.filter((_, i) => tutan[i]).map((b) => b.yer_id)]);
}

async function acmayiDene(env: KasaEnv, uyeId: string, mektupId: string): Promise<AcSonucu> {
  const simdi = await ortam.simdi(env);
  const satir = await env.MEKTUPLAR.prepare(
    `SELECT ${ZARF}, ${OKURLAR}, muhurlendi_ms AS muhurMs, damga,
       (SELECT yazan FROM okur WHERE yazan_id = mektup.yazan_id AND mektup_id = ?2 AND kimlik IN (SELECT value FROM json_each(?4)) ORDER BY kimlik = ?1 DESC LIMIT 1) AS rol
     FROM mektup WHERE id = ?2 AND acilis <= ?3`,
  )
    .bind(uyeId, mektupId, istanbulGunu(simdi), await kimlikleri(env, uyeId))
    .first<Satir & { rol: Rol | null }>();
  if (!satir?.rol) return { tamam: false };
  const zarf = await dogrula(env, "muhurlu", satir);
  if (!zarf) return { tamam: false };
  const icerik = await coz(env, zarf);
  await env.MEKTUPLAR.prepare(
    `INSERT INTO acildi (yazan_id, mektup_id, uye_id, ms) SELECT ?1, ?2, ?3, ?4
     WHERE NOT EXISTS (SELECT 1 FROM acildi WHERE yazan_id = ?1 AND mektup_id = ?2 AND uye_id = ?3)`,
  )
    .bind(zarf.yazanId, mektupId, uyeId, simdi)
    .run()
    .catch(() => console.error("kasa: acildi isareti yazilamadi")); // mektup yine de okunsun
  return { tamam: true, icerik, acilis: zarf.acilis, yazilis: zarf.yazilis, yazan: satir.rol, yazanAd: zarf.yazanAd };
}

async function ac(env: KasaEnv, uyeId: string, mektupId: string): Promise<AcSonucu> {
  const ilk = await acmayiDene(env, uyeId, mektupId);
  if (ilk.tamam) return ilk;
  // Mektup bitmemiş bir işin arkasında kalmış olabilir: cron durmuş ya da onarımı henüz uygulanmamış.
  const durmus = await cronDurmus(env);
  if (durmus) await mudahale(env);
  const onarimda = await env.MEKTUPLAR.prepare("SELECT 1 AS v FROM onarim WHERE id = ? AND hazir = 1").bind(mektupId).first();
  if (onarimda) await onar(env);
  return durmus || onarimda ? acmayiDene(env, uyeId, mektupId) : ilk;
}

interface BekleyenSatiri extends Omit<MektupOzeti, "durum" | "yazan" | "okurlar"> {
  okurlar: string;
  muhurMs: number;
  muhurleniyor: number;
}
interface MektupSatiri extends Omit<MektupOzeti, "durum" | "okurlar"> {
  yazanId: string;
  acilmis: number;
  okurlar: string | null;
}

async function listele(env: KasaEnv, uyeId: string): Promise<Liste> {
  const simdi = await ortam.simdi(env);
  const bugun = istanbulGunu(simdi);
  const kimlikler = await kimlikleri(env, uyeId);
  // Tek batch tek anlık görüntüdür: o sırada mühürlenen mektup iki listeden birden kaçamaz.
  const [b, m] = (await env.MEKTUPLAR.batch([
    env.MEKTUPLAR.prepare(
      `SELECT id AS mektupId, acilis, yazilis, yazan_ad AS yazanAd, okurlar, muhur_ms AS muhurMs, muhurleniyor
       FROM bekleyen WHERE yazan_id = ? ORDER BY muhur_ms`,
    ).bind(uyeId),
    env.MEKTUPLAR.prepare(
      `SELECT mektup.yazan_id AS yazanId, mektup.id AS mektupId, acilis, yazilis, yazan_ad AS yazanAd, ben.yazan AS yazan, ${OKURLAR},
         EXISTS (SELECT 1 FROM acildi WHERE yazan_id = mektup.yazan_id AND mektup_id = mektup.id AND uye_id = ?1) AS acilmis
       FROM okur AS ben JOIN mektup ON mektup.yazan_id = ben.yazan_id AND mektup.id = ben.mektup_id
       WHERE ben.kimlik IN (SELECT value FROM json_each(?2)) ORDER BY acilis, mektup.id, ben.kimlik = ?1 DESC`,
    ).bind(uyeId, kimlikler),
  ])) as [D1Result<BekleyenSatiri>, D1Result<MektupSatiri>];

  const liste: Liste = { bugun, simdi, bekleyenler: [], mektuplar: [] };
  for (const { mektupId, acilis, yazilis, yazanAd, okurlar: json, muhurMs, muhurleniyor } of b.results) {
    const okurlar = okurlariCoz(json);
    if (muhurMs > simdi && !muhurleniyor) liste.bekleyenler.push({ mektupId, acilis, okurlar, muhurMs });
    else liste.mektuplar.push({ mektupId, durum: "kilitli", acilis, yazilis, yazan: "kendim", yazanAd, okurlar });
  }
  const gorulen = new Set<string>(); // iki kimlikle okunan mektup bir kez, önce kendi kimliğiyle
  for (const { yazanId, mektupId, acilis, yazilis, yazan, yazanAd, acilmis, okurlar } of m.results) {
    if (gorulen.has(mektupId)) continue;
    gorulen.add(mektupId);
    const durum = bugun < acilis ? "kilitli" : acilmis ? "acildi" : "acilabilir";
    liste.mektuplar.push({ mektupId, durum, acilis, yazilis, yazan, yazanAd, okurlar: yazanId === uyeId && okurlar ? okurlariCoz(okurlar) : null });
  }
  return liste;
}

const yerKimligi = (x: unknown): x is string => uuidMi(x) && yerMi(x);

async function yerBagla(env: KasaEnv, yerId: string, uyeId: string) {
  if (!yerKimligi(yerId) || !uuidMi(uyeId) || yerMi(uyeId)) return { tamam: false };
  const oku = () => env.MEKTUPLAR.prepare("SELECT * FROM yer_bagi WHERE yer_id = ?").bind(yerId).first<Bag>();
  const eski = await oku();
  if (eski && (await bagTutar(env, eski))) return { tamam: eski.uye_id === uyeId };
  // Damgasız satır yeri tutamaz (elle konmuş ya da yedekten dönmüş). Ama anahtar yanlışsa sağlam bağ da damgasız görünür: dokunma.
  if (eski && (await anahtarDegisti(env))) return { tamam: false };
  const yeni = { yer_id: yerId, uye_id: uyeId, bagli_ms: await ortam.simdi(env) };
  await env.MEKTUPLAR.batch([
    env.MEKTUPLAR.prepare("DELETE FROM yer_bagi WHERE yer_id = ? AND damga = ?").bind(yerId, eski?.damga ?? ""),
    env.MEKTUPLAR.prepare("INSERT INTO yer_bagi (yer_id, uye_id, bagli_ms, damga) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING").bind(yerId, uyeId, yeni.bagli_ms, await bagDamgala(env, yeni)),
  ]);
  return { tamam: (await oku())?.uye_id === uyeId }; // aynı anda başkası bağladıysa ilk gelen kalır
}

async function yerBagGeriAl(env: KasaEnv, yerId: string) {
  if (!yerKimligi(yerId)) return { tamam: false };
  const silinen = await env.MEKTUPLAR.prepare("DELETE FROM yer_bagi WHERE yer_id = ? AND bagli_ms > ? RETURNING yer_id")
    .bind(yerId, (await ortam.simdi(env)) - GUN)
    .first();
  return { tamam: silinen !== null };
}

const yedekYolu = (k: Kimlik) => `mektuplar/${k.yazanId}/${k.mektupId}.json`;

type Kimlik = Pick<Zarf, "yazanId" | "mektupId">;
interface Yedek {
  zarf: Zarf;
  muhurMs: number;
  damga: string;
}

/** Yedek dosyasının içeriği. Beklenen mektubun değilse ya da kasanın mühür damgasını taşımıyorsa hata. */
async function yedektenOku(env: KasaEnv, k: Kimlik, metin: string): Promise<Yedek> {
  const ham = JSON.parse(metin) as { muhurMs: number; damga: string };
  const zarf = zarfOku(ham);
  if (!zarf || zarf.mektupId !== k.mektupId || zarf.yazanId !== k.yazanId || !(await damgaTutar(env, "muhurlu", zarf, ham.muhurMs, ham.damga)))
    throw new Error("yedek doğrulanamadı");
  return { zarf, muhurMs: ham.muhurMs, damga: ham.damga };
}

/** Mektubu kalıcı tabloya koyan ifadeler. surer (?1 yazan, ?2 mektup) artık satır bulmuyorsa işi başka tur bitirmiştir, hiçbir şey yazılmaz. */
const kaliciYaz = (env: KasaEnv, { zarf: z, muhurMs, damga }: Yedek, surer: string) => [
  env.MEKTUPLAR.prepare(
    `INSERT INTO mektup (yazan_id, id, v, yazan_ad, acilis, yazilis, anahtar_no, muhurlendi_ms, damga, kasa_acik, epk, iv, sifre)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13 ${surer}`,
  ).bind(z.yazanId, z.mektupId, z.v, z.yazanAd, z.acilis, z.yazilis, z.anahtarNo, muhurMs, damga, z.kasaAcik, z.epk, z.iv, z.sifre),
  env.MEKTUPLAR.prepare(
    `INSERT INTO okur (yazan_id, mektup_id, kimlik, yazan, bildir)
     SELECT ?1, ?2, value ->> 'kimlik', value ->> 'yazan', value ->> 'bildir' FROM json_each(?3) WHERE EXISTS (SELECT 1 ${surer})`,
  ).bind(z.yazanId, z.mektupId, JSON.stringify(z.okurlar)),
];

/** Yedeği yazar, geri okuyup doğrular, sonra yedektekini kalıcı tabloya koyar. */
async function muhurle(env: KasaEnv, zarf: Zarf, muhurMs: number): Promise<void> {
  const damga = await damgala(env, "muhurlu", zarf, muhurMs);
  const govde = JSON.stringify({ ...zarf, muhurMs, damga });
  // put'un sonucuna bakılmaz: ad doluysa null, nesne kilitliyse hata dönebilir. Gerçeği geri okuma söyler.
  await env.YEDEK.put(yedekYolu(zarf), govde, { onlyIf: new Headers({ "If-None-Match": "*" }) }).catch(() => null);
  const yedek = await (await env.YEDEK.get(yedekYolu(zarf)))?.text();
  if (!yedek) throw new Error("yedek yazılamadı");
  // Yedekte başka içerik varsa ve damgası tutuyorsa esas odur: yedek silinmez ama veritabanı eski bir ana döndürülebilir.
  const esas = yedek === govde ? { zarf, muhurMs, damga } : await yedektenOku(env, zarf, yedek);
  const surer = "FROM bekleyen WHERE yazan_id = ?1 AND id = ?2 AND muhurleniyor = 1";
  await env.MEKTUPLAR.batch([...kaliciYaz(env, esas, surer), env.MEKTUPLAR.prepare(`DELETE ${surer}`).bind(zarf.yazanId, zarf.mektupId)]);
}

/** Süresi dolan bekleyenleri mühürler. */
async function muhurTuru(env: KasaEnv): Promise<void> {
  const simdi = await ortam.simdi(env);
  // Yeniler önce, takılanlar rastgele sırayla: sürekli hata veren birkaç mektup diğerlerinin yolunu kapatmasın.
  const { results } = await env.MEKTUPLAR.prepare(
    `UPDATE bekleyen SET muhurleniyor = 1 WHERE (yazan_id, id) IN
       (SELECT yazan_id, id FROM bekleyen WHERE muhur_ms <= ? ORDER BY muhurleniyor, random() LIMIT ${TUR})
     RETURNING ${ZARF}, okurlar, muhur_ms AS muhurMs, damga`,
  )
    .bind(simdi)
    .all<Satir>();
  let damgasiz = 0;
  for (const satir of results) {
    const zarf = await dogrula(env, "bekleyen", satir).catch(() => null);
    if (!zarf) {
      damgasiz++;
      continue;
    }
    try {
      await muhurle(env, zarf, satir.muhurMs);
    } catch {} // satır bekleyen'de durur, sonraki tur yeniden dener; uzarsa aşağıdaki uyarı gider
  }

  const bugun = istanbulGunu(simdi);
  if (await anahtarDegisti(env))
    await uyar(env, bugun, "anahtar", "Kasada şimdiki anahtardan farklı bir anahtarla yazılmış mektup var: KASA_OZEL_ANAHTAR değişmiş ya da veritabanıyla oynanmış olabilir. Yeni mektup kabul edilmiyor. Kâğıttaki asıl anahtarı geri koy.");
  if (damgasiz)
    await uyar(env, bugun, "damga", `${damgasiz} bekleyen satırda kasanın damgası tutmuyor: veritabanına dışarıdan yazılmış ya da kasa anahtarı değişmiş olabilir. Bu satırlar mühürlenmedi, diğerleri etkilenmedi.`);
  const geciken = await env.MEKTUPLAR.prepare("SELECT count(*) AS n FROM bekleyen WHERE muhur_ms < ?").bind(simdi - SAAT).first<number>("n");
  if (geciken)
    await uyar(env, bugun, "gecikme", `${geciken} mektup 1 saatten uzun süredir mühürlenemedi. Mektuplar kaybolmadı, her 15 dakikada bir yeniden deneniyor. Cloudflare panelinden R2 ve D1 durumuna bak.`);
}

/** Geciken mektup var ve cron 1 saattir tur bitirmemiş mi? İleri tarihli kayıt (saat düzeltilmiş) çalıştığını göstermez. */
async function cronDurmus(env: KasaEnv): Promise<boolean> {
  const simdi = await ortam.simdi(env);
  const durmus = await env.MEKTUPLAR.prepare(
    `SELECT 1 AS v WHERE EXISTS (SELECT 1 FROM bekleyen WHERE muhur_ms < ?1)
       AND NOT EXISTS (SELECT 1 FROM kasa_durumu WHERE ad = 'cron' AND CAST(deger AS INTEGER) BETWEEN ?1 AND ?2)`,
  )
    .bind(simdi - SAAT, simdi)
    .first();
  return durmus !== null;
}

/** Cron'un işini istek üzerine yapar: tek bekçi cron'un kendisi olmasın. */
async function mudahale(env: KasaEnv): Promise<void> {
  await uyar(env, istanbulGunu(await ortam.simdi(env)), "cron", "Zamanlanmış iş (cron) 1 saatten uzun süredir çalışmıyor. Bekleyen mühürler uygulama kullanıldıkça basılıyor ama açılış haberleri gitmiyor. Cloudflare panelinden kasanın cron ayarına ve son yayına bak.");
  await muhurTuru(env);
}

/** onarim kayıtlarını uygular: damgası tutan yedek eksik ya da bozuk satırın yerine geçer, sağlam satıra dokunulmaz. acildi kayıtları kalır. */
async function onar(env: KasaEnv): Promise<void> {
  const { results } = await env.MEKTUPLAR.prepare(`SELECT yazan_id AS yazanId, id AS mektupId, json FROM onarim WHERE hazir = 1 LIMIT ${TUR}`).all<Kimlik & { json: string }>();
  let olmayan = 0;
  for (const k of results) {
    const [y, m] = [k.yazanId, k.mektupId];
    const bitir = env.MEKTUPLAR.prepare("DELETE FROM onarim WHERE yazan_id = ? AND id = ? AND json = ?").bind(y, m, k.json); // arada yenisi konduysa o kalsın
    try {
      const yedek = await yedektenOku(env, k, k.json).catch(() => null);
      if (!yedek) {
        olmayan++;
        await bitir.run();
        continue;
      }
      const satir = await env.MEKTUPLAR.prepare(`SELECT ${ZARF}, ${OKURLAR}, muhurlendi_ms AS muhurMs, damga FROM mektup WHERE id = ?`).bind(m).first<Satir>();
      const saglam = await dogrula(env, "muhurlu", satir).catch(() => null);
      const surer = "FROM onarim WHERE yazan_id = ?1 AND id = ?2";
      const degistir = [
        env.MEKTUPLAR.prepare(`DELETE FROM okur WHERE mektup_id = ?2 AND yazan_id IN (?1, ?3) AND EXISTS (SELECT 1 ${surer})`).bind(y, m, satir?.yazanId ?? y),
        env.MEKTUPLAR.prepare(`DELETE FROM mektup WHERE id = ?2 AND EXISTS (SELECT 1 ${surer})`).bind(y, m),
        ...kaliciYaz(env, yedek, surer),
      ];
      await env.MEKTUPLAR.batch([...(saglam ? [] : degistir), env.MEKTUPLAR.prepare("DELETE FROM bekleyen WHERE yazan_id = ? AND id = ?").bind(y, m), bitir]);
    } catch {
      olmayan++; // kayıt durur, sonraki tur yeniden dener
    }
  }
  if (olmayan)
    await uyar(env, istanbulGunu(await ortam.simdi(env)), "onarim", `${olmayan} yedek dosyası geri yüklenemedi: kopya bozuk ya da kasa anahtarı onu mühürleyen anahtar değil. R2'deki asıl kopyayla yeniden dene.`);
}

/** Her turda sıradaki birkaç mühürlü mektubun damgasına bakar; tutmayanı R2'deki yedekten onarıma alır. */
async function tara(env: KasaEnv): Promise<void> {
  const son = await env.MEKTUPLAR.prepare("SELECT deger FROM kasa_durumu WHERE ad = 'tarama'").first<string>("deger");
  const { results } = await env.MEKTUPLAR.prepare(`SELECT ${ZARF}, ${OKURLAR}, muhurlendi_ms AS muhurMs, damga FROM mektup WHERE id > ? ORDER BY id LIMIT ${TARAMA}`)
    .bind(son ?? "")
    .all<Satir & Kimlik>();
  let onarilan = 0;
  let yedeksiz = 0;
  for (const s of results) {
    if (await dogrula(env, "muhurlu", s).catch(() => null)) continue;
    try {
      const metin = (await (await env.YEDEK.get(yedekYolu(s)))?.text()) ?? "";
      await yedektenOku(env, s, metin);
      await env.MEKTUPLAR.prepare("INSERT INTO onarim (yazan_id, id, json) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET json = excluded.json, hazir = 1").bind(s.yazanId, s.mektupId, metin).run();
      onarilan++;
    } catch {
      yedeksiz++;
    }
  }
  await env.MEKTUPLAR.prepare("INSERT INTO kasa_durumu (ad, deger) VALUES ('tarama', ?) ON CONFLICT DO UPDATE SET deger = excluded.deger")
    .bind(results.length < TARAMA ? "" : results.at(-1)!.mektupId)
    .run();
  if (onarilan + yedeksiz)
    await uyar(env, istanbulGunu(await ortam.simdi(env)), "tarama", `Mühürlü mektuplardan ${onarilan + yedeksiz} tanesinin veritabanındaki satırı bozulmuş ya da değiştirilmiş. ${onarilan} tanesi yedekten onarılıyor, ${yedeksiz} tanesinin sağlam yedeği okunamadı. Kasa anahtarı değiştiyse önce onu düzelt.`);
}

/** Bir kereye mahsus: uyarıların gerçekten okunan bir kutuya gittiği ilk gün anlaşılsın. Gidene kadar günde bir dener. */
async function kurulumPostasi(env: KasaEnv): Promise<void> {
  const sira = await env.MEKTUPLAR.prepare(
    `INSERT INTO kasa_durumu (ad, deger) VALUES ('kurulum', ?) ON CONFLICT DO UPDATE SET deger = excluded.deger
     WHERE deger NOT IN ('gitti', excluded.deger) RETURNING deger`,
  )
    .bind(istanbulGunu(await ortam.simdi(env)))
    .first();
  if (!sira) return;
  const metin = `${UYGULAMA_ADI} uyarıları bu adrese gelecek: yedek yazılamazsa, kasa anahtarı yanlışsa ya da zamanlanmış işler durursa. Her şey yolundayken başka posta gelmez.`;
  try {
    await ortam.epostaGonder(env, { kime: env.ISLETEN_EPOSTA, konu: `${UYGULAMA_ADI}: uyarı adresin çalışıyor`, metin, html: `<p>${metin}</p>` });
    await env.MEKTUPLAR.prepare("UPDATE kasa_durumu SET deger = 'gitti' WHERE ad = 'kurulum'").run();
  } catch {
    console.error("kasa: kurulum e-postasi gonderilemedi");
  }
}

/** Cron, 15 dakikada bir. Mühür önce gelir: diğerleri aksarsa mektuplar yine kapanmış ve yedeklenmiş olsun. */
export async function muhurleriBas(env: KasaEnv): Promise<void> {
  await muhurTuru(env);
  await env.MEKTUPLAR.prepare("INSERT INTO kasa_durumu (ad, deger) VALUES ('cron', ?) ON CONFLICT DO UPDATE SET deger = excluded.deger")
    .bind(String(await ortam.simdi(env)))
    .run();
  await tara(env);
  await onar(env);
  await kurulumPostasi(env);
}

/** Günlüğe her turda, işletenin e-postasına aynı türden günde en çok bir kez. metin yalnızca sayı taşır. */
async function uyar(env: KasaEnv, gun: string, tur: "anahtar" | "cron" | "damga" | "gecikme" | "onarim" | "tarama", metin: string): Promise<void> {
  console.error(`kasa: ${metin}`);
  const ilk = await env.MEKTUPLAR.prepare("INSERT INTO muhur_uyarisi (tur, gun) VALUES (?, ?) ON CONFLICT DO NOTHING RETURNING gun").bind(tur, gun).first();
  if (!ilk) return;
  try {
    await ortam.epostaGonder(env, { kime: env.ISLETEN_EPOSTA, konu: "Mektup kasasında sorun var", metin, html: `<p>${metin}</p>` });
  } catch {
    console.error("kasa: uyari e-postasi gonderilemedi");
    await env.MEKTUPLAR.prepare("DELETE FROM muhur_uyarisi WHERE tur = ? AND gun = ?").bind(tur, gun).run(); // sonraki tur yeniden denesin
  }
}

/** Dışarıya istisna çıkmaz; hata nesnesi günlüğe de yazılmaz, içinde ne olduğu bilinemez. */
async function guvenli<T>(ad: string, is: Promise<T>, olmazsa: T): Promise<T> {
  try {
    return await is;
  } catch {
    console.error(`kasa: ${ad} tamamlanamadi`);
    return olmazsa;
  }
}

const okunamadi = () => {
  throw new Error("kasa okunamadi");
};

/** Asıl yanıt hazır olduktan sonra bakılır; buradaki bir hata yanıtı bozmaz. */
async function bekci(env: KasaEnv, ctx: Pick<ExecutionContext, "waitUntil">): Promise<void> {
  try {
    if (await cronDurmus(env)) ctx.waitUntil(guvenli("mudahale", mudahale(env), undefined));
  } catch {
    console.error("kasa: bekci tamamlanamadi");
  }
}

// Buradaki her metot RPC ile çağrılabilir: yardımcılar bilerek sınıfın dışında.
export class KasaKapisi extends WorkerEntrypoint<KasaEnv> implements KasaRpc {
  async acikAnahtar() {
    try {
      return { kasaAcik: kasaAcik(this.env), bugun: istanbulGunu(await ortam.simdi(this.env)) };
    } catch {
      return okunamadi(); // JSON.parse hatası anahtarın bir parçasını mesajına koyar
    }
  }
  async gonder(yazanId: string, zarf: unknown) {
    const sonuc = await guvenli<GonderSonucu>("gonder", gonder(this.env, yazanId, zarf), TEKRAR);
    await bekci(this.env, this.ctx);
    return sonuc;
  }
  async listele(uyeId: string) {
    const liste = await listele(this.env, uyeId).catch(okunamadi);
    await bekci(this.env, this.ctx);
    return liste;
  }
  async ac(uyeId: string, mektupId: string) {
    return guvenli<AcSonucu>("ac", ac(this.env, uyeId, mektupId), { tamam: false });
  }
  async bekleyeniGetir(yazanId: string, mektupId: string) {
    return guvenli<BekleyenIcerik>("bekleyeniGetir", bekleyeniGetir(this.env, yazanId, mektupId), { tamam: false });
  }
  async bekleyeniDegistir(yazanId: string, zarf: unknown) {
    return guvenli<GonderSonucu>("bekleyeniDegistir", bekleyeniDegistir(this.env, yazanId, zarf), TEKRAR);
  }
  async bekleyendenVazgec(yazanId: string, mektupId: string) {
    return guvenli("bekleyendenVazgec", bekleyendenVazgec(this.env, yazanId, mektupId), { tamam: false });
  }
  async yerBagla(yerId: string, uyeId: string) {
    return guvenli("yerBagla", yerBagla(this.env, yerId, uyeId), { tamam: false });
  }
  async yerBagGeriAl(yerId: string) {
    return guvenli("yerBagGeriAl", yerBagGeriAl(this.env, yerId), { tamam: false });
  }
}

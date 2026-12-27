// Hesap: kayıt, passkey, oturum, kurtarma, e-posta değişikliği.
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import type { PostUclari } from "../../shared/api.ts";
import { adOku, b64u, b64uCoz, EN_BUYUK_FOTO, FOTO_KENAR, yerMi } from "../../shared/bicim.ts";
import { UYGULAMA_ADI } from "../../shared/metin.ts";
import { type Baglanti, cerezOku, cerezYaz, hata, kaynak, type Oturum, TAMAM, type Uclar, yazi } from "./http.ts";
import { altiHane, kodSadele, ozet, yeniJeton, yeniKod } from "./jeton.ts";
import type { WebEnv } from "./ortam.ts";
import { totpAdimi, yeniSir } from "./totp.ts";

const DAKIKA = 60_000;
const SAAT = 60 * DAKIKA;
const GUN = 24 * SAAT;
const MEYDAN_OMRU = 5 * DAKIKA;
const OTURUM_OMRU = 30 * GUN;
const TAZE = 10 * DAKIKA;
const CIHAZ_OMRU = 400 * GUN; // tarayıcıların çereze tanıdığı en uzun süre
const CIHAZ_ONAY_OMRU = SAAT;
const CIHAZ_DENEME = 3;
const KOD_SAYISI = 10;
const EPOSTA_KODU_OMRU = 10 * DAKIKA;
const KAYIT_OMRU = 30 * DAKIKA; // kod doğrulandıktan sonra ad ve passkey için
const EN_COK_DENEME = 5;
const TOTP_DENEME = 3; // günde 5 posta hakkıyla birlikte: e-postayı çalan günde en çok 15 kod dener
const KURTARMA_BEKLEME = 48 * SAAT;
const KURTARMA_OMRU = 7 * GUN;
export const ADRESE_GUNDE = 5;
export const KAYNAGA_GUNDE = 20;
const GUVENLIK_POSTASI = 20; // hesap ve tür başına günde: bir türün seli ötekinin haberini susturamaz
const ALGORITMALAR = [-7, -257]; // ES256, RS256: bütün passkey sağlayıcıları birini destekler

const rpID = (env: WebEnv) => new URL(env.SITE_ADRESI).hostname;

/** HTML'in e-posta kuralı + alan adında nokta şartı, küçük harf. */
function epostaOku(x: unknown): string {
  const e = yazi(x).trim().toLowerCase();
  if (e.length > 254 || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/.test(e)) throw hata("gecersiz");
  return e;
}

// ---- Oturum

export async function oturumOku(istek: Request, env: WebEnv, simdi: number): Promise<Oturum | null> {
  const jeton = cerezOku(istek, "__Host-oturum");
  if (!jeton) return null;
  const oz = await ozet(jeton);
  const s = await env.KIMLIK.prepare("SELECT o.uye_id, o.dogrulama_ms, o.kurtarma, o.cihaz_id, c.onayli, u.ad, u.eposta FROM oturum o JOIN uye u ON u.id = o.uye_id JOIN cihaz c ON c.id = o.cihaz_id WHERE o.ozet = ? AND o.bitis_ms > ?")
    .bind(oz, simdi)
    .first<{ uye_id: string; dogrulama_ms: number; kurtarma: number; cihaz_id: string; onayli: number; ad: string; eposta: string }>();
  return s && { ozet: oz, uyeId: s.uye_id, ad: s.ad, eposta: s.eposta, cihazId: s.cihaz_id, onayli: s.onayli === 1, taze: s.dogrulama_ms + TAZE > simdi, kurtarma: s.kurtarma === 1 };
}

/** Cihaz çerezi; bozuksa yok sayılır. */
const cihazJetonu = (istek: Request) => /^[\w-]{43}$/.exec(cerezOku(istek, "__Host-cihaz") ?? "")?.[0];
/** Yeni cihazın ekranındaki 6 hane. Çerezden türer: sayfa yenilenince değişmez, veritabanında düz durmaz. */
const cihazSayisi = async (jeton: string, uyeId: string) => String(new DataView((b64uCoz(await ozet(`cihaz:${jeton}:${uyeId}`))).buffer).getUint32(0) % 1_000_000).padStart(6, "0");
export const onaySayisi = (istek: Request, o: Oturum) => cihazSayisi(cihazJetonu(istek) ?? "", o.uyeId);
/** Sıra önemli: Android kendine "Linux; Android", iPhone "like Mac OS X" de der. */
const cihazAdi = (istek: Request) => ["iPhone", "iPad", "Android", "Windows", "Mac", "Linux"].find((x) => istek.headers.get("User-Agent")?.includes(x)) ?? "Cihaz";

const HEP = (neden: string): [string, string] => ["?5 <> ''", neden];

/** Yeni, taze doğrulanmış oturum; bu tarayıcının eski oturumunun yerine geçer. `once` ile aynı işlemde (batch) çalışır, sonuçlarını döner. */
async function oturumAc(
  b: Baglanti,
  uyeId: string,
  once: D1PreparedStatement[],
  // onay: cihazı onaylı sayan SQL koşulu ve ?5'i. Aynı işlemde bakılır: bu arada çıkarılan cihaz ya da harcanan kod yaramaz.
  // tuket: koşulun dayandığı kodu siler; bir şey silmediyse yarış kaybedilmiştir.
  { kurtarma = false, onay, tuket }: { kurtarma?: boolean; onay?: [kosul: string, deger: string]; tuket?: D1PreparedStatement } = {},
) {
  const { istek, env, simdi, cerezler, sonra } = b;
  const [kosul, deger] = onay ?? HEP("");
  const jeton = yeniJeton();
  const cihaz = cihazJetonu(istek) ?? yeniJeton();
  const [cihazId, cihazOzet] = [crypto.randomUUID(), await ozet(cihaz)];
  const eski = await ozet(cerezOku(istek, "__Host-oturum") ?? "");
  const sonuc = await env.KIMLIK.batch<{ eposta: string; cihaz_id: string; onayli: number }>([
    ...once,
    env.KIMLIK.prepare("DELETE FROM oturum WHERE bitis_ms <= ? OR ozet = ? OR cihaz_id NOT IN (SELECT id FROM cihaz)").bind(simdi, eski),
    env.KIMLIK.prepare("DELETE FROM cihaz WHERE onayli = 0 AND son_ms <= ?").bind(simdi - CIHAZ_ONAY_OMRU),
    // Onaylayabilecek etkin cihaz kalmadıysa sorulacak kimse yoktur: yıllar sonra dönen kişi kapıda kalmasın.
    env.KIMLIK.prepare(
      `INSERT INTO cihaz (id, uye_id, ozet, ad, onayli, sayi_ozet, son_ms)
       SELECT ?1, id, ?3, ?4, (${kosul}) OR NOT EXISTS (SELECT 1 FROM cihaz WHERE uye_id = ?2 AND onayli = 1 AND son_ms > ?8), ?6, ?7 FROM uye WHERE id = ?2 ${kurtarma ? `AND (${kosul})` : ""}
       ON CONFLICT (uye_id, ozet) DO UPDATE SET son_ms = excluded.son_ms, ad = excluded.ad, onayli = max(onayli, excluded.onayli)`,
    ).bind(cihazId, uyeId, cihazOzet, cihazAdi(istek), deger, await ozet(`${uyeId}:${await cihazSayisi(cihaz, uyeId)}`), simdi, simdi - CIHAZ_OMRU),
    env.KIMLIK.prepare(
      "INSERT INTO oturum (ozet, uye_id, dogrulama_ms, bitis_ms, kurtarma, cihaz_id) SELECT ?, uye_id, ?, iif(onayli, ?, ?), ?, id FROM cihaz WHERE uye_id = ? AND ozet = ?",
    ).bind(await ozet(jeton), simdi, simdi + OTURUM_OMRU, simdi + CIHAZ_ONAY_OMRU, Number(kurtarma), uyeId, cihazOzet),
    ...(tuket ? [tuket] : []),
    ...istegiSil(env, uyeId, cihazOzet),
    env.KIMLIK.prepare("SELECT u.eposta, c.id AS cihaz_id, c.onayli FROM uye u JOIN cihaz c ON c.uye_id = u.id WHERE u.id = ? AND c.ozet = ?").bind(uyeId, cihazOzet),
  ]);
  // Her girişte yinelenir: ilk bildirim düşmüşse yıllar sonraki açılış postası kaybolmasın.
  cerezler.push(cerezYaz("__Host-oturum", jeton, OTURUM_OMRU / 1000), cerezYaz("__Host-cihaz", cihaz, CIHAZ_OMRU / 1000));
  const son = sonuc.at(-1)!.results[0];
  if (son) sonra(() => env.BILDIRIM.iletisimAyarla(uyeId, son.eposta));
  sonra(() => baglariYinele(env, uyeId));
  if (son?.cihaz_id === cihazId && !(onay && son.onayli)) {
    guvenlikPostasi(b, uyeId, son.eposta, "yeni-cihaz");
  }
  // Posta bir kez, bildirim her denemede: ilkini kaçıran sahibi onay ekranında boşuna beklemesin.
  if (son && !son.onayli) sonra(() => env.BILDIRIM.yeniCihazUyarisi(uyeId));
  return { ilk: sonuc[0]!, son, tuketildi: !!tuket && sonuc.at(-4)!.results.length > 0 };
}

/** Kasanın veritabanı yedekten kurulduysa üyenin yer bağları burada kendiliğinden geri gelir. */
async function baglariYinele(env: WebEnv, uyeId: string) {
  const { results } = await env.KIMLIK.prepare("SELECT DISTINCT hedef_id AS yer FROM kisi WHERE hesap_id = ?").bind(uyeId).all<{ yer: string }>();
  for (const { yer } of results.filter((r) => yerMi(r.yer))) {
    if (!(await env.KASA.yerBagla(yer, uyeId)).tamam) continue;
    // Bağ tam bu arada geri alındıysa az önce dirilttik: yeniden sil.
    const duruyor = await env.KIMLIK.prepare("SELECT 1 FROM kisi WHERE hedef_id = ? AND hesap_id = ?").bind(yer, uyeId).first();
    if (!duruyor) await env.KASA.yerBagGeriAl(yer);
  }
}

// ---- Passkey

type Amac = "giris" | "gecis" | "kayit";

/** Challenge, çerezdeki jetonun özetidir: ikisi ayrılamaz, veritabanında jeton durmaz. */
async function meydanAc({ env, simdi, cerezler }: Baglanti, amac: Amac, uyeId: string | null, ad: string | null = null) {
  const jeton = yeniJeton();
  const oz = await ozet(jeton);
  await env.KIMLIK.batch([
    env.KIMLIK.prepare("DELETE FROM meydan WHERE bitis_ms <= ?").bind(simdi),
    env.KIMLIK.prepare("INSERT INTO meydan (ozet, amac, uye_id, ad, bitis_ms) VALUES (?, ?, ?, ?, ?)").bind(oz, amac, uyeId, ad, simdi + MEYDAN_OMRU),
  ]);
  cerezler.push(cerezYaz("__Host-meydan", jeton, MEYDAN_OMRU / 1000));
  return b64uCoz(oz);
}

/** Meydanı tüketir: doğrulama sonra başarısız olsa bile bir daha kullanılamaz. */
async function meydanAl({ istek, env, simdi }: Baglanti, amac: Amac, uyeId: string | null = null) {
  const m = await env.KIMLIK.prepare("DELETE FROM meydan WHERE ozet = ? AND amac = ? AND (uye_id IS ? OR amac = 'kayit') AND bitis_ms > ? RETURNING ozet, uye_id, ad")
    .bind(await ozet(cerezOku(istek, "__Host-meydan") ?? ""), amac, uyeId, simdi)
    .first<{ ozet: string; uye_id: string | null; ad: string | null }>();
  if (!m) throw hata("gecersiz");
  return m;
}

/** Kütüphane her uyuşmazlıkta hata fırlatır; istemciye nedeni söylenmez. */
async function dogrula<T extends { verified: boolean }>(is: Promise<T>): Promise<T & { verified: true }> {
  const s = await is.catch(() => null);
  if (!s?.verified) throw hata("gecersiz");
  return s as T & { verified: true };
}

const kayitSecenekleri = (env: WebEnv, uyeId: string, ad: string, challenge: Uint8Array<ArrayBuffer>, excludeCredentials: { id: string }[]) =>
  generateRegistrationOptions({
    rpName: UYGULAMA_ADI,
    rpID: rpID(env),
    userID: new TextEncoder().encode(uyeId),
    userName: ad,
    userDisplayName: ad,
    timeout: MEYDAN_OMRU,
    excludeCredentials,
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
    supportedAlgorithmIDs: ALGORITMALAR,
    challenge,
  });

/** Kayıt yanıtını doğrular, passkey'i ekleyecek ifadeyi döner. */
async function gecisEkle({ env, istek, govde, simdi }: Baglanti, uyeId: string, expectedChallenge: string) {
  const { registrationInfo } = await dogrula(
    verifyRegistrationResponse({
      response: govde.yanit as RegistrationResponseJSON,
      expectedChallenge,
      expectedOrigin: env.SITE_ADRESI,
      expectedRPID: rpID(env),
      requireUserVerification: true,
      supportedAlgorithmIDs: ALGORITMALAR,
    }),
  );
  const { id, publicKey, counter } = registrationInfo!.credential;
  if (await env.KIMLIK.prepare("SELECT 1 FROM gecis WHERE id = ?").bind(id).first()) throw hata("gecersiz");
  return env.KIMLIK.prepare("INSERT INTO gecis (id, uye_id, ad, acik_anahtar, sayac, olusturma_ms) SELECT ?, id, ?, ?, ?, ? FROM uye WHERE id = ?").bind(id, cihazAdi(istek), b64u(publicKey), counter, simdi, uyeId);
}

/** Eskileri iptal edip 10 yeni kurtarma kodu yazacak ifadeler. */
async function kodlariYenile(env: WebEnv, uyeId: string) {
  const kurtarmaKodlari = Array.from({ length: KOD_SAYISI }, () => yeniKod(4, 4));
  const ozetler = await Promise.all(kurtarmaKodlari.map((k) => ozet(kodSadele(k))));
  return {
    kurtarmaKodlari,
    ifadeler: [
      env.KIMLIK.prepare("DELETE FROM kurtarma_kodu WHERE uye_id = ?").bind(uyeId),
      ...ozetler.map((x) => env.KIMLIK.prepare("INSERT INTO kurtarma_kodu (ozet, uye_id) SELECT ?, id FROM uye WHERE id = ?").bind(x, uyeId)),
    ],
  };
}

/** Süren e-posta ve authenticator kurtarmalarını düşürür. Cihaz verilirse yalnızca o onaylıysa: onaysız cihazın girişi sahibinin kurtarmasını düşüremez. */
const istegiSil = (env: WebEnv, uyeId: string, cihazOzet = "") => {
  const kosul = "(?2 = '' OR EXISTS (SELECT 1 FROM cihaz WHERE uye_id = ?1 AND ozet = ?2 AND onayli = 1))";
  return [
    env.KIMLIK.prepare(`DELETE FROM kurtarma_istegi WHERE uye_id = ?1 AND ${kosul}`).bind(uyeId, cihazOzet),
    env.KIMLIK.prepare(`DELETE FROM eposta_kodu WHERE amac = 'authenticator' AND eposta = (SELECT eposta FROM uye WHERE id = ?1) AND ${kosul}`).bind(uyeId, cihazOzet),
  ];
};

const cihaziSil = (env: WebEnv, uyeId: string, id: string) =>
  env.KIMLIK.batch([
    env.KIMLIK.prepare("DELETE FROM oturum WHERE uye_id = ? AND cihaz_id = ?").bind(uyeId, id),
    env.KIMLIK.prepare("DELETE FROM cihaz WHERE uye_id = ? AND id = ?").bind(uyeId, id),
  ]);

// ---- E-posta kodları

/** Hesapta olan biteni haber verir. Kayıt tavanına sayılmaz; kendi sınırı, tek hesabın günün bütün postasını harcamasını önler. */
export function guvenlikPostasi({ env, simdi, sonra }: Baglanti, uyeId: string, eposta: string, tur: Parameters<WebEnv["BILDIRIM"]["hesapPostasi"]>[1]) {
  sonra(async () => {
    const hak = await env.KIMLIK.prepare("INSERT INTO posta_sayaci (gun, adres, adet) VALUES (?, ?, 1) ON CONFLICT DO UPDATE SET adet = adet + 1 WHERE adet < ? RETURNING adet")
      .bind(Math.floor(simdi / GUN), await ozet(`guvenlik:${tur}:${uyeId}`), GUVENLIK_POSTASI)
      .first();
    if (hak) await env.BILDIRIM.hesapPostasi(eposta, tur, null);
  });
}

/** Kayıtlı olan ve olmayan adres aynı sayılır, yoksa 429 hesabın varlığını söylerdi. */
async function postaHakki({ istek, env, simdi }: Baglanti, eposta: string, tur: "kod" | "kurtarma" | "authenticator") {
  const gun = Math.floor(simdi / GUN);
  await env.KIMLIK.prepare("DELETE FROM posta_sayaci WHERE gun < ?").bind(gun).run();
  const sayaclar: [string, number][] = [[await ozet(`${tur}:${eposta}`), ADRESE_GUNDE]];
  // Kurtarma yalnızca kendi adres sayacına bakar: kayıt seli kimsenin kurtarmasını durduramasın.
  if (tur === "kod") sayaclar.push([await ozet(`ip:${gun}:${kaynak(istek)}`), KAYNAGA_GUNDE], ["", Number(env.EPOSTA_GUNLUK_TAVAN)]);
  // Tek ifade: biri doluysa hiçbiri artmaz, reddedilen deneme kimsenin hakkını yemez.
  const artan = await env.KIMLIK.prepare(
    `WITH s (adres, tavan) AS (VALUES ${sayaclar.map(() => "(?, ?)").join()})
     INSERT INTO posta_sayaci (gun, adres, adet) SELECT ${gun}, adres, 1 FROM s
     WHERE NOT EXISTS (SELECT 1 FROM s JOIN posta_sayaci p ON p.gun = ${gun} AND p.adres = s.adres WHERE p.adet >= s.tavan)
     ON CONFLICT DO UPDATE SET adet = adet + 1 RETURNING adet`,
  )
    .bind(...sayaclar.flat())
    .first();
  if (!artan) throw hata("cok-sik");
}

const uyeBul = (env: WebEnv, eposta: string) => env.KIMLIK.prepare("SELECT id FROM uye WHERE eposta = ?").bind(eposta).first<{ id: string }>();

async function epostaKoduYolla(b: Baglanti, amac: "kayit" | "eposta" | "authenticator", uyeId: string | null) {
  const { env, simdi, cerezler, sonra } = b;
  const eposta = epostaOku(b.govde.eposta);
  await postaHakki(b, eposta, amac === "authenticator" ? amac : "kod");
  const [jeton, kod] = [yeniJeton(), altiHane()];
  await env.KIMLIK.batch([
    env.KIMLIK.prepare("DELETE FROM eposta_kodu WHERE bitis_ms <= ?").bind(simdi),
    env.KIMLIK.prepare("INSERT INTO eposta_kodu (ozet, amac, uye_id, eposta, kod_ozet, bitis_ms) VALUES (?, ?, ?, ?, ?, ?)").bind(
      await ozet(jeton),
      amac,
      uyeId,
      eposta,
      await ozet(`${jeton}:${kod}`),
      simdi + EPOSTA_KODU_OMRU,
    ),
  ]);
  cerezler.push(cerezYaz("__Host-kod", jeton, (EPOSTA_KODU_OMRU + KAYIT_OMRU) / 1000));
  sonra(async () => {
    if (amac === "authenticator") {
      const varMi = await env.KIMLIK.prepare("SELECT 1 FROM authenticator a JOIN uye u ON u.id = a.uye_id WHERE u.eposta = ? AND a.sir IS NOT NULL").bind(eposta).first();
      if (varMi) await env.BILDIRIM.hesapPostasi(eposta, "authenticator-kodu", kod);
    } else if (await uyeBul(env, eposta)) await env.BILDIRIM.hesapPostasi(eposta, "zaten-hesap", null);
    else await env.BILDIRIM.hesapPostasi(eposta, amac === "kayit" ? "kayit-kodu" : "eposta-kodu", kod);
  });
  return TAMAM;
}

/** Deneme önce sayılır, sonra karşılaştırılır: eşzamanlı istekler sınırı aşamaz. */
async function epostaKoduDogrula({ istek, env, simdi, govde }: Baglanti, amac: "kayit" | "eposta" | "authenticator", uyeId: string | null) {
  const jeton = cerezOku(istek, "__Host-kod") ?? "";
  const s = await env.KIMLIK.prepare(
    "UPDATE eposta_kodu SET deneme = deneme + 1 WHERE ozet = ? AND amac = ? AND uye_id IS ? AND dogrulandi = 0 AND deneme < ? AND bitis_ms > ? RETURNING ozet, kod_ozet, eposta",
  )
    .bind(await ozet(jeton), amac, uyeId, EN_COK_DENEME, simdi)
    .first<{ ozet: string; kod_ozet: string; eposta: string }>();
  if (!s || s.kod_ozet !== (await ozet(`${jeton}:${yazi(govde.kod).replace(/\s/g, "")}`))) throw hata("gecersiz");
  return s;
}

/** Yalnızca bizim küçülttüğümüz boy: birkaç yüz baytlık dosya, bakanın telefonuna dev bir resim açtıramasın. */
function jpegBoyuUygun(foto: string): boolean {
  const g = new DataView(Uint8Array.from(atob(foto), (c) => c.charCodeAt(0)).buffer);
  for (let i = 2; i + 9 <= g.byteLength && g.getUint8(i) === 0xff; i += 2 + g.getUint16(i + 2)) {
    const tur = g.getUint8(i + 1);
    // Tanımadığı bölümü atlamaz: tarayıcının başka türlü okuyacağı bir dosya, içine sahte boyut saklayabilir.
    if (tur !== 0xc4 && tur !== 0xdb && tur !== 0xfe && (tur < 0xe0 || tur > 0xef)) return tur >= 0xc0 && tur <= 0xc2 && g.getUint16(i + 5) === FOTO_KENAR && g.getUint16(i + 7) === FOTO_KENAR;
  }
  return false;
}

// ---- Uçlar

export const KIMLIK_UCLARI = {
  "/api/kayit/eposta": { kapi: "acik", bot: true, is: (b) => epostaKoduYolla(b, "kayit", null) },
  "/api/kayit/kod": {
    kapi: "acik",
    async is(b) {
      const { ozet: oz } = await epostaKoduDogrula(b, "kayit", null);
      await b.env.KIMLIK.prepare("UPDATE eposta_kodu SET dogrulandi = 1, bitis_ms = ? WHERE ozet = ?").bind(b.simdi + KAYIT_OMRU, oz).run();
      return TAMAM;
    },
  },
  "/api/kayit/basla": {
    kapi: "acik",
    async is(b) {
      const ad = adOku(b.govde.ad);
      const s = await b.env.KIMLIK.prepare("SELECT 1 FROM eposta_kodu WHERE ozet = ? AND amac = 'kayit' AND dogrulandi = 1 AND bitis_ms > ?")
        .bind(await ozet(cerezOku(b.istek, "__Host-kod") ?? ""), b.simdi)
        .first();
      if (!ad || !s) throw hata("gecersiz");
      const uyeId = crypto.randomUUID();
      return kayitSecenekleri(b.env, uyeId, ad, await meydanAc(b, "kayit", uyeId, ad), []);
    },
  },
  "/api/kayit/bitir": {
    kapi: "acik",
    async is(b) {
      const { env, istek, simdi } = b;
      const m = await meydanAl(b, "kayit");
      const gecis = await gecisEkle(b, m.uye_id!, m.ozet);
      const kod = await ozet(cerezOku(istek, "__Host-kod") ?? "");
      const { kurtarmaKodlari, ifadeler } = await kodlariYenile(env, m.uye_id!);
      // Üye satırı oluşmazsa ona dayanan ifadelerin hepsi boş geçer.
      const { ilk } = await oturumAc(b, m.uye_id!, [
        env.KIMLIK.prepare(
          "INSERT INTO uye (id, ad, eposta) SELECT ?, ?, eposta FROM eposta_kodu WHERE ozet = ? AND amac = 'kayit' AND dogrulandi = 1 AND bitis_ms > ? AND eposta NOT IN (SELECT eposta FROM uye) RETURNING id",
        ).bind(m.uye_id, m.ad, kod, simdi),
        env.KIMLIK.prepare("DELETE FROM eposta_kodu WHERE ozet = ?").bind(kod),
        gecis,
        ...ifadeler,
      ], { onay: HEP("kayit") });
      if (!ilk.results.length) throw hata("gecersiz");
      return { kurtarmaKodlari };
    },
  },

  "/api/giris/basla": {
    kapi: "acik",
    bot: true,
    async is(b, o) {
      const { env } = b;
      // Oturum varken bu bir yeniden doğrulamadır: yalnızca bu hesabın passkey'leri önerilir.
      const allowCredentials = o ? (await env.KIMLIK.prepare("SELECT id FROM gecis WHERE uye_id = ?").bind(o.uyeId).all<{ id: string }>()).results : undefined;
      return generateAuthenticationOptions({ rpID: rpID(env), userVerification: "required", timeout: MEYDAN_OMRU, allowCredentials, challenge: await meydanAc(b, "giris", null) });
    },
  },
  "/api/giris/bitir": {
    kapi: "acik",
    async is(b, o) {
      const { env, govde } = b;
      const m = await meydanAl(b, "giris");
      const yanit = govde.yanit as AuthenticationResponseJSON;
      const g = await env.KIMLIK.prepare("SELECT id, uye_id, acik_anahtar, sayac FROM gecis WHERE id = ?")
        .bind(yazi(yanit?.id))
        .first<{ id: string; uye_id: string; acik_anahtar: string; sayac: number }>();
      if (!g || (o && o.uyeId !== g.uye_id)) throw hata("gecersiz");
      const { authenticationInfo } = await dogrula(
        verifyAuthenticationResponse({
          response: yanit,
          expectedChallenge: m.ozet,
          expectedOrigin: env.SITE_ADRESI,
          expectedRPID: rpID(env),
          requireUserVerification: true,
          credential: { id: g.id, publicKey: b64uCoz(g.acik_anahtar), counter: g.sayac },
        }),
      );
      await oturumAc(b, g.uye_id, [env.KIMLIK.prepare("UPDATE gecis SET sayac = ? WHERE id = ?").bind(authenticationInfo.newCounter, g.id)], {
        onay: o?.onayli ? ["EXISTS (SELECT 1 FROM cihaz WHERE id = ?5 AND onayli = 1)", o.cihazId] : undefined, // yeniden doğrulama: cihaz çerezi silinmiş olsa da açık oturumun cihazı onaylı
      });
      return TAMAM;
    },
  },

  "/api/kurtarma/kod": {
    kapi: "acik",
    async is(b) {
      const { env } = b;
      const oz = await ozet(kodSadele(yazi(b.govde.kod)));
      const k = await env.KIMLIK.prepare("SELECT uye_id FROM kurtarma_kodu WHERE ozet = ?").bind(oz).first<{ uye_id: string }>();
      if (!k) throw hata("gecersiz");
      await env.BILDIRIM.pushHepsiniSil(k.uye_id); // koddan önce: düşerse kod harcanmaz, istek yinelenir
      const { son, tuketildi } = await oturumAc(
        b,
        k.uye_id,
        [
          // Kayıp telefon da yeniden onay istesin: önce bütün cihazlar düşer, sonra giren cihaz onaylı eklenir.
          env.KIMLIK.prepare("DELETE FROM cihaz WHERE uye_id = ? AND EXISTS (SELECT 1 FROM kurtarma_kodu WHERE ozet = ?)").bind(k.uye_id, oz),
        ],
        {
          kurtarma: true,
          onay: ["EXISTS (SELECT 1 FROM kurtarma_kodu WHERE ozet = ?5)", oz],
          tuket: env.KIMLIK.prepare("DELETE FROM kurtarma_kodu WHERE ozet = ? RETURNING ozet").bind(oz),
        },
      );
      if (!tuketildi) throw hata("gecersiz"); // yarışı kaybetti; açılan oturumun jetonu kimseye gitmedi
      guvenlikPostasi(b, k.uye_id, son!.eposta, "kurtarma-yapildi");
      return TAMAM;
    },
  },
  "/api/kurtarma/eposta": {
    kapi: "acik",
    bot: true,
    async is(b) {
      const { env, simdi, sonra } = b;
      const eposta = epostaOku(b.govde.eposta);
      await postaHakki(b, eposta, "kurtarma");
      // Hesap aramak da dahil hepsi yanıttan sonra: süre hesabın varlığını söylemesin.
      sonra(async () => {
        const uye = await uyeBul(env, eposta);
        if (!uye) return;
        const kod = yeniKod(3, 5);
        await env.KIMLIK.batch([
          env.KIMLIK.prepare("DELETE FROM kurtarma_istegi WHERE bitis_ms <= ?").bind(simdi),
          env.KIMLIK.prepare("INSERT INTO kurtarma_istegi (kod_ozet, uye_id, gecerli_ms, bitis_ms) VALUES (?, ?, ?, ?)").bind(
            await ozet(`${uye.id}:${kodSadele(kod)}`),
            uye.id,
            simdi + KURTARMA_BEKLEME,
            simdi + KURTARMA_OMRU,
          ),
        ]);
        await Promise.all([env.BILDIRIM.hesapPostasi(eposta, "kurtarma-kodu", kod), env.BILDIRIM.kurtarmaUyarisi(uye.id)]);
      });
      return TAMAM;
    },
  },
  "/api/kurtarma/eposta-bitir": {
    kapi: "acik",
    async is(b) {
      const { env, simdi, govde } = b;
      const eposta = epostaOku(govde.eposta);
      const uyeId = (await uyeBul(env, eposta))?.id ?? "";
      const kodOzet = await ozet(`${uyeId}:${kodSadele(yazi(govde.kod))}`);
      const s = await env.KIMLIK.prepare("SELECT gecerli_ms FROM kurtarma_istegi WHERE kod_ozet = ? AND bitis_ms > ?").bind(kodOzet, simdi).first<{ gecerli_ms: number }>();
      if (!s) throw hata("gecersiz");
      if (s.gecerli_ms > simdi) throw hata("erken");
      await env.BILDIRIM.pushHepsiniSil(uyeId); // koddan önce: düşerse kod harcanmaz, istek yinelenir
      const { tuketildi } = await oturumAc(b, uyeId, [
        env.KIMLIK.prepare("DELETE FROM cihaz WHERE uye_id = ? AND EXISTS (SELECT 1 FROM kurtarma_istegi WHERE kod_ozet = ?)").bind(uyeId, kodOzet),
      ], {
        kurtarma: true,
        onay: ["EXISTS (SELECT 1 FROM kurtarma_istegi WHERE kod_ozet = ?5)", kodOzet],
        tuket: env.KIMLIK.prepare("DELETE FROM kurtarma_istegi WHERE kod_ozet = ? RETURNING kod_ozet").bind(kodOzet),
      });
      if (!tuketildi) throw hata("gecersiz");
      guvenlikPostasi(b, uyeId, eposta, "kurtarma-yapildi");
      return TAMAM;
    },
  },
  "/api/kurtarma/authenticator": { kapi: "acik", bot: true, is: (b) => epostaKoduYolla(b, "authenticator", null) },
  "/api/kurtarma/authenticator-kod": {
    kapi: "acik",
    async is(b) {
      const { env, simdi, sonra } = b;
      const { ozet: oz, eposta } = await epostaKoduDogrula(b, "authenticator", null);
      await env.KIMLIK.prepare("UPDATE eposta_kodu SET dogrulandi = 1, deneme = 0, bitis_ms = ? WHERE ozet = ? AND dogrulandi = 0").bind(simdi + EPOSTA_KODU_OMRU, oz).run();
      // E-postası çalınan kişi, cihazı elindeyse haberi başka yoldan alsın.
      sonra(async () => env.BILDIRIM.kurtarmaUyarisi((await uyeBul(env, eposta))?.id ?? ""));
      return TAMAM;
    },
  },
  "/api/kurtarma/authenticator-bitir": {
    kapi: "acik",
    async is(b) {
      const { istek, env, simdi, govde } = b;
      const oz = await ozet(cerezOku(istek, "__Host-kod") ?? "");
      // Deneme önce sayılır: eşzamanlı istekler sınırı aşamaz.
      const s = await env.KIMLIK.prepare("UPDATE eposta_kodu SET deneme = deneme + 1 WHERE ozet = ? AND amac = 'authenticator' AND dogrulandi = 1 AND deneme < ? AND bitis_ms > ? RETURNING eposta")
        .bind(oz, TOTP_DENEME, simdi)
        .first<{ eposta: string }>();
      if (!s) throw hata("bulunamadi");
      const a = await env.KIMLIK.prepare("SELECT a.uye_id, a.sir FROM authenticator a JOIN uye u ON u.id = a.uye_id WHERE u.eposta = ? AND a.sir IS NOT NULL").bind(s.eposta).first<{ uye_id: string; sir: string }>();
      const adim = a && (await totpAdimi(a.sir, yazi(govde.kod).replace(/\s/g, ""), simdi));
      if (!a || adim === null) throw hata("gecersiz");
      await env.BILDIRIM.pushHepsiniSil(a.uye_id); // koddan önce: düşerse kod harcanmaz, istek yinelenir
      const kullan = await env.KIMLIK.prepare("UPDATE authenticator SET son_adim = ?1 WHERE uye_id = ?2 AND son_adim < ?1 RETURNING 1").bind(adim, a.uye_id).first();
      if (!kullan) throw hata("gecersiz");
      await oturumAc(b, a.uye_id, [env.KIMLIK.prepare("DELETE FROM cihaz WHERE uye_id = ?").bind(a.uye_id), env.KIMLIK.prepare("DELETE FROM eposta_kodu WHERE ozet = ?").bind(oz)], { kurtarma: true, onay: HEP("authenticator") });
      guvenlikPostasi(b, a.uye_id, s.eposta, "kurtarma-yapildi");
      return TAMAM;
    },
  },
  "/api/kurtarma/iptal": {
    kapi: "taze", // açık telefonu bulan, sahibinin kurtarmasını düşüremesin
    async is({ env }, o) {
      await env.KIMLIK.batch(istegiSil(env, o.uyeId));
      return TAMAM;
    },
  },

  "/api/cikis": {
    kapi: "girisli",
    async is({ env, cerezler }, o) {
      await env.KIMLIK.prepare("DELETE FROM oturum WHERE ozet = ?").bind(o.ozet).run();
      cerezler.push(cerezYaz("__Host-oturum", "", 0));
      return TAMAM;
    },
  },
  "/api/ben": {
    kapi: "girisli",
    async is({ env, govde }, o) {
      const ad = adOku(govde.ad);
      if (!ad) throw hata("gecersiz");
      await env.KIMLIK.prepare("UPDATE uye SET ad = ? WHERE id = ?").bind(ad, o.uyeId).run();
      return TAMAM;
    },
  },
  "/api/foto": {
    kapi: "girisli",
    async is({ env, govde }, o) {
      const { foto } = govde;
      if (foto === null) await env.KIMLIK.prepare("DELETE FROM foto WHERE uye_id = ?").bind(o.uyeId).run();
      else {
        // "/9j/" = FF D8 FF: yalnızca JPEG; SVG ya da HTML gibi çalışabilen bir şey saklanamaz.
        if (typeof foto !== "string" || foto.length > EN_BUYUK_FOTO || !/^\/9j\/(?:[A-Za-z0-9+/]{4})+(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(foto) || !jpegBoyuUygun(foto)) throw hata("gecersiz");
        await env.KIMLIK.prepare("INSERT INTO foto (uye_id, jpeg) VALUES (?, ?) ON CONFLICT DO UPDATE SET jpeg = excluded.jpeg").bind(o.uyeId, foto).run();
      }
      return TAMAM;
    },
  },
  "/api/kurtarma-kodlari": {
    kapi: "taze",
    async is({ env }, o) {
      const { kurtarmaKodlari, ifadeler } = await kodlariYenile(env, o.uyeId);
      await env.KIMLIK.batch(ifadeler);
      return { kurtarmaKodlari };
    },
  },
  "/api/gecis/basla": {
    kapi: "taze-ya-da-kurtarma",
    async is(b, o) {
      const { results } = await b.env.KIMLIK.prepare("SELECT id FROM gecis WHERE uye_id = ?").bind(o.uyeId).all<{ id: string }>();
      return kayitSecenekleri(b.env, o.uyeId, o.ad, await meydanAc(b, "gecis", o.uyeId), results);
    },
  },
  "/api/gecis/bitir": {
    kapi: "taze-ya-da-kurtarma",
    async is(b, o) {
      const m = await meydanAl(b, "gecis", o.uyeId);
      await b.env.KIMLIK.batch([
        await gecisEkle(b, o.uyeId, m.ozet),
        b.env.KIMLIK.prepare("UPDATE oturum SET kurtarma = 0, dogrulama_ms = ? WHERE ozet = ? AND kurtarma = 1").bind(b.simdi, o.ozet),
      ]);
      guvenlikPostasi(b, o.uyeId, o.eposta, "passkey-eklendi");
      return TAMAM;
    },
  },
  "/api/gecis/sil": {
    kapi: "taze",
    async is({ env, govde }, o) {
      const id = yazi(govde.id);
      const silinebilir = await env.KIMLIK.prepare("SELECT 1 FROM gecis WHERE id = ?1 AND uye_id = ?2 AND (SELECT count(*) FROM gecis WHERE uye_id = ?2) > 1").bind(id, o.uyeId).first();
      if (!silinebilir) throw hata("gecersiz");
      await env.BILDIRIM.pushHepsiniSil(o.uyeId); // silmeden önce: düşerse istek yinelenebilir
      const [silinen] = await env.KIMLIK.batch([
        // Sayım aynı ifadede: iki eşzamanlı silme son passkey'i de götüremez.
        env.KIMLIK.prepare("DELETE FROM gecis WHERE id = ?1 AND uye_id = ?2 AND (SELECT count(*) FROM gecis WHERE uye_id = ?2) > 1 RETURNING id").bind(id, o.uyeId),
        // Kayıp telefonun passkey'i silinince oradaki 30 günlük oturum da kapansın.
        env.KIMLIK.prepare("DELETE FROM oturum WHERE uye_id = ?1 AND ozet <> ?2 AND NOT EXISTS (SELECT 1 FROM gecis WHERE id = ?3)").bind(o.uyeId, o.ozet, id),
      ]);
      if (!silinen!.results.length) throw hata("gecersiz");
      return TAMAM;
    },
  },

  "/api/authenticator/basla": {
    kapi: "taze",
    async is({ env, simdi }, o) {
      // Aynı cihaz 10 dakika içinde yinelerse aynı sır: telefon uygulamadan dönünce sayfayı yenilemiş olabilir.
      const [, okunan] = await env.KIMLIK.batch<{ sir: string }>([
        env.KIMLIK.prepare(
          `INSERT INTO authenticator (uye_id, bekleyen_sir, bekleyen_ms, bekleyen_cihaz) VALUES (?1, ?2, ?3, ?4) ON CONFLICT DO UPDATE
           SET bekleyen_sir = excluded.bekleyen_sir, bekleyen_ms = excluded.bekleyen_ms, bekleyen_cihaz = excluded.bekleyen_cihaz
           WHERE bekleyen_sir IS NULL OR bekleyen_cihaz IS NOT ?4 OR bekleyen_ms <= ?5`,
        ).bind(o.uyeId, yeniSir(), simdi, o.cihazId, simdi - 10 * DAKIKA),
        env.KIMLIK.prepare("SELECT bekleyen_sir AS sir FROM authenticator WHERE uye_id = ?").bind(o.uyeId),
      ]);
      return { sir: okunan!.results[0]!.sir };
    },
  },
  "/api/authenticator/bitir": {
    kapi: "taze",
    async is(b, o) {
      const { env, govde, simdi } = b;
      const sir = await env.KIMLIK.prepare("SELECT bekleyen_sir FROM authenticator WHERE uye_id = ?").bind(o.uyeId).first<string | null>("bekleyen_sir");
      const adim = sir && (await totpAdimi(sir, yazi(govde.kod).replace(/\s/g, ""), simdi));
      if (!sir || !adim) throw hata("gecersiz");
      await env.KIMLIK.prepare("UPDATE authenticator SET sir = bekleyen_sir, bekleyen_sir = NULL, son_adim = ? WHERE uye_id = ? AND bekleyen_sir = ?").bind(adim, o.uyeId, sir).run();
      guvenlikPostasi(b, o.uyeId, o.eposta, "authenticator-degisti");
      return TAMAM;
    },
  },
  "/api/authenticator/sil": {
    kapi: "taze",
    async is(b, o) {
      const sir = await b.env.KIMLIK.prepare("DELETE FROM authenticator WHERE uye_id = ? RETURNING sir").bind(o.uyeId).first<string | null>("sir");
      if (sir) guvenlikPostasi(b, o.uyeId, o.eposta, "authenticator-degisti");
      return TAMAM;
    },
  },
  "/api/cihaz/onayla": {
    kapi: "taze",
    async is({ env, govde, simdi }, o) {
      const id = yazi(govde.id);
      // Deneme önce sayılır: eşzamanlı istekler sınırı aşamaz.
      const c = await env.KIMLIK.prepare("UPDATE cihaz SET deneme = deneme + 1 WHERE id = ? AND uye_id = ? AND onayli = 0 AND deneme < ? AND son_ms > ? RETURNING sayi_ozet, deneme")
        .bind(id, o.uyeId, CIHAZ_DENEME, simdi - CIHAZ_ONAY_OMRU)
        .first<{ sayi_ozet: string; deneme: number }>();
      if (!c) throw hata("bulunamadi");
      if (c.sayi_ozet !== (await ozet(`${o.uyeId}:${yazi(govde.sayi).replace(/\s/g, "")}`))) {
        if (c.deneme >= CIHAZ_DENEME) await cihaziSil(env, o.uyeId, id);
        throw hata("gecersiz");
      }
      await env.KIMLIK.batch([
        env.KIMLIK.prepare("UPDATE cihaz SET onayli = 1 WHERE id = ?").bind(id),
        env.KIMLIK.prepare("UPDATE oturum SET bitis_ms = ? WHERE cihaz_id = ?").bind(simdi + OTURUM_OMRU, id),
      ]);
      return TAMAM;
    },
  },
  "/api/cihaz/sil": {
    kapi: "taze",
    async is({ env, govde }, o) {
      const id = yazi(govde.id);
      if (id === o.cihazId) throw hata("gecersiz");
      const c = await env.KIMLIK.prepare("SELECT onayli FROM cihaz WHERE id = ? AND uye_id = ?").bind(id, o.uyeId).first<{ onayli: number }>();
      if (!c) throw hata("bulunamadi");
      if (c.onayli) await env.BILDIRIM.pushHepsiniSil(o.uyeId); // silmeden önce: düşerse istek yinelenebilir
      await cihaziSil(env, o.uyeId, id);
      return TAMAM;
    },
  },

  "/api/eposta/degistir": { kapi: "taze", is: (b, o) => epostaKoduYolla(b, "eposta", o.uyeId) },
  "/api/eposta/dogrula": {
    kapi: "girisli",
    async is(b, o) {
      const { env, sonra } = b;
      const { ozet: oz, eposta } = await epostaKoduDogrula(b, "eposta", o.uyeId);
      const [degisen] = await env.KIMLIK.batch([
        env.KIMLIK.prepare("UPDATE uye SET eposta = ?1 WHERE id = ?2 AND NOT EXISTS (SELECT 1 FROM uye WHERE eposta = ?1) RETURNING id").bind(eposta, o.uyeId),
        env.KIMLIK.prepare("DELETE FROM eposta_kodu WHERE ozet = ?").bind(oz),
        ...istegiSil(env, o.uyeId), // eski adrese gitmiş kurtarma kodu artık işe yaramasın
      ]);
      if (!degisen!.results.length) throw hata("gecersiz");
      sonra(() => env.BILDIRIM.iletisimAyarla(o.uyeId, eposta)); // eski adrese haberi kasa yollar
      return TAMAM;
    },
  },
} satisfies Partial<Uclar<PostUclari>>;

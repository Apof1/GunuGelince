// Kişilerim ve QR ile eşleşme.
import type { EslesmeDurumu, GetUclari, PostUclari } from "../../shared/api.ts";
import { adOku, yeniYerKimligi, yerMi } from "../../shared/bicim.ts";
import { cocuk, type Iliski, iliskiUygun, type Kisi } from "../../shared/iliski.ts";
import { gecerliGun } from "../../shared/tarih.ts";
import { type Baglanti, hata, type Oturum, TAMAM, type Uclar, yazi } from "./http.ts";
import { guvenlikPostasi } from "./kimlik.ts";
import { altiHane, kodSadele, ozet, yeniJeton, yeniKod } from "./jeton.ts";
import type { WebEnv } from "./ortam.ts";

const DAKIKA = 60_000;
const EN_COK_KISI = 50;
const GERI_ALMA = 24 * 60 * DAKIKA;
const ESLES_OMRU = 5 * DAKIKA;
const ONAY_OMRU = 10 * DAKIKA;
const EN_COK_DENEME = 3;

interface KisiSatiri {
  id: string;
  sahip: string;
  hedef_id: string;
  hesap_id: string | null;
  ad: string;
  iliski: Iliski;
  ben: Iliski;
  dogum_tarihi: string | null;
  bagli_ms: number | null;
  geri_alinan: string | null;
  karsi_kaldirdi: number;
  yetkili?: number; // yeri bağlayabilir ve bağı geri alabilir; yeni eklenen satırda yok
}

const kisiYap = (s: KisiSatiri, simdi: number): Kisi => ({
  id: s.id,
  hedefId: s.hedef_id,
  ad: s.ad,
  iliski: s.iliski,
  ben: s.ben,
  dogumTarihi: s.dogum_tarihi,
  hesapVar: (s.hesap_id ?? s.geri_alinan) !== null, // kasa onaylayana kadar bağ duruyor sayılır
  yazilabilir: !s.karsi_kaldirdi,
  bagGeriAlinabilir: !!s.yetkili && s.bagli_ms !== null && s.bagli_ms > simdi - GERI_ALMA,
});

/** Yer kaydı k'yi hesaba bağlama ve geri alma hakkı: ilk açan ve onun şu an etkin eşi. Eski eşte kalan kayıt yetmez. */
const yetkili = (uye: string) => `(k.kayit_sahibi = ${uye} OR EXISTS
  (SELECT 1 FROM kisi e WHERE e.sahip = k.kayit_sahibi AND e.hesap_id = ${uye} AND e.iliski = 'es' AND e.durum = 'etkin' AND e.karsi_kaldirdi = 0))`;

const satirlar = async ({ env, simdi }: Baglanti, uyeId: string): Promise<KisiSatiri[]> => {
  const [, r] = await env.KIMLIK.batch<KisiSatiri>([
    // Karşı taraf kaldırmıştı, kayıt yalnızca geri alma için duruyordu; süre doldu.
    env.KIMLIK.prepare("UPDATE kisi SET durum = 'kaldirildi' WHERE sahip = ? AND durum = 'etkin' AND karsi_kaldirdi = 1 AND geri_alinan IS NULL AND bagli_ms <= ?").bind(uyeId, simdi - GERI_ALMA),
    env.KIMLIK.prepare(`SELECT k.*, ${yetkili("k.sahip")} AS yetkili FROM kisi k WHERE k.sahip = ? AND k.durum = 'etkin' ORDER BY k.rowid`).bind(uyeId),
  ]);
  return r!.results;
};

/** Mektuba okur olabilecekler: karşı tarafın kaldırdığı kişi, kaydı geri alma için dursa da burada yoktur. */
export const yazilabilirKisiler = async (b: Baglanti, uyeId: string): Promise<Kisi[]> =>
  (await satirlar(b, uyeId)).map((s) => kisiYap(s, b.simdi)).filter((k) => k.yazilabilir);

async function kisiBul(b: Baglanti, o: Oturum): Promise<KisiSatiri> {
  const k = (await satirlar(b, o.uyeId)).find((s) => s.id === b.govde.id);
  if (!k) throw hata("bulunamadi");
  return k;
}

const dogumOku = (x: unknown): string | null => {
  if (x !== null && !gecerliGun(x)) throw hata("gecersiz");
  return x;
};

/** Eklenemediyse nedenini ayırır: hesap sınırı mı, tekrar ya da ikinci eş mi. */
async function eklendi(b: Baglanti, o: Oturum, s: KisiSatiri | null): Promise<{ kisi: Kisi }> {
  if (s) return { kisi: kisiYap(s, b.simdi) };
  throw hata((await satirlar(b, o.uyeId)).length >= EN_COK_KISI ? "sinir" : "gecersiz");
}

const COCUK = "('cocuk', 'kiz', 'ogul')"; // SQL'de cocuk()

/** ?1: isteyen. Etkin eşinin kendi açtığı (eski eşinden kalan değil), henüz hesaba bağlanmamış çocuk kayıtları; kendi listesinde olanlar hariç. */
const ESTEN = `FROM kisi k WHERE k.durum = 'etkin' AND k.bagli_ms IS NULL AND k.iliski IN ${COCUK}
  AND k.kayit_sahibi = k.sahip AND k.sahip = (SELECT hesap_id FROM kisi WHERE sahip = ?1 AND durum = 'etkin' AND iliski = 'es' AND karsi_kaldirdi = 0)
  AND k.hedef_id NOT IN (SELECT hedef_id FROM kisi WHERE sahip = ?1 AND durum = 'etkin')`;

/** kisi satırının karşısındaki hesabın, satırın sahibine giden etkin kayıtları. */
const BASKA_BAG = "FROM kisi x WHERE x.sahip = kisi.hesap_id AND x.hesap_id = kisi.sahip AND x.durum = 'etkin'";

export const KISI_GET = {
  "/api/kisiler": {
    kapi: "girisli",
    async is(b, o) {
      const [kisiler, esten, foto] = await Promise.all([
        satirlar(b, o.uyeId),
        b.env.KIMLIK.prepare(`SELECT k.hedef_id AS hedefId, k.ad, k.iliski ${ESTEN} ORDER BY k.rowid`).bind(o.uyeId).all<{ hedefId: string; ad: string; iliski: Iliski }>(),
        // İki yönde de etkin olmalı: kaldıran ya da hiç eşleşmediği (ör. çocuğun üvey yakını) kişinin yüzünü kimse göremez.
        b.env.KIMLIK.prepare(
          `SELECT k.id, f.jpeg FROM kisi k JOIN foto f ON f.uye_id = k.hesap_id WHERE k.sahip = ? AND k.durum = 'etkin' AND k.karsi_kaldirdi = 0
           AND EXISTS (SELECT 1 FROM kisi x WHERE x.sahip = k.hesap_id AND x.hesap_id = k.sahip AND x.durum = 'etkin')`,
        ).bind(o.uyeId).all<{ id: string; jpeg: string }>(),
      ]);
      return { kisiler: kisiler.map((s) => kisiYap(s, b.simdi)), estenEklenebilir: esten.results, fotolar: Object.fromEntries(foto.results.map((f) => [f.id, f.jpeg])) };
    },
  },
} satisfies Partial<Uclar<GetUclari>>;

interface EslesSatiri {
  id: string;
  sahip: string;
  sahip_ad: string;
  iliski: Iliski; // sahibin gözünden
  ben: Iliski;
  kisi_id: string | null;
  karsi: string | null;
  karsi_ad: string | null;
  dogrulama_ozet: string | null;
  deneme: number;
  durum: "bekliyor" | "okutuldu" | "onaylandi" | "tamam";
}

const eslesBul = ({ env, govde, simdi }: Baglanti) =>
  env.KIMLIK.prepare("SELECT e.*, s.ad AS sahip_ad, k.ad AS karsi_ad FROM esles e JOIN uye s ON s.id = e.sahip LEFT JOIN uye k ON k.id = e.karsi WHERE e.id = ? AND e.bitis_ms > ?")
    .bind(yazi(govde.id), simdi)
    .first<EslesSatiri>();

/** Okutulan jeton ya da elle yazılan kısa kod, kullanılmamış ve başkasının. ?1-?4 */
const KODLA = "(jeton_ozet = ?1 OR kisa_ozet = ?2) AND durum = 'bekliyor' AND bitis_ms > ?3 AND sahip <> ?4";
const kodla = async ({ govde, simdi }: Baglanti, o: Oturum) => [await ozet(yazi(govde.kod)), await ozet(kodSadele(yazi(govde.kod))), simdi, o.uyeId] as const;

const ayniRol = (a: Iliski, b: Iliski) => a === b || (cocuk(a) && cocuk(b));

/** Bir tarafın listesine diğeri bu rollerle girebilir mi? Yarış olursa benzersiz dizinler bütün işlemi geri çevirir. */
function tarafUygun(liste: KisiSatiri[], karsi: string, iliski: Iliski, ben: Iliski, yerId?: string) {
  const mevcut = liste.filter((k) => k.hesap_id === karsi);
  if (mevcut.some((k) => !ayniRol(k.iliski, iliski) || !ayniRol(k.ben, ben))) throw hata("gecersiz"); // ilişki değiştirmek için önce kaldırılır
  if (iliski === "es" && liste.some((k) => k.iliski === "es" && k.hesap_id !== karsi && k.id !== yerId)) throw hata("gecersiz");
  if (!mevcut.length && !yerId && liste.length >= EN_COK_KISI) throw hata("sinir");
}

export const KISI_POST = {
  "/api/kisi/ileride": {
    kapi: "girisli",
    async is(b, o) {
      const { ad: hamAd, iliski, ben, dogumTarihi } = b.govde;
      const ad = adOku(hamAd);
      if (!ad || !iliskiUygun(iliski, ben)) throw hata("gecersiz");
      const s = await b.env.KIMLIK.prepare(
        `INSERT INTO kisi (id, sahip, kayit_sahibi, hedef_id, ad, iliski, ben, dogum_tarihi) SELECT ?1, ?2, ?2, ?3, ?4, ?5, ?6, ?7
         WHERE (SELECT count(*) FROM kisi WHERE sahip = ?2 AND durum = 'etkin') < ${EN_COK_KISI} ON CONFLICT DO NOTHING RETURNING *`,
      )
        .bind(crypto.randomUUID(), o.uyeId, yeniYerKimligi(), ad, iliski, ben, dogumOku(dogumTarihi))
        .first<KisiSatiri>();
      return eklendi(b, o, s);
    },
  },
  "/api/kisi/esten-ekle": {
    kapi: "girisli",
    async is(b, o) {
      const { hedefId, ben } = b.govde;
      if (!iliskiUygun("cocuk", ben)) throw hata("gecersiz"); // anne ya da baba
      const s = await b.env.KIMLIK.prepare(
        `INSERT INTO kisi (id, sahip, kayit_sahibi, hedef_id, ad, iliski, ben, dogum_tarihi) SELECT ?2, ?1, k.kayit_sahibi, k.hedef_id, k.ad, k.iliski, ?3, k.dogum_tarihi ${ESTEN}
         AND k.hedef_id = ?4 AND (SELECT count(*) FROM kisi WHERE sahip = ?1 AND durum = 'etkin') < ${EN_COK_KISI} ON CONFLICT DO NOTHING RETURNING *`,
      )
        .bind(o.uyeId, crypto.randomUUID(), ben, yazi(hedefId))
        .first<KisiSatiri>();
      return eklendi(b, o, s);
    },
  },
  "/api/kisi/duzenle": {
    kapi: "girisli",
    async is(b, o) {
      const ad = adOku(b.govde.ad);
      if (!ad) throw hata("gecersiz");
      const dogum = dogumOku(b.govde.dogumTarihi);
      const k = await kisiBul(b, o);
      await b.env.KIMLIK.prepare("UPDATE kisi SET ad = ?, dogum_tarihi = ? WHERE id = ?").bind(ad, dogum, k.id).run();
      return TAMAM;
    },
  },
  "/api/kisi/kaldir": {
    kapi: "taze",
    async is(b, o) {
      const k = await kisiBul(b, o);
      if (k.bagli_ms === null && yerMi(k.hedef_id)) {
        // Yazılmış mektubu olan yer kaybolursa çocuk o mektuplara hiç bağlanamaz.
        const { bekleyenler, mektuplar } = await b.env.KASA.listele(o.uyeId);
        if ([...bekleyenler, ...mektuplar].some((m) => m.okurlar?.some((x) => x.kimlik === k.hedef_id))) throw hata("gecersiz");
      }
      // Yeri ilk açan bıraktı: bağlama hakkı onu listesinde tutan eşine, eş yoksa tek kişiye geçer; yoksa çocuğu ileride kimse bağlayamaz.
      // Eski eşler birden çoksa hiçbiri ötekinin mektubunu açtırabilecek bir hesap bağlayamasın: kayıt kaldırılmaz.
      const { results: tutanlar } = await b.env.KIMLIK.prepare(
        `SELECT y.sahip, EXISTS (SELECT 1 FROM kisi e WHERE e.sahip = ?2 AND e.hesap_id = y.sahip AND e.iliski = 'es' AND e.durum = 'etkin' AND e.karsi_kaldirdi = 0) AS es
         FROM kisi y WHERE y.hedef_id = ?1 AND y.kayit_sahibi = ?2 AND y.sahip <> ?2 AND y.durum = 'etkin' AND y.bagli_ms IS NULL`,
      ).bind(k.hedef_id, o.uyeId).all<{ sahip: string; es: number }>();
      const varis = tutanlar.find((t) => t.es) ?? tutanlar[0];
      if (varis && !varis.es && tutanlar.length > 1) throw hata("gecersiz");
      // Geri alma hakkı da kayıtla gider: önce o kullanılmalı.
      const giden = (await satirlar(b, o.uyeId)).filter((s) => s.id === k.id || (k.hesap_id && s.hesap_id === k.hesap_id));
      if (giden.some((s) => kisiYap(s, b.simdi).bagGeriAlinabilir)) throw hata("gecersiz");
      // Aynı hesaba giden ikinci bir kayıt varsa (yer + doğrudan) o da kalkar: kaldırılan kişiye yazılamamalı.
      // Karşı taraftaki, bağı hâlâ geri alınabilen yer kaydı yalnızca geri alma için kalır: yanlış bağlanan kişi onu engelleyemesin.
      await b.env.KIMLIK.batch([
        b.env.KIMLIK.prepare("UPDATE kisi SET karsi_kaldirdi = 1 WHERE durum = 'etkin' AND sahip = ? AND hesap_id = ? AND bagli_ms > ?").bind(k.hesap_id, o.uyeId, b.simdi - GERI_ALMA),
        b.env.KIMLIK.prepare(
          "UPDATE kisi SET durum = 'kaldirildi' WHERE durum = 'etkin' AND (id = ?1 OR (sahip = ?2 AND hesap_id = ?3) OR (sahip = ?3 AND hesap_id = ?2 AND karsi_kaldirdi = 0))",
        ).bind(k.id, o.uyeId, k.hesap_id),
        ...(varis ? [b.env.KIMLIK.prepare("UPDATE kisi SET kayit_sahibi = ?1 WHERE hedef_id = ?2 AND kayit_sahibi = ?3 AND durum = 'etkin'").bind(varis.sahip, k.hedef_id, o.uyeId)] : []),
      ]);
      return TAMAM;
    },
  },
  "/api/kisi/bag-geri-al": {
    kapi: "taze",
    async is(b, o) {
      const { env } = b;
      const { hedef_id: yer, yetkili, ...k } = await kisiBul(b, o);
      if (!yetkili) throw hata("bulunamadi");
      const eski = k.hesap_id ?? k.geri_alinan;
      // Önce web: bu andan sonra hiçbir giriş bağı kasaya yeniden yazamaz. Yarıda kalırsa kayıt bağlı görünür, istek yinelenir.
      await env.KIMLIK.prepare("UPDATE kisi SET geri_alinan = hesap_id, hesap_id = NULL WHERE hedef_id = ? AND hesap_id IS NOT NULL").bind(yer).run();
      let { tamam } = await env.KASA.yerBagGeriAl(yer);
      if (!tamam && eski) {
        // "Hayır" üç anlama gelir: süre doldu, önceki deneme zaten sildi, kasa hata verdi. yerBagla ayırır; bağ yoksa kurar, hemen ardından silinir.
        if (!(await env.KASA.yerBagla(yer, eski)).tamam) throw hata("sunucu", 503);
        ({ tamam } = await env.KASA.yerBagGeriAl(yer));
      }
      if (!tamam) {
        await env.KIMLIK.prepare("UPDATE kisi SET hesap_id = geri_alinan, geri_alinan = NULL WHERE hedef_id = ? AND geri_alinan IS NOT NULL").bind(yer).run();
        throw hata("gecersiz");
      }
      await env.KIMLIK.batch([
        // Yanlış kişinin kendine seçtiği "kız"/"oğul" kayıtta kalmasın.
        env.KIMLIK.prepare(`UPDATE kisi SET geri_alinan = NULL, bagli_ms = NULL, karsi_kaldirdi = 0, iliski = CASE WHEN iliski IN ${COCUK} THEN 'cocuk' ELSE iliski END WHERE hedef_id = ?`).bind(yer),
        // Karşı satır, sahibi o hesaba başka bir etkin kayıtla bağlıysa ona devredilir; değilse kalkar.
        env.KIMLIK.prepare(`UPDATE kisi SET bag_yeri = (SELECT nullif(x.hedef_id, x.hesap_id) ${BASKA_BAG} LIMIT 1) WHERE bag_yeri = ? AND EXISTS (SELECT 1 ${BASKA_BAG})`).bind(yer),
        env.KIMLIK.prepare("UPDATE kisi SET durum = 'kaldirildi' WHERE bag_yeri = ?").bind(yer),
      ]);
      return TAMAM;
    },
  },

  "/api/esles/olustur": {
    kapi: "taze",
    async is(b, o) {
      const { env, simdi } = b;
      const { iliski, ben, kisiId } = b.govde;
      if (!iliskiUygun(iliski, ben) || (kisiId !== null && typeof kisiId !== "string")) throw hata("gecersiz");
      if (kisiId !== null) {
        const yer = await env.KIMLIK.prepare(`SELECT 1 FROM kisi k WHERE k.id = ? AND k.sahip = ? AND k.iliski = ? AND k.ben = ? AND k.bagli_ms IS NULL AND k.durum = 'etkin' AND ${yetkili("k.sahip")}`).bind(kisiId, o.uyeId, iliski, ben).first();
        if (!yer) throw hata("gecersiz");
      }
      const [id, jeton, kisaKod, bitisMs] = [crypto.randomUUID(), yeniJeton(), yeniKod(2, 4), simdi + ESLES_OMRU];
      await env.KIMLIK.batch([
        env.KIMLIK.prepare("DELETE FROM esles WHERE bitis_ms <= ? OR (sahip = ? AND durum <> 'tamam')").bind(simdi, o.uyeId),
        env.KIMLIK.prepare("INSERT INTO esles (id, jeton_ozet, kisa_ozet, sahip, iliski, ben, kisi_id, bitis_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(
          id,
          await ozet(jeton),
          await ozet(kodSadele(kisaKod)),
          o.uyeId,
          iliski,
          ben,
          kisiId,
          bitisMs,
        ),
      ]);
      return { id, jeton, kisaKod, bitisMs };
    },
  },
  "/api/esles/bak": {
    kapi: "girisli",
    async is(b, o) {
      const e = await b.env.KIMLIK.prepare(`SELECT iliski, ben, kisi_id, (SELECT ad FROM uye WHERE id = sahip) AS sahip_ad FROM esles WHERE ${KODLA}`)
        .bind(...(await kodla(b, o)))
        .first<EslesSatiri>();
      if (!e) throw hata("gecersiz");
      return { sahipAd: e.sahip_ad, iliski: e.ben, ben: e.iliski, ilerideKaydi: e.kisi_id !== null };
    },
  },
  "/api/esles/kabul": {
    kapi: "taze",
    async is(b, o) {
      const kod = altiHane();
      const ben = b.govde.ben ?? null;
      if (ben !== null && ben !== "kiz" && ben !== "ogul") throw hata("gecersiz");
      const e = await b.env.KIMLIK.prepare(
        `UPDATE esles SET durum = 'okutuldu', karsi = ?4, bitis_ms = ?5, dogrulama_ozet = ?6, iliski = coalesce(?7, iliski)
         WHERE ${KODLA} AND (?7 IS NULL OR iliski IN ${COCUK}) RETURNING id`,
      )
        .bind(...(await kodla(b, o)), b.simdi + ONAY_OMRU, await ozet(`${o.uyeId}:${kod}`), ben)
        .first<EslesSatiri>();
      if (!e) throw hata("gecersiz");
      return { id: e.id, dogrulama: kod };
    },
  },
  "/api/esles/durum": {
    kapi: "girisli",
    async is(b, o): Promise<EslesmeDurumu> {
      const e = await eslesBul(b);
      if (!e || (o.uyeId !== e.sahip && o.uyeId !== e.karsi)) return { durum: "bitti" };
      if (e.durum === "bekliyor") return { durum: "bekliyor" };
      return { durum: e.durum === "tamam" ? "tamam" : "okutuldu", karsiAd: o.uyeId === e.sahip ? e.karsi_ad! : e.sahip_ad };
    },
  },
  "/api/esles/onayla": {
    kapi: "taze",
    async is(b, o) {
      const { env, simdi, govde, sonra } = b;
      const e = await eslesBul(b);
      if (!e || e.sahip !== o.uyeId || (e.durum !== "okutuldu" && e.durum !== "onaylandi")) throw hata("bulunamadi");
      const karsi = e.karsi!;
      const sil = () => env.KIMLIK.prepare("DELETE FROM esles WHERE id = ?").bind(e.id).run();

      const d = await env.KIMLIK.prepare("UPDATE esles SET deneme = deneme + 1 WHERE id = ? AND deneme < ? RETURNING deneme").bind(e.id, EN_COK_DENEME).first<{ deneme: number }>();
      if (!d) throw hata("gecersiz");
      if (e.dogrulama_ozet !== (await ozet(`${karsi}:${yazi(govde.dogrulama).replace(/\s/g, "")}`))) {
        if (d.deneme >= EN_COK_DENEME) await sil();
        throw hata("gecersiz");
      }
      await env.KIMLIK.prepare("UPDATE esles SET deneme = deneme - 1 WHERE id = ?").bind(e.id).run(); // yalnızca yanlışlar sayılır

      const [benim, onun] = await Promise.all([satirlar(b, o.uyeId), satirlar(b, karsi)]);
      const yer = e.kisi_id ? benim.find((k) => k.id === e.kisi_id) : undefined;
      if (e.kisi_id && (!yer || yer.geri_alinan || (yer.hesap_id !== null && yer.hesap_id !== karsi) || onun.some((k) => k.hedef_id === yer.hedef_id))) throw hata("gecersiz");
      tarafUygun(benim, karsi, e.iliski, e.ben, yer?.id);
      tarafUygun(onun, o.uyeId, e.ben, e.iliski);

      // Bundan sonra karşı taraf iptal edemez; aşağısı yarıda kalırsa sahip aynı isteği yineler.
      // Bağlama hakkı da bu ifadede: QR'dan sonra ayrılan eş burada elenir.
      const alindi = await env.KIMLIK.prepare(
        `UPDATE esles SET durum = 'onaylandi' WHERE id = ? AND durum IN ('okutuldu', 'onaylandi')
         AND (kisi_id IS NULL OR EXISTS (SELECT 1 FROM kisi k WHERE k.id = esles.kisi_id AND k.durum = 'etkin' AND ${yetkili("esles.sahip")})) RETURNING id`,
      )
        .bind(e.id)
        .first();
      if (!alindi) throw hata("bulunamadi");
      if (yer && !(await env.KASA.yerBagla(yer.hedef_id, karsi)).tamam) {
        await sil();
        throw hata("gecersiz");
      }
      const ekle = (sahip: string, diger: string, diger_ad: string, iliski: Iliski, ben: Iliski) =>
        env.KIMLIK.prepare(
          `INSERT INTO kisi (id, sahip, hedef_id, hesap_id, ad, iliski, ben, bag_yeri) SELECT ?1, ?2, ?3, ?3, ?4, ?5, ?6, ?7
           WHERE EXISTS (SELECT 1 FROM esles WHERE id = ?8 AND durum = 'onaylandi') AND NOT EXISTS (SELECT 1 FROM kisi WHERE sahip = ?2 AND hesap_id = ?3 AND durum = 'etkin')`,
        ).bind(crypto.randomUUID(), sahip, diger, diger_ad, iliski, ben, yer?.hedef_id ?? null, e.id);
      await env.KIMLIK.batch([
        yer
          ? env.KIMLIK.prepare("UPDATE kisi SET hesap_id = ?, bagli_ms = ? WHERE hedef_id = ? AND hesap_id IS NULL").bind(karsi, simdi, yer.hedef_id)
          : ekle(o.uyeId, karsi, e.karsi_ad!, e.iliski, e.ben),
        ekle(karsi, o.uyeId, e.sahip_ad, e.ben, e.iliski),
        // Kaldırmıştı ama yeniden eşleşti: duran kayıt yine yazılabilir.
        env.KIMLIK.prepare("UPDATE kisi SET karsi_kaldirdi = 0 WHERE (sahip = ?1 AND hesap_id = ?2) OR (sahip = ?2 AND hesap_id = ?1)").bind(o.uyeId, karsi),
        // Çocuk "kız"/"oğul" seçtiyse önceden var olan satırlar da buna uyar.
        ...(e.iliski === "kiz" || e.iliski === "ogul"
          ? [
              env.KIMLIK.prepare(`UPDATE kisi SET iliski = ? WHERE hesap_id = ? AND (sahip = ? OR hedef_id = ?) AND durum = 'etkin' AND iliski IN ${COCUK}`).bind(e.iliski, karsi, o.uyeId, yer?.hedef_id ?? null),
              env.KIMLIK.prepare(`UPDATE kisi SET ben = ? WHERE sahip = ? AND hesap_id = ? AND durum = 'etkin' AND ben IN ${COCUK}`).bind(e.iliski, karsi, o.uyeId),
            ]
          : []),
        env.KIMLIK.prepare("UPDATE esles SET durum = 'tamam', bitis_ms = ? WHERE id = ?").bind(simdi + ONAY_OMRU, e.id), // karşı ekran sonucu görebilsin
      ]);
      if (yer)
        sonra(async () => {
          const { results } = await env.KIMLIK.prepare("SELECT id, eposta FROM uye WHERE id = ?1 OR id IN (SELECT sahip FROM kisi WHERE hedef_id = ?2 AND durum = 'etkin')").bind(karsi, yer.hedef_id).all<{ id: string; eposta: string }>();
          for (const u of results) guvenlikPostasi(b, u.id, u.eposta, "bag-kuruldu");
        });
      return TAMAM;
    },
  },
  "/api/esles/iptal": {
    kapi: "girisli",
    async is({ env, govde }, o) {
      const s = await env.KIMLIK.prepare("DELETE FROM esles WHERE id = ?1 AND (sahip = ?2 OR karsi = ?2) AND durum IN ('bekliyor', 'okutuldu') RETURNING id").bind(yazi(govde.id), o.uyeId).first();
      if (!s) throw hata("bulunamadi");
      return TAMAM;
    },
  },
} satisfies Partial<Uclar<PostUclari>>;

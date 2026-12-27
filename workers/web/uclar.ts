// Bütün uçlar. Tipler sözleşmedeki listenin eksiksiz olmasını zorlar.
import type { GetUclari, PostUclari } from "../../shared/api.ts";
import { type Zarf, zarfOku } from "../../shared/bicim.ts";
import { okurlarUygun } from "../../shared/iliski.ts";
import type { GonderSonucu } from "../../shared/rpc.ts";
import { type Baglanti, hata, type Oturum, TAMAM, type Uclar, yazi } from "./http.ts";
import { KIMLIK_UCLARI, onaySayisi } from "./kimlik.ts";
import { yazilabilirKisiler, KISI_GET, KISI_POST } from "./kisi.ts";

/** Kasa kişileri bilmez: okur listesinin yazanın etkin kişilerinden kurulduğunu yalnızca burası denetleyebilir. */
async function zarfDenetle(b: Baglanti, o: Oturum): Promise<Zarf> {
  const z = zarfOku(b.govde.zarf);
  if (!z || z.yazanId !== o.uyeId || z.yazanAd !== o.ad || !okurlarUygun(z.okurlar, await yazilabilirKisiler(b, o.uyeId))) throw hata("gecersiz");
  return z;
}

function gonderildi(s: GonderSonucu): { muhurMs: number } {
  if (s.tamam) return { muhurMs: s.muhurMs };
  throw s.hata === "tekrar-dene" ? hata("sunucu", 503) : hata(s.hata);
}

function varsa<T extends { tamam: boolean }>(s: T): Omit<Extract<T, { tamam: true }>, "tamam"> {
  if (!s.tamam) throw hata("bulunamadi");
  const { tamam: _, ...kalan } = s as Extract<T, { tamam: true }>;
  return kalan;
}

export const POST: Uclar<PostUclari> = {
  ...KIMLIK_UCLARI,
  ...KISI_POST,
  "/api/mektup/gonder": { kapi: "girisli", is: async (b, o) => gonderildi(await b.env.KASA.gonder(o.uyeId, await zarfDenetle(b, o))) },
  "/api/mektup/ac": { kapi: "girisli", is: async ({ env, govde }, o) => varsa(await env.KASA.ac(o.uyeId, yazi(govde.mektupId))) },
  "/api/mektup/bekleyen/getir": { kapi: "taze", is: async ({ env, govde }, o) => varsa(await env.KASA.bekleyeniGetir(o.uyeId, yazi(govde.mektupId))) },
  "/api/mektup/bekleyen/degistir": { kapi: "taze", is: async (b, o) => gonderildi(await b.env.KASA.bekleyeniDegistir(o.uyeId, await zarfDenetle(b, o))) },
  "/api/mektup/bekleyen/vazgec": {
    kapi: "taze",
    async is({ env, govde }, o) {
      if (!(await env.KASA.bekleyendenVazgec(o.uyeId, yazi(govde.mektupId))).tamam) throw hata("bulunamadi");
      return TAMAM;
    },
  },
  "/api/bildirim/push-ekle": {
    kapi: "girisli",
    async is({ env, govde }, o) {
      if (!(await env.BILDIRIM.pushEkle(o.uyeId, govde.abonelik)).tamam) throw hata("gecersiz");
      return TAMAM;
    },
  },
  "/api/bildirim/dene": { kapi: "girisli", is: ({ env }, o) => env.BILDIRIM.denemeBildirimi(o.uyeId) },
  "/api/bildirim/push-sil": {
    kapi: "girisli",
    async is({ env, govde }, o) {
      await env.BILDIRIM.pushSil(o.uyeId, govde.endpoint);
      return TAMAM;
    },
  },
};

export const GET: Uclar<GetUclari> = {
  "/api/durum": {
    kapi: "acik",
    async is({ istek, env, simdi }, o) {
      if (!o?.onayli) return { girisli: false, onaySayisi: o && (await onaySayisi(istek, o)), botAnahtari: env.TURNSTILE_ACIK || null };
      const [vt, kasa] = await Promise.all([
        env.KIMLIK.batch<any>([
          env.KIMLIK.prepare("SELECT id, ad, olusturma_ms AS olusturma FROM gecis WHERE uye_id = ? ORDER BY olusturma_ms").bind(o.uyeId),
          env.KIMLIK.prepare("SELECT count(*) AS n FROM kurtarma_kodu WHERE uye_id = ?").bind(o.uyeId),
          env.KIMLIK.prepare(
            `SELECT 1 FROM kurtarma_istegi WHERE uye_id = ?1 AND bitis_ms > ?2
             UNION ALL SELECT 1 FROM eposta_kodu WHERE amac = 'authenticator' AND dogrulandi = 1 AND eposta = ?3 AND bitis_ms > ?2 LIMIT 1`,
          ).bind(o.uyeId, simdi, o.eposta),
          env.KIMLIK.prepare("SELECT id, ad, son_ms AS son, onayli FROM cihaz WHERE uye_id = ? AND (onayli = 1 OR son_ms > ?) ORDER BY onayli, son_ms DESC").bind(o.uyeId, simdi - 3_600_000),
          env.KIMLIK.prepare("SELECT 1 FROM authenticator WHERE uye_id = ? AND sir IS NOT NULL").bind(o.uyeId),
        ]),
        env.KASA.acikAnahtar(),
      ]);
      return {
        girisli: true,
        botAnahtari: env.TURNSTILE_ACIK || null,
        ben: { id: o.uyeId, ad: o.ad, eposta: o.eposta },
        gecisler: vt[0]!.results,
        cihazlar: vt[3]!.results.map((c) => ({ id: c.id, ad: c.ad, son: c.son, onayli: c.onayli === 1, bu: c.id === o.cihazId })),
        authenticator: vt[4]!.results.length > 0,
        kalanKod: vt[1]!.results[0].n,
        kurtarmaylaGirdi: o.kurtarma,
        kurtarmaBekliyor: vt[2]!.results.length > 0,
        kasa: { kasaAcik: kasa.kasaAcik, bugun: kasa.bugun },
      };
    },
  },
  "/api/profil": { kapi: "girisli", is: async ({ env }, o) => ({ foto: await env.KIMLIK.prepare("SELECT jpeg FROM foto WHERE uye_id = ?").bind(o.uyeId).first<string>("jpeg") }) },
  ...KISI_GET,
  "/api/mektup/listele": { kapi: "girisli", is: ({ env }, o) => env.KASA.listele(o.uyeId) },
  "/api/bildirim": { kapi: "girisli", is: ({ env }, o) => env.BILDIRIM.durum(o.uyeId) },
};

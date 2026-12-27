import assert from "node:assert/strict";
import { createHmac, hkdfSync, randomUUID } from "node:crypto";
import { registerHooks } from "node:module";
import { after, test } from "node:test";
import { BEKLEME_MS, EN_UZUN_METIN, type Icerik, type Okur, type Zarf, yeniYerKimligi, zarfOku } from "../../shared/bicim.ts";
import { anahtarNo, kagidaYaz, kagittanOku, zarfAc, zarfla } from "../../shared/kripto.ts";
import type { KasaRpc } from "../../shared/rpc.ts";
import { denemeAnahtari, kur } from "../../tools/duzenek.ts";
import { damgala } from "./damga.ts";
import type { KasaEnv } from "./ortam.ts";

// Kasanın kodu Node'da da yüklenir ki bozuk bir R2 ya da ayrı bir saatle çağrılabilsin. Verisi yine gerçek (yerel) D1 ve R2'dir.
registerHooks({
  resolve: (ad, baglam, sonraki) =>
    ad === "cloudflare:workers"
      ? { url: "data:text/javascript,export class WorkerEntrypoint { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }", shortCircuit: true }
      : sonraki(ad, baglam),
});

const d = await kur();
after(() => d.kapat());
const { ortam } = await import("./ortam.ts");
await import("./index.deneme.ts");
const { KasaKapisi, muhurleriBas } = await import("./kasa.ts");
const denemeSaati = ortam.simdi;
ortam.simdi = async (env) => (env as { saat?: number }).saat ?? denemeSaati(env);

// Düzenek yanıtları vekil nesne olarak verir, karşılaştırmak için düz nesneye çevrilir.
const KASA = new Proxy({} as KasaRpc, {
  get: (_, ad) => async (...a: unknown[]) => JSON.parse(JSON.stringify(await (d.webEnv.KASA as any)[ad](...a))),
});
const { MEKTUPLAR: db, YEDEK } = d.kasaEnv;
const { kasaAcik } = await KASA.acikAnahtar();
const T = Date.parse("2026-12-25T12:00:00+03:00");
const SAAT = 3_600_000;
const KAPALI = { tamam: false };
const GECERSIZ = { tamam: false, hata: "gecersiz" };

const saat = (ms: number) => d.saat(new Date(ms).toISOString());
const kimlik = () => randomUUID() as string;
const okurlar = (yazanId: string, ...digerleri: Okur[]): Okur[] =>
  [{ kimlik: yazanId, yazan: "kendim" as const, bildir: false }, ...digerleri].sort((a, b) => (a.kimlik < b.kimlik ? -1 : 1));
const kiziOku = (kimlik: string): Okur => ({ kimlik, yazan: "baba", bildir: true });
type Istek = Partial<Omit<Zarf, "v">> & { icerik?: Icerik };
const yaz = ({ icerik = { metin: "Merhaba", imza: "Baban" }, kasaAcik: acik = kasaAcik, ...b }: Istek = {}) => {
  const yazanId = b.yazanId ?? kimlik();
  return zarfla({ mektupId: kimlik(), yazanId, yazanAd: "Ümit", acilis: "2044-06-15", yazilis: "2026-12-25", okurlar: okurlar(yazanId), ...b }, icerik, acik);
};
/** T anında gönderir, 5 saat sonra mühürler. */
async function muhurlu(b: Istek = {}): Promise<Zarf> {
  const z = await yaz(b);
  await saat(T);
  assert.deepEqual(await KASA.gonder(z.yazanId, z), { tamam: true, muhurMs: T + BEKLEME_MS });
  await saat(T + BEKLEME_MS);
  await d.cron();
  assert.ok(await satir("mektup", z), "mühürlendi");
  return z;
}
const satir = (tablo: "bekleyen" | "mektup", z: Zarf) => db.prepare(`SELECT * FROM ${tablo} WHERE yazan_id = ? AND id = ?`).bind(z.yazanId, z.mektupId).first<Record<string, any>>();
const yedekAdi = (z: Zarf) => `mektuplar/${z.yazanId}/${z.mektupId}.json`;
const yedek = async (z: Zarf) => {
  const y = await YEDEK.get(yedekAdi(z));
  return y && zarfOku(JSON.parse(await y.text()));
};
/** Tetikleyiciler yokken çalıştırır, sonra geri kurar. */
async function tetikleyicisiz(is: () => Promise<unknown>) {
  const { results } = await db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger'").all<{ name: string; sql: string }>();
  assert.ok(results.length >= 13);
  await db.batch(results.map((t) => db.prepare(`DROP TRIGGER ${t.name}`)));
  try {
    await is();
  } finally {
    await db.batch(results.map((t) => db.prepare(t.sql)));
  }
}
const uyarilar = async () => (await d.posta()).filter((p) => p.kime === d.kasaEnv.ISLETEN_EPOSTA && p.konu.includes("sorun"));
const bozukR2 = (): KasaEnv => {
  const hata = async () => {
    throw new Error("R2 yok");
  };
  return { ...d.kasaEnv, YEDEK: { put: hata, get: hata } as unknown as R2Bucket };
};

test("yaşam döngüsü: bekleyen, kilitli, gününden 1 saniye önce kapalı, gün başında açık", async () => {
  const kizi = kimlik();
  const yabanci = kimlik();
  const yazanId = kimlik();
  const z = await yaz({ yazanId, okurlar: okurlar(yazanId, kiziOku(kizi)) });
  await saat(T);
  assert.deepEqual(await KASA.gonder(yazanId, z), { tamam: true, muhurMs: T + BEKLEME_MS });
  assert.deepEqual(await KASA.listele(yazanId), {
    bugun: "2026-12-25",
    simdi: T,
    bekleyenler: [{ mektupId: z.mektupId, acilis: z.acilis, okurlar: z.okurlar, muhurMs: T + BEKLEME_MS }],
    mektuplar: [],
  });
  const bosMu = async (uye: string) => {
    const l = await KASA.listele(uye);
    assert.deepEqual([l.bekleyenler, l.mektuplar], [[], []]);
  };
  await bosMu(kizi);
  // Süre doldu ama mühür turu henüz çalışmadı: okur hâlâ görmez, yazan kilitli görür.
  await saat(T + BEKLEME_MS);
  await bosMu(kizi);
  const zarfi = { mektupId: z.mektupId, durum: "kilitli", acilis: z.acilis, yazilis: z.yazilis, yazanAd: "Ümit" };
  assert.deepEqual((await KASA.listele(yazanId)).mektuplar, [{ ...zarfi, yazan: "kendim", okurlar: z.okurlar }]);
  await d.cron();
  // Dönen alanlar tam olarak bunlar: uzunluk, şifre, okur listesi yok.
  assert.deepEqual((await KASA.listele(kizi)).mektuplar, [{ ...zarfi, yazan: "baba", okurlar: null }]);
  assert.deepEqual((await KASA.listele(yazanId)).mektuplar, [{ ...zarfi, yazan: "kendim", okurlar: z.okurlar }]);
  await bosMu(yabanci);

  await d.saat("2044-06-14T23:59:59+03:00");
  for (const uye of [kizi, yazanId, yabanci]) assert.deepEqual(await KASA.ac(uye, z.mektupId), KAPALI);
  await d.saat("2044-06-15T00:00:00+03:00");
  await bosMu(yabanci);
  assert.deepEqual(await KASA.ac(yabanci, z.mektupId), KAPALI);
  assert.equal((await KASA.listele(kizi)).mektuplar[0]!.durum, "acilabilir");
  const acik = { tamam: true, icerik: { metin: "Merhaba", imza: "Baban" }, acilis: z.acilis, yazilis: z.yazilis, yazanAd: "Ümit" };
  assert.deepEqual(await KASA.ac(kizi, z.mektupId), { ...acik, yazan: "baba" });
  assert.equal((await KASA.listele(kizi)).mektuplar[0]!.durum, "acildi");
  assert.equal((await KASA.listele(yazanId)).mektuplar[0]!.durum, "acilabilir", "başkasının açması yazanı etkilemez");
  // İkinci açış ilk açılış anını değiştirmez.
  await d.saat("2044-07-01T00:00:00+03:00");
  assert.deepEqual(await KASA.ac(kizi, z.mektupId), { ...acik, yazan: "baba" });
  assert.deepEqual(await KASA.ac(yazanId, z.mektupId), { ...acik, yazan: "kendim" });
  const okuma = await db.prepare("SELECT ms FROM acildi WHERE mektup_id = ? AND uye_id = ?").bind(z.mektupId, kizi).first("ms");
  assert.equal(okuma, Date.parse("2044-06-15T00:00:00+03:00"));
});

test("4:59:59'da getirilir, değişir, vazgeçilir; 5:00:00'da cron çalışmamışken bile hiçbiri olmaz", async () => {
  await saat(T);
  const yazanId = kimlik();
  const [a, b, c] = [await yaz({ yazanId }), await yaz({ yazanId }), await yaz({ yazanId })];
  for (const z of [a, b, c]) assert.ok((await KASA.gonder(yazanId, z)).tamam);
  const muhurMs = T + BEKLEME_MS;
  const yeni = await yaz({ ...a, icerik: { metin: "Düzeltildi", imza: "" }, acilis: "2045-01-01", okurlar: okurlar(yazanId, kiziOku(kimlik())) });

  await saat(muhurMs - 1000);
  assert.deepEqual(await KASA.bekleyeniDegistir(yazanId, yeni), { tamam: true, muhurMs }, "süre uzamadı");
  assert.deepEqual(await KASA.bekleyeniGetir(yazanId, a.mektupId), {
    tamam: true, icerik: { metin: "Düzeltildi", imza: "" }, acilis: "2045-01-01", yazilis: a.yazilis, okurlar: yeni.okurlar, muhurMs,
  });
  assert.deepEqual(await KASA.bekleyeniGetir(kimlik(), a.mektupId), KAPALI, "başkası getiremez");
  assert.deepEqual(await KASA.bekleyendenVazgec(kimlik(), b.mektupId), KAPALI, "başkası vazgeçemez");
  assert.deepEqual(await KASA.ac(yazanId, a.mektupId), KAPALI);
  assert.deepEqual(await KASA.bekleyendenVazgec(yazanId, b.mektupId), { tamam: true });
  assert.deepEqual(await KASA.bekleyendenVazgec(yazanId, b.mektupId), KAPALI);

  await saat(muhurMs);
  assert.deepEqual(await KASA.bekleyeniGetir(yazanId, c.mektupId), KAPALI);
  assert.deepEqual(await KASA.bekleyeniDegistir(yazanId, await yaz({ ...c })), GECERSIZ);
  assert.deepEqual(await KASA.bekleyendenVazgec(yazanId, c.mektupId), KAPALI);
  const l = await KASA.listele(yazanId);
  assert.deepEqual(l.bekleyenler, []);
  assert.deepEqual(l.mektuplar.map((m) => m.durum), ["kilitli", "kilitli"]);

  await d.cron();
  assert.deepEqual(await yedek(a), yeni, "yedekte son hâli var");
  for (const tablo of ["bekleyen", "mektup"] as const) assert.equal(await satir(tablo, b), null, "vazgeçilenden iz yok");
  assert.equal(await yedek(b), null);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM okur WHERE mektup_id = ?").bind(b.mektupId).first("n"), 0);
});

test("değiştirme de denetlenir: yazılış günü, mühürden önceki açılış, yok olan mektup", async () => {
  await saat(T);
  const z = await yaz();
  await KASA.gonder(z.yazanId, z);
  for (const fark of [{ yazilis: "2026-12-24" }, { acilis: "2026-12-25" }, { mektupId: kimlik() }]) assert.deepEqual(await KASA.bekleyeniDegistir(z.yazanId, await yaz({ ...z, ...fark })), GECERSIZ);
  assert.deepEqual(await KASA.bekleyeniDegistir(kimlik(), z), GECERSIZ);
  assert.equal((await satir("bekleyen", z))!.sifre, z.sifre);
});

test("yarış: mühür ile düzenleme aynı anda, yedek = kayıt = dönen sonuç", async (t) => {
  const muhurMs = T + BEKLEME_MS;
  const sayi = { duzenlendi: 0, muhurlendi: 0 };
  for (let i = 0; i < 15; i++) {
    await saat(T);
    const eski = await yaz();
    const yeni = await yaz({ ...eski, icerik: { metin: "yeni", imza: "" }, acilis: "2050-01-01" });
    await KASA.gonder(eski.yazanId, eski);
    await saat(muhurMs - 1); // düzenlemenin saati sınırdan önce, mührünki tam sınırda
    const basla = (ms: number, is: () => Promise<any>) => new Promise((r) => setTimeout(r, ms)).then(is);
    const [sonuc] = await Promise.all([
      basla(i % 4, () => KASA.bekleyeniDegistir(eski.yazanId, yeni)),
      basla(i % 5, () => muhurleriBas({ ...d.kasaEnv, saat: muhurMs } as KasaEnv)),
    ]);
    const beklenen = sonuc.tamam ? yeni : eski;
    if (!sonuc.tamam) assert.deepEqual(sonuc, GECERSIZ);
    sayi[sonuc.tamam ? "duzenlendi" : "muhurlendi"]++;
    assert.deepEqual(await yedek(eski), beklenen);
    const m = (await satir("mektup", eski))!;
    assert.deepEqual([m.sifre, m.iv, m.epk, m.acilis], [beklenen.sifre, beklenen.iv, beklenen.epk, beklenen.acilis]);
    assert.equal(await satir("bekleyen", eski), null);
  }
  t.diagnostic(JSON.stringify(sayi));
});

test("yarış: düzenleme ve vazgeçme tam yedek yazılırken gelirse reddedilir", async () => {
  await saat(T);
  const eski = await yaz();
  await KASA.gonder(eski.yazanId, eski);
  await saat(T + BEKLEME_MS - 1);
  const yanitlar: unknown[] = [];
  const araya: KasaEnv = {
    ...d.kasaEnv,
    saat: T + BEKLEME_MS,
    YEDEK: {
      get: (ad: string) => YEDEK.get(ad),
      put: async (ad: string, govde: string) => {
        yanitlar.push(await KASA.bekleyeniDegistir(eski.yazanId, await yaz({ ...eski })), await KASA.bekleyendenVazgec(eski.yazanId, eski.mektupId), await KASA.bekleyeniGetir(eski.yazanId, eski.mektupId));
        return YEDEK.put(ad, govde);
      },
    } as unknown as R2Bucket,
  } as KasaEnv;
  await muhurleriBas(araya);
  assert.deepEqual(yanitlar, [GECERSIZ, KAPALI, KAPALI]);
  assert.deepEqual(await yedek(eski), eski);
  assert.equal((await satir("mektup", eski))!.sifre, eski.sifre);
});

test("iki mühür turu aynı anda: tek mektup, tek yedek, uyarı yok", async () => {
  await saat(T);
  const yazanId = kimlik();
  const zarflar = await Promise.all(Array.from({ length: 10 }, () => yaz({ yazanId, okurlar: okurlar(yazanId, kiziOku(kimlik())) })));
  for (const z of zarflar) await KASA.gonder(yazanId, z);
  await saat(T + BEKLEME_MS);
  await Promise.all([d.cron(), d.cron(), muhurleriBas(d.kasaEnv)]);
  const say = (tablo: string) => db.prepare(`SELECT count(*) AS n FROM ${tablo} WHERE yazan_id = ?`).bind(yazanId).first("n");
  assert.deepEqual([await say("bekleyen"), await say("mektup"), await say("okur")], [0, 10, 20]);
  assert.equal((await YEDEK.list({ prefix: `mektuplar/${yazanId}/` })).objects.length, 10);
  for (const z of zarflar) assert.deepEqual(await yedek(z), z);
});

test("R2 hatası: satır kaybolmaz ve düzenlenemez, 1 saatten sonra tek uyarı, R2 dönünce mühürlenir", async () => {
  await saat(T);
  const z = await yaz();
  await KASA.gonder(z.yazanId, z);
  const muhurMs = T + BEKLEME_MS;
  const once = (await uyarilar()).length;
  for (const ms of [muhurMs, muhurMs + SAAT]) {
    await saat(ms);
    await muhurleriBas(bozukR2());
    assert.equal((await satir("bekleyen", z))!.sifre, z.sifre);
    assert.equal(await satir("mektup", z), null);
  }
  assert.equal((await uyarilar()).length, once, "ilk saat uyarı yok");
  await saat(muhurMs - 1); // saat bilerek geri: işaret tek başına da yeterli olmalı
  assert.deepEqual(await KASA.bekleyeniDegistir(z.yazanId, await yaz({ ...z })), GECERSIZ);
  assert.deepEqual(await KASA.bekleyendenVazgec(z.yazanId, z.mektupId), KAPALI);
  for (const dk of [61, 76, 91]) {
    await saat(muhurMs + dk * 60_000);
    await muhurleriBas(bozukR2());
  }
  const giden = (await uyarilar()).slice(once);
  assert.equal(giden.length, 1);
  assert.match(giden[0]!.metin, /^1 mektup/);
  assert.ok(!JSON.stringify(giden).includes(z.mektupId) && !JSON.stringify(giden).includes(z.yazanId));
  await saat(muhurMs + 25 * SAAT);
  await muhurleriBas(bozukR2());
  assert.equal((await uyarilar()).length, once + 2, "ertesi gün bir kez daha");
  assert.deepEqual((await KASA.listele(z.yazanId)).mektuplar.map((m) => m.durum), ["kilitli"]);

  await d.cron();
  assert.deepEqual(await yedek(z), z);
  assert.equal((await satir("mektup", z))!.muhurlendi_ms, muhurMs);
  assert.equal(await satir("bekleyen", z), null);
});

test("uyarı e-postası gitmezse sonraki turda yeniden denenir", async () => {
  await saat(T);
  const z = await yaz();
  await KASA.gonder(z.yazanId, z);
  await saat(T + 10 * 24 * SAAT);
  const once = (await uyarilar()).length;
  await muhurleriBas({ ...bozukR2(), ISLETEN_EPOSTA: "bozuk@deneme.example" });
  assert.equal((await uyarilar()).length, once);
  await muhurleriBas(bozukR2());
  assert.equal((await uyarilar()).length, once + 1);
  await d.cron();
});

test("yedekte aynı adla başka içerik varsa üstüne yazılmaz ve mühürlenmiş sayılmaz (gerçek Worker)", async () => {
  await saat(T);
  const z = await yaz();
  await KASA.gonder(z.yazanId, z);
  await YEDEK.put(yedekAdi(z), "eski yedek");
  await saat(T + BEKLEME_MS);
  await d.cron();
  assert.equal(await (await YEDEK.get(yedekAdi(z)))!.text(), "eski yedek");
  assert.equal(await satir("mektup", z), null);
  assert.ok(await satir("bekleyen", z));
  await YEDEK.delete(yedekAdi(z));
  await d.cron();
  assert.deepEqual(await yedek(z), z);
  assert.ok(await satir("mektup", z));
});

test("D1 hatası: gönderme 'tekrar-dene' döner, mühür yedekten sonra yarım kalırsa tamamlanır, yineleme tek mektup eder", async () => {
  await saat(T);
  const z = await yaz();
  const boz = (tablo: string) => db.prepare(`CREATE TRIGGER deneme_bozuk BEFORE INSERT ON ${tablo} BEGIN SELECT RAISE(ABORT, 'deneme'); END`).run();
  const duzelt = () => db.prepare("DROP TRIGGER deneme_bozuk").run();
  await boz("bekleyen");
  assert.deepEqual(await KASA.gonder(z.yazanId, z), { tamam: false, hata: "tekrar-dene" });
  await duzelt();
  const tamam = { tamam: true, muhurMs: T + BEKLEME_MS };
  assert.deepEqual(await Promise.all([1, 2, 3].map(() => KASA.gonder(z.yazanId, z))), [tamam, tamam, tamam]);

  await saat(T + BEKLEME_MS);
  await boz("okur");
  await d.cron();
  await duzelt();
  assert.deepEqual(await yedek(z), z);
  assert.equal(await satir("mektup", z), null, "batch bütün olarak geri alındı");
  assert.ok(await satir("bekleyen", z));
  await d.cron();
  assert.ok(await satir("mektup", z));
  // Günler sonra aynı zarf yeniden gelirse: zaten kayıtlı.
  await saat(T + 10 * 24 * SAAT);
  assert.deepEqual(await KASA.gonder(z.yazanId, z), tamam);
  assert.equal((await KASA.listele(z.yazanId)).mektuplar.length, 1);
});

test("geçersiz zarflar", async () => {
  await d.saat("2026-12-25T18:59:00+03:00"); // mühür 23:59'da, yarın geçerli bir açılış günü
  const y = kimlik();
  const baska = await denemeAnahtari();
  const ham = (s: string) => Buffer.from(s, "base64url");
  const baskaAcik = Buffer.concat([Buffer.from([4]), ham(baska.x!), ham(baska.y!)]).toString("base64url");
  const saglam = await yaz({ yazanId: y });
  const kotu: Record<string, unknown> = {
    "geçmiş": await yaz({ yazanId: y, acilis: "2026-12-24" }),
    "bugün": await yaz({ yazanId: y, acilis: "2026-12-25" }),
    "100 yıldan uzak": await yaz({ yazanId: y, acilis: "2126-12-26" }),
    "eski yazılış": await yaz({ yazanId: y, yazilis: "2026-12-23" }),
    "ileri yazılış": await yaz({ yazanId: y, yazilis: "2026-12-26" }),
    "yanlış anahtar": await yaz({ yazanId: y, kasaAcik: baskaAcik }),
    "yanlış anahtarla şifreli": { ...(await yaz({ yazanId: y, kasaAcik: baskaAcik })), kasaAcik, anahtarNo: saglam.anahtarNo },
    "bozuk şifre": { ...saglam, sifre: `${saglam.sifre.slice(0, -8)}AAAAAAAA` },
    "başka tarih": { ...saglam, acilis: "2027-01-01" },
    "eklenmiş okur": { ...saglam, okurlar: okurlar(y, kiziOku(kimlik())) },
    "uzun metin": await yaz({ yazanId: y, icerik: { metin: "a".repeat(EN_UZUN_METIN + 1), imza: "" } }),
    "boş metin": await yaz({ yazanId: y, icerik: { metin: " \n ", imza: "" } }),
    "başka yazan": await yaz(),
    "kurala uymayan ad": await yaz({ yazanId: y, yazanAd: "kotu.example/giris" }),
    "uzun imza": await yaz({ yazanId: y, icerik: { metin: "a", imza: "b".repeat(61) } }),
    "zarf değil": "x",
    yok: null,
  };
  for (const [ad, z] of Object.entries(kotu)) assert.deepEqual(await KASA.gonder(y, z), GECERSIZ, ad);
  const l = await KASA.listele(y);
  assert.deepEqual([l.bekleyenler, l.mektuplar], [[], []]);
  // Sınırın geçerli tarafı
  for (const b of [{ acilis: "2026-12-26" }, { acilis: "2126-12-25" }, { yazilis: "2026-12-24" }]) assert.ok((await KASA.gonder(y, await yaz({ yazanId: y, ...b }))).tamam, JSON.stringify(b));
  // Mühür gece yarısından sonra basılacaksa "yarın" artık geç
  await d.saat("2026-12-25T19:00:00+03:00");
  assert.deepEqual(await KASA.gonder(y, await yaz({ yazanId: y, acilis: "2026-12-26" })), GECERSIZ);
});

test("ac: erken, yok, yabancı, bozuk istek aynı yanıt; mektupId bütün yazanlar arasında tek", async () => {
  const z = await muhurlu();
  const saldirgan = kimlik();
  for (const [uye, id] of [[z.yazanId, z.mektupId], [z.yazanId, kimlik()], [saldirgan, z.mektupId], [z.yazanId, {}], [undefined, z.mektupId]] as [string, string][])
    assert.deepEqual(await KASA.ac(uye, id), KAPALI);
  await saat(T);
  const bekleyen = await yaz();
  assert.ok((await KASA.gonder(bekleyen.yazanId, bekleyen)).tamam);
  for (const mektupId of [z.mektupId, bekleyen.mektupId]) assert.deepEqual(await KASA.gonder(saldirgan, await yaz({ yazanId: saldirgan, mektupId })), GECERSIZ);
  await assert.rejects(db.prepare("INSERT OR REPLACE INTO mektup SELECT 'x', id, v, yazan_ad, acilis, yazilis, anahtar_no, muhurlendi_ms, damga, kasa_acik, epk, iv, sifre FROM mektup WHERE id = ?").bind(z.mektupId).run(), /SQLITE_CONSTRAINT/, "başka yazanla REPLACE");
  assert.ok(await satir("mektup", z));
  // Aynı kimlik için iki yazan yarışırsa biri kazanır.
  const mektupId = kimlik();
  const ikisi = await Promise.all([yaz({ mektupId }), yaz({ mektupId })]);
  const sonuc = await Promise.all(ikisi.map((x) => KASA.gonder(x.yazanId, x)));
  assert.deepEqual(sonuc.map((x) => x.tamam).sort(), [false, true]);
});

test("D1'de değiştirilen hiçbir alan mektubu açmaz; eski değer dönünce açılır", async () => {
  const kizi = kimlik();
  const yazanId = kimlik();
  const z = await muhurlu({ yazanId, okurlar: okurlar(yazanId, kiziOku(kizi)) });
  const diger = await muhurlu({ yazanId, okurlar: okurlar(yazanId, kiziOku(kizi)) });
  const w = "yazan_id = ? AND id = ?";
  await d.saat("2044-06-15T00:00:00+03:00");
  const acilir = async (uye = kizi) => (await KASA.ac(uye, z.mektupId)).tamam;
  await tetikleyicisiz(async () => {
    const bozuk = Buffer.from(z.sifre, "base64url");
    bozuk[3]! ^= 1;
    const degisen = { acilis: "2030-01-01", yazilis: "2026-12-24", yazan_ad: "Umit", sifre: bozuk.toString("base64url"), epk: diger.epk, iv: diger.iv, anahtar_no: "0123456789abcdef", kasa_acik: diger.epk, damga: (await satir("mektup", diger))!.damga, muhurlendi_ms: 5 };
    for (const [sutun, deger] of Object.entries(degisen)) {
      const eski = (await satir("mektup", z))![sutun];
      const koy = (x: unknown) => db.prepare(`UPDATE mektup SET ${sutun} = ? WHERE ${w}`).bind(x, yazanId, z.mektupId).run();
      await koy(deger);
      assert.equal(await acilir(), false, sutun);
      await koy(eski);
      assert.equal(await acilir(), true, `${sutun} geri`);
    }
    // yazan_id: mektup ve okurları başka yazana taşınır
    const hirsiz = kimlik();
    const tasi = (kimden: string, kime: string) =>
      db.batch([
        db.prepare(`UPDATE mektup SET yazan_id = ? WHERE ${w}`).bind(kime, kimden, z.mektupId),
        db.prepare("UPDATE okur SET yazan_id = ?1, kimlik = iif(kimlik = ?2, ?1, kimlik) WHERE yazan_id = ?2 AND mektup_id = ?3").bind(kime, kimden, z.mektupId),
      ]);
    await tasi(yazanId, hirsiz);
    for (const uye of [hirsiz, kizi, yazanId]) assert.equal(await acilir(uye), false, "yazan_id");
    await tasi(hirsiz, yazanId);
    assert.equal(await acilir(), true);
    // okur satırları
    const okur = "yazan_id = ?1 AND mektup_id = ?2 AND kimlik = ?3";
    for (const [boz, duzelt] of [["yazan = 'anne'", "yazan = 'baba'"], ["bildir = 0", "bildir = 1"]]) {
      await db.prepare(`UPDATE okur SET ${boz} WHERE ${okur}`).bind(yazanId, z.mektupId, kizi).run();
      assert.equal(await acilir(), false, boz);
      await db.prepare(`UPDATE okur SET ${duzelt} WHERE ${okur}`).bind(yazanId, z.mektupId, kizi).run();
      assert.equal(await acilir(), true, duzelt);
    }
    await db.prepare("INSERT INTO okur (yazan_id, mektup_id, kimlik, yazan, bildir) VALUES (?, ?, ?, 'diger', 0)").bind(yazanId, z.mektupId, hirsiz).run();
    assert.equal(await acilir(hirsiz), false, "eklenen okur açamaz");
    assert.equal(await acilir(), false);
    await db.prepare(`DELETE FROM okur WHERE ${okur}`).bind(yazanId, z.mektupId, hirsiz).run();
    assert.equal(await acilir(), true);
  });
});

test("tetikleyiciler: silme, değiştirme, üstüne yazma reddedilir", async () => {
  const z = await muhurlu();
  await saat(T);
  const b = await yaz();
  await KASA.gonder(b.yazanId, b);
  const hepsi = async () => JSON.stringify([await satir("mektup", z), await satir("bekleyen", b), (await db.prepare("SELECT * FROM okur WHERE mektup_id = ?").bind(z.mektupId).all()).results]);
  const once = await hepsi();
  const reddet = (sql: string) => assert.rejects(db.prepare(sql).run(), /SQLITE_CONSTRAINT/, sql);
  const sutunlar = async (tablo: string) => (await db.prepare(`SELECT name FROM pragma_table_info('${tablo}')`).all<{ name: string }>()).results.map((s) => s.name);
  const m = `WHERE id = '${z.mektupId}'`;
  const o = `WHERE mektup_id = '${z.mektupId}'`;
  for (const s of await sutunlar("mektup")) await reddet(`UPDATE mektup SET ${s} = ${s} ${m}`);
  for (const s of await sutunlar("okur")) await reddet(`UPDATE okur SET ${s} = ${s} ${o}`);
  for (const s of ["yazan_id", "id", "gonderim_ms", "muhur_ms", "yazilis"]) await reddet(`UPDATE bekleyen SET ${s} = ${s} WHERE id = '${b.mektupId}'`);
  await reddet(`DELETE FROM mektup ${m}`);
  await reddet("DELETE FROM mektup");
  await reddet(`DELETE FROM okur ${o}`);
  for (const nasil of ["INSERT", "INSERT OR REPLACE", "REPLACE"]) {
    await reddet(`${nasil} INTO mektup SELECT * FROM mektup ${m}`);
    await reddet(`${nasil} INTO okur SELECT * FROM okur ${o}`);
  }
  await reddet(`INSERT INTO okur (yazan_id, mektup_id, kimlik, yazan, bildir) VALUES ('${z.yazanId}', '${z.mektupId}', '${kimlik()}', 'diger', 0)`);
  assert.equal(await hepsi(), once);

  // Mühür işareti konmuş bekleyen: içerik değişmez, mektup oluşmadan silinmez.
  await db.prepare(`UPDATE bekleyen SET muhurleniyor = 1 WHERE id = '${b.mektupId}'`).run();
  const sabit = new Set(["yazan_id", "id", "gonderim_ms", "muhur_ms", "yazilis", "muhurleniyor"]);
  for (const s of (await sutunlar("bekleyen")).filter((s) => !sabit.has(s))) await reddet(`UPDATE bekleyen SET ${s} = ${s} WHERE id = '${b.mektupId}'`);
  await reddet(`DELETE FROM bekleyen WHERE id = '${b.mektupId}'`);

  await saat(T + BEKLEME_MS);
  await d.cron();
  await d.saat("2044-06-15T00:00:00+03:00");
  assert.ok((await KASA.ac(z.yazanId, z.mektupId)).tamam);
  for (const s of await sutunlar("acildi")) await reddet(`UPDATE acildi SET ${s} = ${s} ${o}`);
  await reddet(`DELETE FROM acildi ${o}`);
  for (const nasil of ["INSERT", "INSERT OR REPLACE"]) await reddet(`${nasil} INTO acildi SELECT yazan_id, mektup_id, uye_id, 1 FROM acildi ${o}`);
});

test("yer_bagi: bağlanınca eski mektuplar açılır, ikinci hesaba bağlanmaz, 24 saatten sonra geri alınmaz", async () => {
  const [yer, cocuk, baskasi, yazanId] = [yeniYerKimligi(), kimlik(), kimlik(), kimlik()];
  const z = await muhurlu({ yazanId, okurlar: okurlar(yazanId, kiziOku(yer)) });
  const gorur = async (uye: string) => (await KASA.listele(uye)).mektuplar.map((m) => [m.durum, m.yazan, m.okurlar]);
  const B = Date.parse("2044-06-10T12:00:00+03:00");
  await saat(B);
  assert.deepEqual(await gorur(cocuk), []);
  assert.deepEqual(await KASA.yerBagla(yer, cocuk), { tamam: true });
  assert.deepEqual(await gorur(cocuk), [["kilitli", "baba", null]]);
  assert.deepEqual(await KASA.ac(cocuk, z.mektupId), KAPALI, "gününden önce kapalı");
  assert.deepEqual(await KASA.yerBagla(yer, baskasi), KAPALI);
  assert.deepEqual(await gorur(baskasi), []);
  await assert.rejects(db.prepare("UPDATE yer_bagi SET uye_id = ?").bind(baskasi).run(), /SQLITE_CONSTRAINT/);

  await saat(B + 24 * SAAT - 1);
  assert.deepEqual(await KASA.yerBagla(yer, cocuk), { tamam: true }, "yinelemek süreyi uzatmaz");
  assert.deepEqual(await KASA.yerBagGeriAl(yer), { tamam: true });
  assert.deepEqual(await gorur(cocuk), []);
  assert.deepEqual(await KASA.yerBagGeriAl(yer), KAPALI);
  assert.deepEqual(await KASA.yerBagla(yer, cocuk), { tamam: true });
  await saat(B + 48 * SAAT - 1);
  assert.deepEqual(await KASA.yerBagGeriAl(yer), KAPALI);

  await d.saat("2044-06-15T00:00:00+03:00");
  const r = await KASA.ac(cocuk, z.mektupId);
  assert.ok(r.tamam && r.yazan === "baba");
  assert.deepEqual(await gorur(cocuk), [["acildi", "baba", null]]);
  assert.deepEqual(await KASA.yerBagla("x", cocuk), KAPALI);
});

test("iki kimlikle okunan mektup bir kez görünür, bir kez açılır", async () => {
  const [yer, uye, yazanId] = [yeniYerKimligi(), kimlik(), kimlik()];
  const z = await muhurlu({ yazanId, okurlar: okurlar(yazanId, kiziOku(yer), { kimlik: uye, yazan: "diger", bildir: true }) });
  await KASA.yerBagla(yer, uye);
  await d.saat("2044-06-15T00:00:00+03:00");
  assert.deepEqual((await KASA.listele(uye)).mektuplar.map((m) => [m.durum, m.yazan]), [["acilabilir", "diger"]]);
  const r = await KASA.ac(uye, z.mektupId);
  assert.ok(r.tamam && r.yazan === "diger");
  assert.deepEqual((await KASA.listele(uye)).mektuplar.map((m) => m.durum), ["acildi"]);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM acildi WHERE mektup_id = ?").bind(z.mektupId).first("n"), 1);
});

test("açmak hesaba özeldir: biri açınca diğerlerinin zarfı değişmez", async () => {
  const [es, kizi, yazanId] = [kimlik(), kimlik(), kimlik()];
  const z = await muhurlu({ yazanId, okurlar: okurlar(yazanId, kiziOku(kizi), { kimlik: es, yazan: "es", bildir: false }) });
  const uyeler = [es, kizi, yazanId];
  const durumlar = () => Promise.all(uyeler.map(async (u) => (await KASA.listele(u)).mektuplar.map((m) => m.durum).join()));
  await d.saat("2044-06-15T00:00:00+03:00");
  const beklenen = ["acilabilir", "acilabilir", "acilabilir"];
  for (const i of [1, 2, 0]) {
    assert.deepEqual(await durumlar(), beklenen);
    assert.ok((await KASA.ac(uyeler[i]!, z.mektupId)).tamam);
    beklenen[i] = "acildi";
  }
  assert.deepEqual(await durumlar(), beklenen);
});

test("yanlış bağlanan hesap açıp bağ geri alınınca doğru çocuğun zarfı mühürlüdür", async () => {
  const [yer, yanlis, cocuk, yazanId] = [yeniYerKimligi(), kimlik(), kimlik(), kimlik()];
  const z = await muhurlu({ yazanId, okurlar: okurlar(yazanId, kiziOku(yer)) });
  const durum = async (uye: string) => (await KASA.listele(uye)).mektuplar.map((m) => m.durum);
  await d.saat("2044-06-15T10:00:00+03:00");
  await KASA.yerBagla(yer, yanlis);
  assert.ok((await KASA.ac(yanlis, z.mektupId)).tamam);
  assert.deepEqual(await KASA.yerBagGeriAl(yer), { tamam: true });
  assert.deepEqual(await durum(yanlis), []);
  assert.deepEqual(await KASA.ac(yanlis, z.mektupId), KAPALI);
  assert.deepEqual(await KASA.yerBagla(yer, cocuk), { tamam: true });
  assert.deepEqual(await durum(cocuk), ["acilabilir"]);
  assert.ok((await KASA.ac(cocuk, z.mektupId)).tamam);
  assert.deepEqual(await durum(cocuk), ["acildi"]);
});

test("açılış işareti yazılamasa da mektup okunur", async () => {
  const z = await muhurlu();
  await d.saat("2044-06-15T00:00:00+03:00");
  await db.prepare("CREATE TRIGGER deneme_bozuk BEFORE INSERT ON acildi BEGIN SELECT RAISE(ABORT, 'deneme'); END").run();
  const r = await KASA.ac(z.yazanId, z.mektupId);
  await db.prepare("DROP TRIGGER deneme_bozuk").run();
  assert.ok(r.tamam);
  assert.equal((await KASA.listele(z.yazanId)).mektuplar[0]!.durum, "acilabilir");
});

test("hesap sınırları atomik: günde 30, toplam 1000", async () => {
  await saat(T);
  const y = kimlik();
  const zarflar = await Promise.all(Array.from({ length: 40 }, () => yaz({ yazanId: y })));
  const say = (s: { tamam: boolean; hata?: string }[]) => [s.filter((x) => x.tamam).length, s.filter((x) => x.hata === "sinir").length];
  assert.deepEqual(say(await Promise.all(zarflar.map((z) => KASA.gonder(y, z)))), [30, 10]);
  // Mühürlenenler de son 24 saate sayılır; 24 saat dolunca yer açılır.
  await saat(T + BEKLEME_MS);
  await d.cron();
  await d.cron();
  await saat(T + 24 * SAAT - 1);
  const z = await yaz({ yazanId: y, yazilis: "2026-12-26" });
  assert.deepEqual(await KASA.gonder(y, z), { tamam: false, hata: "sinir" });
  await saat(T + 24 * SAAT);
  assert.ok((await KASA.gonder(y, z)).tamam);

  const dolu = kimlik();
  await db
    .prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 995)
       INSERT INTO mektup SELECT ?1, 'm' || i, 1, 'a', '2027-01-01', '2020-01-01', ?2, 0, '', '', '', '', '' FROM n`,
    )
    .bind(dolu, await anahtarNo(kasaAcik))
    .run();
  await saat(T);
  const son = await Promise.all(Array.from({ length: 12 }, () => yaz({ yazanId: dolu })));
  assert.deepEqual(say(await Promise.all(son.map((x) => KASA.gonder(dolu, x)))), [5, 7]);
  await tetikleyicisiz(() => db.prepare("DELETE FROM mektup WHERE yazan_id = ? AND id LIKE 'm%'").bind(dolu).run()); // damgasız dolgu, taramaya takılmasın
});

test("D1 tamamen kaybolsa bile yedek ve kâğıt anahtar mektubu açar", async () => {
  const z = await muhurlu({ icerik: { metin: "Yedekten döndüm", imza: "Baban" } });
  const dosya = (await yedek(z))!;
  assert.deepEqual(await zarfAc(dosya, await kagittanOku(await kagidaYaz(d.kasaAnahtari), dosya.kasaAcik)), { metin: "Yedekten döndüm", imza: "Baban" });
});

/** bekleyen'e ham satır koyar: tetikleyiciler INSERT'i engellemez. */
const koy = (s: Record<string, unknown>) =>
  db.prepare(`INSERT INTO bekleyen (${Object.keys(s)}) VALUES (${Object.keys(s).map(() => "?")})`).bind(...Object.values(s)).run();
const sil = (z: Zarf) => tetikleyicisiz(() => db.prepare("DELETE FROM bekleyen WHERE id = ?").bind(z.mektupId).run());

test("yedek dosyası: zarf + muhurMs + damga; damga sözleşmedeki tariften bağımsız hesaplanıyor", async () => {
  const z = await muhurlu();
  const dosya = JSON.parse(await (await YEDEK.get(yedekAdi(z)))!.text());
  const muhurMs = T + BEKLEME_MS;
  const anahtar = hkdfSync("sha256", Buffer.from(d.kasaAnahtari.d!, "base64url"), "", "gunu-gelince/damga/v1", 32);
  const aad = `gunu-gelince|v1|${z.mektupId}|${z.yazanId}|${Buffer.from(z.yazanAd).toString("base64url")}|${z.acilis}|${z.yazilis}|${z.anahtarNo}|${z.yazanId}:kendim:0`;
  const damga = createHmac("sha256", Buffer.from(anahtar)).update(["muhurlu", aad, z.epk, z.iv, z.sifre, muhurMs].join("|")).digest("base64url");
  assert.deepEqual(dosya, { ...z, muhurMs, damga });
  assert.equal((await satir("mektup", z))!.damga, damga);
});

test("ad ya da uzunluk kuralı sonradan sıkılaşmış olsa da kabul edilmiş mektup mühürlenir ve açılır", async () => {
  const icerik = { metin: "a".repeat(EN_UZUN_METIN + 1), imza: "b".repeat(100) };
  const z = await yaz({ yazanAd: "Ali <3 @ev", icerik });
  const muhur_ms = T + BEKLEME_MS;
  await koy({
    yazan_id: z.yazanId, id: z.mektupId, v: 1, yazan_ad: z.yazanAd, acilis: z.acilis, yazilis: z.yazilis, okurlar: JSON.stringify(z.okurlar), anahtar_no: z.anahtarNo,
    kasa_acik: z.kasaAcik, epk: z.epk, iv: z.iv, sifre: z.sifre, gonderim_ms: T, muhur_ms, damga: await damgala(d.kasaEnv, "bekleyen", z, muhur_ms),
  });
  await saat(muhur_ms);
  await d.cron();
  assert.deepEqual(await yedek(z), z);
  await d.saat("2044-06-15T00:00:00+03:00");
  const r = await KASA.ac(z.yazanId, z.mektupId);
  assert.ok(r.tamam);
  assert.deepEqual([r.icerik, r.yazanAd], [icerik, z.yazanAd]);
});

test("damga: mühürden sonra geri konan eski bekleyen satırı okunmaz, değişmez, gerçek mektuba dokunmaz", async () => {
  await saat(T);
  const z = await yaz();
  await KASA.gonder(z.yazanId, z);
  const eski = (await satir("bekleyen", z))!;
  await saat(T + BEKLEME_MS);
  await d.cron();
  const muhurluDamga = (await satir("mektup", z))!.damga;
  const simdi = T + 30 * 24 * SAAT;
  const yeniSure = { gonderim_ms: simdi, muhur_ms: simdi + BEKLEME_MS };
  for (const [ad, satirlar] of Object.entries({ olduğu_gibi: eski, süresi_uzatılmış: { ...eski, ...yeniSure }, mühürlünün_damgasıyla: { ...eski, ...yeniSure, damga: muhurluDamga } })) {
    await saat(simdi);
    await koy(satirlar);
    assert.deepEqual(await KASA.bekleyeniGetir(z.yazanId, z.mektupId), KAPALI, ad);
    assert.deepEqual(await KASA.bekleyeniDegistir(z.yazanId, await yaz({ ...z, icerik: { metin: "sahte", imza: "" } })), GECERSIZ, ad);
    await saat(simdi + BEKLEME_MS);
    await d.cron();
    assert.deepEqual(await yedek(z), z, ad);
    assert.equal((await satir("mektup", z))!.sifre, z.sifre, ad);
    await sil(z);
  }
  await d.saat("2044-06-15T00:00:00+03:00");
  assert.ok((await KASA.ac(z.yazanId, z.mektupId)).tamam);
});

test("damga: mühür anı oynanmış ya da damgası başka satırdan gelen bekleyen mühürlenmez, diğerleri sürer, işletene sayı gider", async () => {
  await saat(T);
  const [saglam, erken, gec, takasA, takasB, kopya] = await Promise.all(Array.from({ length: 6 }, () => yaz())) as [Zarf, Zarf, Zarf, Zarf, Zarf, Zarf];
  for (const z of [saglam, erken, gec, takasA, takasB, kopya]) await KASA.gonder(z.yazanId, z);
  const eski = await Promise.all([erken, gec, takasA, takasB, kopya].map(async (z) => (await satir("bekleyen", z))!));
  const guncelle = (sutun: string, deger: unknown, z: Zarf) => db.prepare(`UPDATE bekleyen SET ${sutun} = ? WHERE id = ?`).bind(deger, z.mektupId).run();
  await tetikleyicisiz(async () => {
    await guncelle("muhur_ms", T + 1000, erken);
    await guncelle("muhur_ms", T + 365 * 24 * SAAT, gec);
    await guncelle("damga", eski[3]!.damga, takasA);
    await guncelle("damga", eski[2]!.damga, takasB);
    await guncelle("kasa_acik", saglam.epk, kopya);
  });
  await db.prepare("DELETE FROM muhur_uyarisi").run();
  const once = (await uyarilar()).length;
  await saat(T + BEKLEME_MS);
  // Süresi uzatılan satır hâlâ "açık" görünür ama ne okunur ne yeni damga alır.
  assert.deepEqual(await KASA.bekleyeniGetir(gec.yazanId, gec.mektupId), KAPALI);
  assert.deepEqual(await KASA.bekleyeniDegistir(gec.yazanId, await yaz({ ...gec, acilis: "2050-01-01" })), GECERSIZ);
  await d.cron();
  assert.ok(await satir("mektup", saglam));
  for (const z of [erken, gec, takasA, takasB, kopya]) assert.deepEqual([await satir("mektup", z), await yedek(z)], [null, null]);
  const giden = (await uyarilar()).slice(once).filter((p) => p.metin.includes("damga"));
  assert.equal(giden.length, 1);
  assert.match(giden[0]!.metin, /^4 bekleyen/);
  // Doğru değerler geri konunca kaldığı yerden sürer.
  await tetikleyicisiz(() => db.batch(eski.map((e) => db.prepare("UPDATE bekleyen SET muhur_ms = ?, damga = ?, kasa_acik = ? WHERE id = ?").bind(e.muhur_ms, e.damga, e.kasa_acik, e.id))));
  await d.cron();
  for (const z of [erken, gec, takasA, takasB, kopya]) assert.deepEqual(await yedek(z), z);
});

test("kasa anahtarı değişirse: yeni mektup alınmaz, işletene günde bir uyarı, mektuplar yerinde kalır", async () => {
  const z = await muhurlu();
  const yeni = await denemeAnahtari();
  const ham = (x: string) => Buffer.from(x, "base64url");
  const yeniAcik = Buffer.concat([Buffer.from([4]), ham(yeni.x!), ham(yeni.y!)]).toString("base64url");
  await db.prepare("DELETE FROM muhur_uyarisi").run();
  const once = (await uyarilar()).length;
  const env = { ...d.kasaEnv, KASA_OZEL_ANAHTAR: JSON.stringify(yeni) };
  const x = await yaz({ kasaAcik: yeniAcik });
  const kapi = new KasaKapisi({} as ExecutionContext, env);
  assert.deepEqual(await kapi.gonder(x.yazanId, x), { tamam: false, hata: "tekrar-dene" });
  assert.equal((await kapi.listele(z.yazanId)).mektuplar.length, 1, "zarflar rafta durur");
  for (const bozuk of [env, env, { ...env, KASA_OZEL_ANAHTAR: "{" }]) await muhurleriBas(bozuk);
  const anahtarUyarisi = async () => (await uyarilar()).slice(once).filter((p) => p.metin.startsWith("Kasada şimdiki anahtardan farklı")).length;
  assert.equal(await anahtarUyarisi(), 1);
  await db.prepare("DELETE FROM muhur_uyarisi").run();
  await d.cron();
  assert.equal(await anahtarUyarisi(), 1, "asıl anahtarla uyarı yok");
  await d.saat("2044-06-15T00:00:00+03:00");
  assert.ok((await KASA.ac(z.yazanId, z.mektupId)).tamam);
});

test("listele çok mektupta da hepsini açılış sırasıyla bir kez döndürür", async () => {
  const kizi = kimlik();
  const gunler = Array.from({ length: 30 }, (_, i) => `2044-06-${String(30 - i).padStart(2, "0")}`);
  const zarflar = await Promise.all(gunler.map((acilis) => {
    const yazanId = kimlik();
    return yaz({ yazanId, acilis, okurlar: okurlar(yazanId, kiziOku(kizi)) });
  }));
  await saat(T);
  await Promise.all(zarflar.map((z) => KASA.gonder(z.yazanId, z)));
  await saat(T + BEKLEME_MS);
  for (let i = 0; i < 2; i++) await d.cron();
  assert.deepEqual((await KASA.listele(kizi)).mektuplar.map((m) => m.mektupId), zarflar.toReversed().map((z) => z.mektupId));
});

test("yer kimliği ile hesap kimliği birbirinin yerine geçmez", async () => {
  await saat(T);
  const [yer, hesap] = [yeniYerKimligi(), kimlik()];
  for (const [y, u] of [[hesap, kimlik()], [yer, yeniYerKimligi()], [yer, "x"], [undefined, hesap]] as [string, string][]) assert.deepEqual(await KASA.yerBagla(y, u), KAPALI);
  await db.prepare("INSERT INTO yer_bagi (yer_id, uye_id, bagli_ms) VALUES (?, ?, ?)").bind(hesap, kimlik(), T).run();
  assert.deepEqual(await KASA.yerBagGeriAl(hesap), KAPALI);
  assert.deepEqual(await KASA.gonder(yer, await yaz({ yazanId: yer })), GECERSIZ, "yer mektup yazamaz");
});

test("bağ damgası: elle konan, taşınan ya da oynanan bağ yok sayılır ve gerçek hesabın bağlanmasını engellemez", async () => {
  const [yer, yer2, cocuk, hirsiz, yazanId] = [yeniYerKimligi(), yeniYerKimligi(), kimlik(), kimlik(), kimlik()];
  await muhurlu({ yazanId, okurlar: okurlar(yazanId, kiziOku(yer)) });
  await KASA.yerBagla(yer2, hirsiz);
  const gercek = (await db.prepare("SELECT * FROM yer_bagi WHERE yer_id = ?").bind(yer2).first<Record<string, any>>())!;
  const anahtar = hkdfSync("sha256", Buffer.from(d.kasaAnahtari.d!, "base64url"), "", "gunu-gelince/damga/v1", 32);
  assert.equal(gercek.damga, createHmac("sha256", Buffer.from(anahtar)).update(`bag|${yer2}|${hirsiz}|${gercek.bagli_ms}`).digest("base64url"));
  const adet = async (uye: string) => (await KASA.listele(uye)).mektuplar.length;
  const bagKoy = (uye: string, ms: number, damga: string) => db.prepare("INSERT INTO yer_bagi (yer_id, uye_id, bagli_ms, damga) VALUES (?, ?, ?, ?)").bind(yer, uye, ms, damga).run();
  const bagSil = () => db.prepare("DELETE FROM yer_bagi WHERE yer_id = ?").bind(yer).run();
  for (const damga of ["", "*", "A".repeat(43), gercek.damga]) {
    await bagKoy(hirsiz, gercek.bagli_ms, damga);
    assert.equal(await adet(hirsiz), 0, damga);
    assert.deepEqual(await KASA.yerBagla(yer, cocuk), { tamam: true }, "sahte satır yeri tutamaz");
    assert.deepEqual([await adet(cocuk), await adet(hirsiz)], [1, 0]);
    await bagSil();
  }
  // Sağlam bağın hesabı ya da anı değişirse o da geçmez; web'in yinelemesi onarır.
  await KASA.yerBagla(yer, cocuk);
  const sag = (await db.prepare("SELECT * FROM yer_bagi WHERE yer_id = ?").bind(yer).first<Record<string, any>>())!;
  for (const [uye, ms] of [[hirsiz, sag.bagli_ms], [cocuk, sag.bagli_ms + 1]] as const) {
    await bagSil();
    await bagKoy(uye, ms, sag.damga);
    assert.equal(await adet(uye), 0);
  }
  assert.deepEqual(await KASA.yerBagla(yer, cocuk), { tamam: true });
  assert.equal(await adet(cocuk), 1);
  // Aynı yer için iki hesap yarışırsa biri kazanır.
  const yer3 = yeniYerKimligi();
  assert.deepEqual((await Promise.all([cocuk, hirsiz].map((u) => KASA.yerBagla(yer3, u)))).map((x) => x.tamam).sort(), [false, true]);
});

test("kasa anahtarı yanlışken sağlam bağ silinmez, bağlı çocuğa eksik raf gösterilmez", async () => {
  const [yer, cocuk, yazanId] = [yeniYerKimligi(), kimlik(), kimlik()];
  await muhurlu({ yazanId, okurlar: okurlar(yazanId, kiziOku(yer)) });
  await KASA.yerBagla(yer, cocuk);
  const kapi = new KasaKapisi({} as ExecutionContext, { ...d.kasaEnv, KASA_OZEL_ANAHTAR: JSON.stringify(await denemeAnahtari()) });
  assert.deepEqual(await kapi.yerBagla(yer, kimlik()), KAPALI);
  await assert.rejects(kapi.listele(cocuk), /^Error: kasa okunamadi$/);
  assert.equal((await KASA.listele(cocuk)).mektuplar.length, 1);
});

test("veritabanı eski ana dönerse yedekteki damgalı hâl esas alınır; başka mektubun ya da damgasızı alınmaz", async () => {
  const yazanId = kimlik();
  const diger = await muhurlu({ yazanId });
  await saat(T);
  const eski = await yaz({ yazanId, icerik: { metin: "ilk hâli", imza: "" } });
  await KASA.gonder(yazanId, eski);
  const eskiSatir = (await satir("bekleyen", eski))!;
  const son = await yaz({ ...eski, icerik: { metin: "son hâli", imza: "" }, acilis: "2045-01-01", okurlar: okurlar(yazanId, kiziOku(kimlik())) });
  await KASA.bekleyeniDegistir(yazanId, son);
  await saat(T + BEKLEME_MS);
  await d.cron();
  const yedekMetni = await (await YEDEK.get(yedekAdi(son)))!.text();
  const muhurluSatir = await satir("mektup", son);
  const okurSatirlari = async () => (await db.prepare("SELECT * FROM okur WHERE mektup_id = ? ORDER BY kimlik").bind(son.mektupId).all()).results;
  const okurOnce = await okurSatirlari();
  await tetikleyicisiz(() => db.batch(["DELETE FROM mektup WHERE id = ?", "DELETE FROM okur WHERE mektup_id = ?"].map((x) => db.prepare(x).bind(son.mektupId))));
  await koy(eskiSatir);

  // Sahte yedekler: damgası yok, damgası başka içeriğin, sağlam ama başka mektubun, beklerken alınmış damga.
  const digerMetni = await (await YEDEK.get(yedekAdi(diger)))!.text();
  const sahteler = [JSON.stringify(son), JSON.stringify({ ...JSON.parse(yedekMetni), sifre: eski.sifre }), digerMetni, JSON.stringify({ ...son, muhurMs: T + BEKLEME_MS, damga: await damgala(d.kasaEnv, "bekleyen", son, T + BEKLEME_MS) }), "null", "{"];
  for (const x of sahteler) {
    await YEDEK.put(yedekAdi(son), x);
    await d.cron();
    assert.equal(await satir("mektup", son), null, x.slice(0, 40));
    assert.ok(await satir("bekleyen", son));
  }
  await db.prepare("DELETE FROM muhur_uyarisi").run();
  const once = (await uyarilar()).length;
  await saat(T + BEKLEME_MS + SAAT + 1);
  await d.cron();
  assert.match((await uyarilar()).slice(once).map((p) => p.metin).join(), /^1 mektup 1 saatten/, "takılı kalana uyarı gider");

  await YEDEK.put(yedekAdi(son), yedekMetni);
  await Promise.all([d.cron(), d.cron()]);
  assert.deepEqual(await satir("mektup", son), muhurluSatir, "eski satırın değil yedeğin içeriği");
  assert.deepEqual(await okurSatirlari(), okurOnce);
  assert.equal(await satir("bekleyen", son), null);
  assert.equal(await (await YEDEK.get(yedekAdi(son)))!.text(), yedekMetni, "yedeğe dokunulmadı");
  await d.saat("2045-01-01T00:00:00+03:00");
  const r = await KASA.ac(yazanId, son.mektupId);
  assert.equal(r.tamam && r.icerik.metin, "son hâli");
});

const yedekMetni = async (z: Zarf) => (await YEDEK.get(yedekAdi(z)))!.text();
const onarimaKoy = (z: Zarf, json: string, hazir = 1) =>
  db.prepare("INSERT INTO onarim (yazan_id, id, json, hazir) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET json = excluded.json, hazir = excluded.hazir").bind(z.yazanId, z.mektupId, json, hazir).run();
const onarimda = async (z: Zarf) => (await db.prepare("SELECT 1 FROM onarim WHERE id = ?").bind(z.mektupId).first()) !== null;
const okurSatirlari = async (z: Zarf) => (await db.prepare("SELECT * FROM okur WHERE mektup_id = ? ORDER BY kimlik").bind(z.mektupId).all()).results;
const yokEt = (z: Zarf) => tetikleyicisiz(() => db.batch(["DELETE FROM mektup WHERE id = ?", "DELETE FROM okur WHERE mektup_id = ?"].map((x) => db.prepare(x).bind(z.mektupId))));
const yeniUyarilar = async (is: () => Promise<unknown>) => {
  await db.prepare("DELETE FROM muhur_uyarisi").run();
  const once = (await uyarilar()).length;
  await is();
  return (await uyarilar()).slice(once).map((p) => p.metin);
};
const olana = async (kosul: () => Promise<unknown>) => {
  for (let i = 0; i < 100 && !(await kosul()); i++) await new Promise((r) => setTimeout(r, 50));
};

test("cron durursa: ac, listele ve gonder geciken mührü kendisi bastırır, işletene günde bir haber gider", async () => {
  await saat(T);
  const zarflar = await Promise.all([1, 2, 3].map(() => yaz({ acilis: "2026-12-28" }))) as [Zarf, Zarf, Zarf];
  await KASA.gonder(zarflar[0].yazanId, zarflar[0]);
  await saat(T + BEKLEME_MS + SAAT);
  await KASA.listele(kimlik());
  assert.equal((await satir("bekleyen", zarflar[0]))!.muhurleniyor, 0, "1 saat dolmadan karışılmaz");

  const gun3 = Date.parse("2026-12-28T10:00:00+03:00");
  await saat(gun3);
  const uyari = await yeniUyarilar(async () => {
    assert.ok((await KASA.ac(zarflar[0].yazanId, zarflar[0].mektupId)).tamam, "ac bekler ve açar");
    for (const [z, tetikle] of [[zarflar[1], () => KASA.listele(kimlik())], [zarflar[2], async () => { const y = await yaz({ yazilis: "2026-12-28" }); assert.ok((await KASA.gonder(y.yazanId, y)).tamam); }]] as const) {
      await saat(T);
      await KASA.gonder(z.yazanId, z);
      await saat(gun3);
      await tetikle();
      await olana(() => satir("mektup", z));
      assert.deepEqual(await yedek(z), z);
    }
  });
  assert.equal(uyari.length, 1);
  assert.match(uyari[0]!, /cron/);
  // Cron çalışıyor ama mühürleyemiyorsa (R2) "cron durmuş" denmez, istekler iş başlatmaz.
  const takili = await yaz();
  await saat(T);
  await KASA.gonder(takili.yazanId, takili);
  await saat(gun3);
  await muhurleriBas(bozukR2());
  assert.deepEqual((await yeniUyarilar(() => KASA.listele(takili.yazanId))), []);
  assert.ok(await satir("bekleyen", takili));
  // Sonra cron da durur: satır işaretli olsa bile 1 saat sonra fark edilir ve mühürlenir.
  await saat(gun3 + SAAT + 1);
  const sonra = await yeniUyarilar(async () => {
    await KASA.listele(kimlik());
    await olana(() => satir("mektup", takili));
  });
  assert.match(sonra.join(), /cron/);
  assert.deepEqual(await yedek(takili), takili);
});

test("onarım: eksik ve bozuk satırın yerine damgalı yedek geçer, sağlam satıra dokunulmaz, açıldı bilgisi kalır", async () => {
  const [yazanId, kizi] = [kimlik(), kimlik()];
  const hepsi: Zarf[] = [];
  for (let i = 0; i < 4; i++) hepsi.push(await muhurlu({ yazanId, okurlar: okurlar(yazanId, kiziOku(kizi)) }));
  const [eksik, bozuk, okuruBozuk, saglam] = hepsi as [Zarf, Zarf, Zarf, Zarf];
  const gorunum = () => Promise.all(hepsi.map(async (z) => [await satir("mektup", z), await okurSatirlari(z)]));
  const once = await gorunum();
  await d.saat("2044-06-15T00:00:00+03:00");
  assert.ok((await KASA.ac(kizi, bozuk.mektupId)).tamam);
  await yokEt(eksik);
  await tetikleyicisiz(async () => {
    await db.prepare("UPDATE mektup SET sifre = ?, acilis = '2030-01-01' WHERE id = ?").bind(saglam.sifre, bozuk.mektupId).run();
    await db.prepare("INSERT INTO okur (yazan_id, mektup_id, kimlik, yazan, bildir) VALUES (?, ?, ?, 'diger', 1)").bind(yazanId, okuruBozuk.mektupId, kimlik()).run();
  });
  assert.deepEqual(await KASA.ac(kizi, bozuk.mektupId), KAPALI, "onarımdan önce açılmaz");
  for (const z of hepsi) await onarimaKoy(z, await yedekMetni(z));
  const uyari = await yeniUyarilar(() => Promise.all([d.cron(), d.cron()]));
  assert.ok(!uyari.join().includes("geri yüklenemedi"), uyari.join()); // tarama aynı satırlara rastlayıp kendi uyarısını yollayabilir
  assert.deepEqual(await gorunum(), once);
  for (const z of hepsi) assert.equal(await onarimda(z), false);
  assert.equal((await KASA.listele(kizi)).mektuplar.find((m) => m.mektupId === bozuk.mektupId)!.durum, "acildi");
  for (const z of hepsi) assert.ok((await KASA.ac(kizi, z.mektupId)).tamam);
});

test("onarım: damgası tutmayan kayıt silinir ve uyarır, yarım kayıt beklenir, doğrusu sonradan konabilir; ac kendi mektubunun onarımını beklemez", async () => {
  const z = await muhurlu();
  const diger = await muhurlu();
  const dogru = await yedekMetni(z);
  const y = JSON.parse(dogru);
  await yokEt(z);
  const sahte = await yaz({ ...z, icerik: { metin: "SAHTE", imza: "" } });
  const kotu = [JSON.stringify({ ...y, sifre: `${y.sifre[0] === "A" ? "B" : "A"}${y.sifre.slice(1)}` }), JSON.stringify({ ...y, ...sahte }), await yedekMetni(diger), dogru.slice(0, 200), "null"];
  for (const json of kotu) {
    await onarimaKoy(z, json);
    const uyari = await yeniUyarilar(() => d.cron());
    assert.equal(uyari.length, 1);
    assert.match(uyari[0]!, /^1 yedek dosyası geri yüklenemedi/);
    assert.deepEqual([await satir("mektup", z), await onarimda(z)], [null, false]);
  }
  // Parça parça yazılan kayıt
  await onarimaKoy(z, dogru.slice(0, 200), 0);
  assert.deepEqual(await yeniUyarilar(() => d.cron()), []);
  assert.ok(await onarimda(z));
  await db.prepare("UPDATE onarim SET json = json || ?, hazir = 1 WHERE id = ?").bind(dogru.slice(200), z.mektupId).run();
  await d.saat("2044-06-15T00:00:00+03:00");
  assert.ok((await KASA.ac(z.yazanId, z.mektupId)).tamam, "cron beklenmeden açılır");
  assert.equal(await onarimda(z), false);
});

test("onarım kaydı yalnızca kendi mektubunun silinmesine izin verir", async () => {
  const [z, diger] = [await muhurlu(), await muhurlu()];
  const yasak = () => Promise.all(["mektup WHERE id", "okur WHERE mektup_id"].map((x) => assert.rejects(db.prepare(`DELETE FROM ${x} = '${z.mektupId}'`).run(), /SQLITE_CONSTRAINT/, x)));
  await onarimaKoy(z, "{", 0);
  await yasak(); // yarım kayıt yasağı kaldırmaz
  await db.prepare("UPDATE onarim SET hazir = 1").run();
  for (const sql of [`DELETE FROM mektup WHERE id = '${diger.mektupId}'`, `DELETE FROM okur WHERE mektup_id = '${diger.mektupId}'`, "DELETE FROM mektup", `UPDATE mektup SET acilis = acilis WHERE id = '${z.mektupId}'`, `INSERT OR REPLACE INTO mektup SELECT * FROM mektup WHERE id = '${z.mektupId}'`])
    await assert.rejects(db.prepare(sql).run(), /SQLITE_CONSTRAINT/, sql);
  await db.prepare("DELETE FROM onarim").run();
  assert.ok(await satir("mektup", z));
});

test("tarama: bozulan mühürlü satır cron'da fark edilir ve yedekten onarılır; yedeği de yoksa işletene söylenir", async () => {
  const [z, yedeksiz] = [await muhurlu(), await muhurlu()];
  const once = await satir("mektup", z);
  const boz = (x: Zarf) => tetikleyicisiz(() => db.prepare("UPDATE mektup SET iv = ? WHERE id = ?").bind("A".repeat(16), x.mektupId).run());
  const siraKoy = (deger: string) => db.prepare("INSERT INTO kasa_durumu VALUES ('tarama', ?) ON CONFLICT DO UPDATE SET deger = excluded.deger").bind(deger).run();
  const sira = () => db.prepare("SELECT deger FROM kasa_durumu WHERE ad = 'tarama'").first("deger");

  await boz(z);
  await siraKoy(z.mektupId.slice(0, -1)); // sıradaki ilk satır bu olsun
  const uyari = await yeniUyarilar(() => d.cron());
  assert.match(uyari.join(), /1 tanesi yedekten onarılıyor, 0 tanesinin/);
  assert.deepEqual(await satir("mektup", z), once);

  await boz(yedeksiz);
  await YEDEK.delete(yedekAdi(yedeksiz));
  await siraKoy(yedeksiz.mektupId.slice(0, -1));
  assert.match((await yeniUyarilar(() => d.cron())).join(), /0 tanesi yedekten onarılıyor, 1 tanesinin/);
  assert.ok(await satir("mektup", yedeksiz), "bozuk satır da silinmez");
  await yokEt(yedeksiz);

  // Sıra ilerler ve sona gelince başa döner.
  const { results } = await db.prepare("SELECT id FROM mektup ORDER BY id").all<{ id: string }>();
  await siraKoy("");
  await d.cron();
  assert.equal(await sira(), results[4]!.id);
  await siraKoy(results.at(-3)!.id);
  await d.cron();
  assert.equal(await sira(), "");
});

test("kurulum postası: günde bir denenir, bir kez gider", async () => {
  const kurulum = async () => (await d.posta()).filter((p) => p.kime === d.kasaEnv.ISLETEN_EPOSTA && p.konu.includes("uyarı adresin çalışıyor"));
  assert.equal((await kurulum()).length, 1, "bu dosyadaki onlarca turdan yalnızca biri yolladı");
  assert.match((await kurulum())[0]!.metin, /^Günü Gelince uyarıları bu adrese gelecek/);
  await db.prepare("DELETE FROM kasa_durumu WHERE ad = 'kurulum'").run();
  const bozuk = { ...d.kasaEnv, ISLETEN_EPOSTA: "bozuk@deneme.example" };
  await saat(T);
  await muhurleriBas(bozuk);
  await d.cron();
  assert.equal((await kurulum()).length, 1, "aynı gün yeniden denenmez");
  await saat(T + 24 * SAAT);
  await Promise.all([d.cron(), d.cron()]);
  await saat(T + 48 * SAAT);
  await d.cron();
  assert.equal((await kurulum()).length, 2);
});

test("RPC yüzeyi: yalnızca sözleşmedeki metotlar", async () => {
  const izinli = ["ac", "acikAnahtar", "bekleyendenVazgec", "bekleyeniDegistir", "bekleyeniGetir", "gonder", "listele", "yerBagGeriAl", "yerBagla"];
  assert.deepEqual(Object.getOwnPropertyNames(KasaKapisi.prototype).filter((a) => a !== "constructor").sort(), izinli);
  const kapi = d.webEnv.KASA as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
  for (const ad of ["sil", "guncelle", "tarihDegistir", "disaAktar", "env", "ctx", "muhurleriBas", "ozelAnahtar"])
    await assert.rejects(async () => kapi[ad]!("x"), /does not implement|not a function|no such/i, ad);
});

test("bozuk kasa anahtarı ve D1 hatası: sabit mesaj, anahtardan iz yok", async () => {
  const gizli = "GIZLIANAHTAR";
  const kasa = (ek: Partial<KasaEnv>) => new KasaKapisi({} as ExecutionContext, { ...d.kasaEnv, ...ek } as KasaEnv);
  const bozuk = kasa({ KASA_OZEL_ANAHTAR: gizli });
  await assert.rejects(bozuk.acikAnahtar(), (h: Error) => h.message === "kasa okunamadi" && !`${h.stack}${h.cause}`.includes(gizli));
  await saat(T);
  const z = await yaz();
  assert.deepEqual(await bozuk.gonder(z.yazanId, z), { tamam: false, hata: "tekrar-dene" });
  const olu = { prepare: () => { throw new Error(gizli); } } as unknown as D1Database;
  await assert.rejects(kasa({ MEKTUPLAR: olu, saat: T } as Partial<KasaEnv>).listele(z.yazanId), /^Error: kasa okunamadi$/);
});

test("düz metin ve anahtar D1'de, R2'de, listede ve günlükte yok", async () => {
  const isaret = "GIZLI-MARTI-7Q-kizima";
  /** Ham hâli ve base64'ün üç hizasındaki değişmeyen orta kısmı. */
  const izler = (s: string) => [s, ...[0, 1, 2].map((k) => Buffer.concat([Buffer.alloc(k), Buffer.from(s)]).toString("base64url").slice(k && k + 1, -2))];
  const varMi = (yer: string, s = isaret) => izler(s).some((iz) => yer.includes(iz));
  for (const on of ["", "a", "ab"]) assert.ok(varMi(Buffer.from(`${on}{"metin":"${isaret}"}`).toString("base64")), "arama gerçekten buluyor");

  const kizi = kimlik();
  const yazanId = kimlik();
  const icerik = { metin: `Canım ${isaret}!`, imza: isaret };
  await saat(T);
  const ilk = await yaz({ yazanId, okurlar: okurlar(yazanId, kiziOku(kizi)), icerik });
  const z = await yaz({ ...ilk, icerik });
  await KASA.gonder(yazanId, ilk);
  await KASA.bekleyeniDegistir(yazanId, z);
  await KASA.bekleyeniDegistir(yazanId, { ...z, sifre: `${z.sifre.slice(0, -8)}AAAAAAAA` });
  assert.ok((await KASA.bekleyeniGetir(yazanId, z.mektupId)).tamam);
  const listeler = [await KASA.listele(yazanId), await KASA.listele(kizi)];
  const dokum = async () => {
    const { results } = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'").all<{ name: string }>();
    const satirlar = await Promise.all(results.map(async (t) => (await db.prepare(`SELECT * FROM ${t.name}`).all()).results));
    return JSON.stringify(satirlar);
  };
  const oncekiDokum = await dokum();
  await saat(T + BEKLEME_MS);
  await muhurleriBas(bozukR2());
  await d.cron();
  await d.saat("2044-06-15T00:00:00+03:00");
  const r = await KASA.ac(kizi, z.mektupId);
  assert.deepEqual(r.tamam && r.icerik, icerik);
  listeler.push(await KASA.listele(yazanId), await KASA.listele(kizi));

  const nesne = await (await YEDEK.get(yedekAdi(z)))!.text();
  const sonDokum = await dokum();
  assert.ok(sonDokum.includes(z.sifre) && nesne.includes(z.sifre), "döküm gerçekten mektubu içeriyor");
  const yerler = { "D1 beklerken": oncekiDokum, "D1 sonra": sonDokum, R2: nesne, liste: JSON.stringify(listeler), gunluk: d.gunluk() };
  for (const [ad, yer] of Object.entries(yerler)) {
    assert.equal(varMi(yer), false, ad);
    assert.equal(yer.includes(d.kasaAnahtari.d!), false, `${ad}: özel anahtar`);
  }
  for (const gizli of [z.sifre, z.epk, z.iv, z.mektupId, yazanId]) assert.equal(d.gunluk().includes(gizli), false, "günlükte zarf ya da kimlik");
  for (const gizli of [z.sifre, z.epk, z.iv]) assert.equal(JSON.stringify(listeler).includes(gizli), false, "listede zarf");
});

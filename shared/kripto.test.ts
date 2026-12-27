import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, createECDH, createHash, hkdfSync, randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { aad, EN_BUYUK_SIFRE_BAYT, EN_UZUN_METIN, type Okur, type Zarf, zarfOku } from "./bicim.ts";
import { anahtarNo, kagidaYaz, kagittanOku, zarfAc, zarfla } from "./kripto.ts";

// Bu dosyadaki node:crypto kodu docs/BICIM.md'yi izler, kripto.ts'yi kullanmaz.
function kasaUret() {
  const e = createECDH("prime256v1");
  const acik = e.generateKeys();
  const d = Buffer.concat([Buffer.alloc(32), e.getPrivateKey()]).subarray(-32);
  const u = (b: Buffer) => b.toString("base64url");
  return { kasaAcik: u(acik), ozel: { kty: "EC", crv: "P-256", d: u(d), x: u(acik.subarray(1, 33)), y: u(acik.subarray(33)) } };
}

const belgeAnahtari = (z: Buffer, epk: Buffer, kasaAcik: Buffer) =>
  Buffer.from(hkdfSync("sha256", z, Buffer.alloc(0), Buffer.concat([Buffer.from("gunu-gelince/v1"), epk, kasaAcik]), 32));
const belgeAad = (z: Omit<Zarf, "epk" | "iv" | "sifre">) =>
  Buffer.from(
    `gunu-gelince|v1|${z.mektupId}|${z.yazanId}|${Buffer.from(z.yazanAd).toString("base64url")}|${z.acilis}|${z.yazilis}|${z.anahtarNo}|` +
      z.okurlar.map((o) => `${o.kimlik}:${o.yazan}:${o.bildir ? "1" : "0"}`).join(","),
  );

/** Elde yalnızca yedek dosyası ve kâğıt var. */
function belgeyleAc(dosya: string, kagit: string): unknown {
  const z = JSON.parse(dosya);
  const oku = (ad: string) => Buffer.from(z[ad], "base64url");
  const ham = Buffer.from(kagit.replaceAll(" ", ""), "hex");
  const d = ham.subarray(0, 32);
  assert.deepEqual(createHash("sha256").update(d).digest().subarray(0, 4), ham.subarray(32));
  assert.equal(createHash("sha256").update(oku("kasaAcik")).digest("hex").slice(0, 16), z.anahtarNo);
  const e = createECDH("prime256v1");
  e.setPrivateKey(d);
  const c = createDecipheriv("aes-256-gcm", belgeAnahtari(e.computeSecret(oku("epk")), oku("epk"), oku("kasaAcik")), oku("iv"));
  c.setAAD(belgeAad(z));
  c.setAuthTag(oku("sifre").subarray(-16));
  return JSON.parse(Buffer.concat([c.update(oku("sifre").subarray(0, -16)), c.final()]).toString("utf8"));
}

/** Belgeye göre şifreler; düz metin istenen bayt dizisi olabilir. */
function belgeyleZarfla(kasaAcik: string, duz: Buffer): Zarf {
  const kasa = Buffer.from(kasaAcik, "base64url");
  const e = createECDH("prime256v1");
  const epk = e.generateKeys();
  const iv = randomBytes(12);
  const b = { v: 1 as const, ...kimlik(), anahtarNo: createHash("sha256").update(kasa).digest("hex").slice(0, 16), kasaAcik };
  const c = createCipheriv("aes-256-gcm", belgeAnahtari(e.computeSecret(kasa), epk, kasa), iv).setAAD(belgeAad(b));
  const sifre = Buffer.concat([c.update(duz), c.final(), c.getAuthTag()]);
  return { ...b, epk: epk.toString("base64url"), iv: iv.toString("base64url"), sifre: sifre.toString("base64url") };
}

const YAZAN = "11111111-1111-4111-8111-111111111111";
const COCUK = "22222222-2222-4222-8222-222222222222";
const okurlar: Okur[] = [
  { kimlik: YAZAN, yazan: "kendim", bildir: false },
  { kimlik: COCUK, yazan: "baba", bildir: true },
];
const kimlik = () => ({ mektupId: randomUUID() as string, yazanId: YAZAN, yazanAd: "Ümit Şahin", acilis: "2044-06-15", yazilis: "2026-12-25", okurlar });
const icerik = { metin: "Canım kızım,\n\"ğüşıöç İĞÜŞÖÇ\" 👶🏻 \u2028 \\ </script>", imza: "Baban" };
const kasa = kasaUret();
const baska = kasaUret();

test("zarfla -> zarfAc aynı içeriği verir, her zarf farklıdır", async () => {
  const k = kimlik();
  const [a, b] = await Promise.all([zarfla(k, icerik, kasa.kasaAcik), zarfla(k, icerik, kasa.kasaAcik)]);
  assert.deepEqual(await zarfAc(a, kasa.ozel), icerik);
  for (const ad of ["epk", "iv", "sifre"] as const) assert.notEqual(a[ad], b[ad]);
});

test("belge yeterli: bağımsız çözücü yedek dosyası ve kâğıtla açıyor", async () => {
  const dosya = JSON.stringify(await zarfla(kimlik(), icerik, kasa.kasaAcik));
  assert.deepEqual(belgeyleAc(dosya, await kagidaYaz(kasa.ozel)), icerik);
});

test("belgeye göre başka araçla yazılmış zarfı zarfAc açıyor", async () => {
  assert.deepEqual(await zarfAc(belgeyleZarfla(kasa.kasaAcik, Buffer.from(JSON.stringify(icerik))), kasa.ozel), icerik);
});

test("zarfın herhangi bir alanı değişirse açılmaz", async () => {
  const z = await zarfla(kimlik(), icerik, kasa.kasaAcik);
  const diger = await zarfla(kimlik(), icerik, kasa.kasaAcik);
  const bozuk = Buffer.from(z.sifre, "base64url");
  bozuk[0]! ^= 1;
  const degisen: Record<string, Partial<Zarf>> = {
    v: { v: 2 as 1 },
    mektupId: { mektupId: diger.mektupId },
    yazanId: { yazanId: COCUK },
    yazanAd: { yazanAd: "Ümit Şahın" },
    "okur eklenmiş": { okurlar: [...okurlar, { kimlik: diger.mektupId, yazan: "diger", bildir: false }] },
    "okur çıkarılmış": { okurlar: okurlar.slice(0, 1) },
    "okurun rolü": { okurlar: [okurlar[0]!, { ...okurlar[1]!, yazan: "anne" }] },
    "okurun bildirimi": { okurlar: [okurlar[0]!, { ...okurlar[1]!, bildir: false }] },
    "okur sırası": { okurlar: okurlar.toReversed() },
    acilis: { acilis: "2026-12-26" },
    yazilis: { yazilis: "2026-12-24" },
    anahtarNo: { anahtarNo: "0123456789abcdef" },
    kasaAcik: { kasaAcik: baska.kasaAcik },
    "kasaAcik ve anahtarNo birlikte": { kasaAcik: baska.kasaAcik, anahtarNo: await anahtarNo(baska.kasaAcik) },
    epk: { epk: diger.epk },
    "epk eğri dışında": { epk: Buffer.concat([Buffer.from([4]), randomBytes(64)]).toString("base64url") },
    iv: { iv: diger.iv },
    sifre: { sifre: bozuk.toString("base64url") },
    "sifre kısaltılmış": { sifre: z.sifre.slice(0, -4) },
  };
  for (const [ad, fark] of Object.entries(degisen)) await assert.rejects(zarfAc({ ...z, ...fark }, kasa.ozel), ad);
  assert.deepEqual(await zarfAc(z, kasa.ozel), icerik);
});

test("anahtarNo ile kasaAcik tutarsızsa, şifre tutsa bile açılmaz", async () => {
  // Bilerek yanlış anahtarNo ile, AAD'si kendi içinde doğru bir zarf üretilir.
  const z = belgeyleZarfla(kasa.kasaAcik, Buffer.from(JSON.stringify(icerik)));
  const no = "0123456789abcdef";
  const e = createECDH("prime256v1");
  e.setPrivateKey(Buffer.from(kasa.ozel.d, "base64url"));
  const epk = Buffer.from(z.epk, "base64url");
  const c = createCipheriv("aes-256-gcm", belgeAnahtari(e.computeSecret(epk), epk, Buffer.from(z.kasaAcik, "base64url")), Buffer.from(z.iv, "base64url"));
  c.setAAD(aad({ ...z, anahtarNo: no }));
  const sifre = Buffer.concat([c.update(JSON.stringify(icerik)), c.final(), c.getAuthTag()]).toString("base64url");
  await assert.rejects(zarfAc({ ...z, anahtarNo: no, sifre }, kasa.ozel), /anahtarNo/);
});

test("başka kasanın anahtarı açamaz", async () => {
  await assert.rejects(zarfAc(await zarfla(kimlik(), icerik, kasa.kasaAcik), baska.ozel));
});

test("çözülen ama biçime uymayan içerik reddedilir, hata mesajı içeriği sızdırmaz", async () => {
  const gizli = "MARTI";
  for (const duz of [`${gizli} json degil`, `{"metin":"${gizli}"}`, `{"metin":5,"imza":"${gizli}"}`, `"${gizli}"`, "null"])
    await assert.rejects(zarfAc(belgeyleZarfla(kasa.kasaAcik, Buffer.from(duz)), kasa.ozel), (h: Error) => !`${h.stack}${h.cause}`.includes(gizli));
  const bozukUtf8 = Buffer.concat([Buffer.from('{"metin":"'), Buffer.from([0xff]), Buffer.from('","imza":""}')]);
  await assert.rejects(zarfAc(belgeyleZarfla(kasa.kasaAcik, bozukUtf8), kasa.ozel));
});

test("en uzun metin sınırların içinde kalır ve açılır", async () => {
  for (const harf of ["ş", "漢", "\n", '"']) {
    const uzun = { metin: `a${harf.repeat(EN_UZUN_METIN - 1)}`, imza: "" };
    const z = await zarfla(kimlik(), uzun, kasa.kasaAcik);
    assert.ok(Buffer.from(z.sifre, "base64url").length <= EN_BUYUK_SIFRE_BAYT);
    assert.deepEqual(await zarfAc(z, kasa.ozel), uzun);
  }
});

test("yazarken geçerli olan sınırlar eski mektubu okurken aranmaz", async () => {
  const eski = { metin: "a".repeat(EN_UZUN_METIN + 1), imza: "b".repeat(500) };
  assert.deepEqual(await zarfAc(belgeyleZarfla(kasa.kasaAcik, Buffer.from(JSON.stringify(eski))), kasa.ozel), eski);
});

test("kâğıt anahtar: biçim, gidiş dönüş, hoş görülen yazımlar", async () => {
  const yazi = await kagidaYaz(kasa.ozel);
  assert.match(yazi, /^([0-9A-F]{4} ){17}[0-9A-F]{4}$/);
  for (const y of [yazi, yazi.toLowerCase(), yazi.replaceAll(" ", "-"), yazi.replaceAll(" ", ""), `\n ${yazi.replaceAll(" ", "\r\n")}\t`])
    assert.deepEqual(await kagittanOku(y, kasa.kasaAcik), kasa.ozel);
});

test("kâğıt anahtar: 72 hanenin her birindeki yazım hatası yakalanır", async () => {
  const yazi = (await kagidaYaz(kasa.ozel)).replaceAll(" ", "");
  for (let i = 0; i < yazi.length; i++) {
    const yanlis = yazi.slice(0, i) + (yazi[i] === "8" ? "B" : "8") + yazi.slice(i + 1);
    await assert.rejects(kagittanOku(yanlis, kasa.kasaAcik), /yazım hatası/);
  }
  for (const y of ["", yazi.slice(1), `${yazi}0`, `O${yazi.slice(1)}`]) await assert.rejects(kagittanOku(y, kasa.kasaAcik), /72 hane/);
});

test("kâğıda eksik ya da bozuk özel anahtar basılmaz", async () => {
  for (const d of [undefined, "", "AAAA"]) await assert.rejects(kagidaYaz({ ...kasa.ozel, d }));
});

// SABİT ÖRNEK (uydurma anahtar), kripto.ts'den bağımsız üretildi. Bu test kırılırsa eski mektuplar da açılmıyor demektir: örneği değil kodu düzelt.
const ORNEK_KAGIT = "EA1E 33D6 3964 7029 BC14 AA85 BB8F A365 14D5 5EFF 8F7B E6BA 2F42 3A8D C7C4 150E 41A1 9FAA";
const ORNEK_DOSYA = `{"v":1,"mektupId":"33333333-3333-4333-8333-333333333333","yazanId":"11111111-1111-4111-8111-111111111111","yazanAd":"Ümit Şahin","acilis":"2044-06-15","yazilis":"2026-12-25","okurlar":[{"kimlik":"11111111-1111-4111-8111-111111111111","yazan":"kendim","bildir":false},{"kimlik":"22222222-2222-4222-8222-222222222222","yazan":"baba","bildir":true}],"anahtarNo":"6169995a7778cded","kasaAcik":"BMJocxCV-tlKAQ43SKK5mS3XGR_f-imO9JmQjsMSJOHwbc70lwCVPNHLO6HH8OHRGbxDVFbkxKAcz1fy9rCU3uk","epk":"BA8a-Omy8r2lWADauT-CWvDFS7ixfL1-dd91ANGzURnqW1oAXwgasx6uW0d6PBYnMDFH-F-zvlk-yMZ5ml6-70w","iv":"IDHnr5UtFpgiXlAm","sifre":"vrkfszhjPyNMr7WIleiUALqKgUQgEL7omLQYlVHL7GxnVmoz4vOzwH2hcTi6lN1M15ER2BjHMlqYV4gNuqSwjtueCF80209iw0f1W9W4v-t1do82_3Vo7g"}`;

test("sabit örnek zarf hem kripto.ts ile hem belgeyle açılıyor", async () => {
  const beklenen = { metin: "Canım kızım, bugün 18 yaşındasın. 🎂", imza: "Baban" };
  const z = JSON.parse(ORNEK_DOSYA) as Zarf;
  assert.deepEqual(zarfOku(z), z);
  assert.deepEqual(await zarfAc(z, await kagittanOku(ORNEK_KAGIT, z.kasaAcik)), beklenen);
  assert.deepEqual(belgeyleAc(ORNEK_DOSYA, ORNEK_KAGIT), beklenen);
});

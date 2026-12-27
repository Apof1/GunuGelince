import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { aad, adOku, b64u, b64uCoz, EN_BUYUK_SIFRE_BAYT, EN_COK_OKUR, EN_UZUN_AD, EN_UZUN_IMZA, EN_UZUN_METIN, icerikOku, type Okur, uuidMi, yeniYerKimligi, yerMi, zarfOku } from "./bicim.ts";

const YAZAN = "11111111-1111-4111-8111-111111111111";
const KIZI = "22222222-2222-4222-8222-222222222222";
const okurlar: Okur[] = [
  { kimlik: YAZAN, yazan: "kendim", bildir: false },
  { kimlik: KIZI, yazan: "baba", bildir: true },
];
const zarf = {
  v: 1 as const,
  mektupId: "33333333-3333-4333-8333-333333333333",
  yazanId: YAZAN,
  yazanAd: "Ümit Şahin",
  acilis: "2044-06-15",
  yazilis: "2026-12-25",
  okurlar,
  anahtarNo: "0123456789abcdef",
  kasaAcik: b64u(new Uint8Array(65)),
  epk: b64u(new Uint8Array(65)),
  iv: b64u(new Uint8Array(12)),
  sifre: "AAAA",
};

test("zarfOku geçerli zarfı aynen, yalnızca bilinen alanlarla döndürür", () => {
  assert.deepEqual(zarfOku(zarf), zarf);
  assert.deepEqual(zarfOku({ ...zarf, metin: "gizli", okurlar: okurlar.map((o) => ({ ...o, fazla: 1 })) }), zarf);
});

test("zarfOku bir alanı bile uymayan zarfı reddeder", () => {
  const kotu: Record<string, unknown[]> = {
    v: [2, "1", undefined],
    mektupId: [KIZI.toUpperCase().replace("2", "A"), "", "../x", null],
    yazanId: [KIZI, "x"], // KIZI geçerli UUID, ama "kendim" satırı onun değil
    yazanAd: ["", "a".repeat(201), 5],
    acilis: ["2044-02-30", "15.06.2044", 2044],
    yazilis: ["2026-13-01", undefined],
    anahtarNo: ["0123456789ABCDEF", "0123", null],
    kasaAcik: [b64u(new Uint8Array(64)), "*", null],
    epk: [b64u(new Uint8Array(33)), ""],
    iv: [b64u(new Uint8Array(16)), "AAAAAAAAAAAAAAAA=="],
    sifre: ["", "a b", "A".repeat(EN_BUYUK_SIFRE_BAYT * 1.4 + 1), 5],
    okurlar: [
      null,
      [],
      {},
      [okurlar[1]], // yazan yok
      [okurlar[1], okurlar[0]], // sırasız
      [okurlar[0], okurlar[0]],
      [okurlar[0], { ...okurlar[1], yazan: "kendim" }],
      [{ ...okurlar[0], yazan: "baba" }, okurlar[1]],
      [okurlar[0], { ...okurlar[1], yazan: "amca" }],
      [okurlar[0], { ...okurlar[1], bildir: 1 }],
      [okurlar[0], { ...okurlar[1], kimlik: `${KIZI}|` }],
      [okurlar[0], null],
      [okurlar[0], ...Array.from({ length: EN_COK_OKUR }, () => ({ ...okurlar[1], kimlik: `3${randomUUID().slice(1)}` })).sort((a, b) => (a.kimlik! < b.kimlik! ? -1 : 1))],
    ],
  };
  for (const [ad, degerler] of Object.entries(kotu)) for (const x of degerler) assert.equal(zarfOku({ ...zarf, [ad]: x }), null, `${ad}: ${JSON.stringify(x)?.slice(0, 80)}`);
  for (const x of [null, undefined, "x", 5, [], {}]) assert.equal(zarfOku(x), null);
});

test("zarfOku ad kuralına bakmaz: kural değişse de eski mektup okunur", () => {
  for (const yazanAd of ["Ali <3", "Ali\u0378", " Ali", "a".repeat(EN_UZUN_AD + 1)]) assert.deepEqual(zarfOku({ ...zarf, yazanAd }), { ...zarf, yazanAd });
});

test("yer kimliği geçerli bir UUID'dir ve hesap kimliğiyle karışmaz", () => {
  for (let i = 0; i < 100; i++) {
    const yer = yeniYerKimligi();
    assert.ok(uuidMi(yer) && yerMi(yer), yer);
    assert.equal(yerMi(randomUUID()), false);
  }
});

test("aad belgedeki dizgenin aynısı", () => {
  assert.equal(
    new TextDecoder().decode(aad(zarf)),
    `gunu-gelince|v1|${zarf.mektupId}|${YAZAN}|${Buffer.from("Ümit Şahin").toString("base64url")}|2044-06-15|2026-12-25|0123456789abcdef|${YAZAN}:kendim:0,${KIZI}:baba:1`,
  );
});

test("adOku kırpar, NFC yapar, görünmezleri temizler, harfsiz ya da satırlı adı reddeder", () => {
  assert.equal(adOku("  U\u0308mit "), "Ümit");
  assert.equal(adOku("a".repeat(EN_UZUN_AD)), "a".repeat(EN_UZUN_AD));
  for (const x of ["Ali\u200b", "\u202eAli", "A\u2066l\u00adi", "\ufeffA\u200dli", " \u200b Ali"]) assert.equal(adOku(x), "Ali", JSON.stringify(x));
  assert.equal(adOku("U\u200b\u0308mit"), "Ümit", "görünmez karakter NFC'yi bölemez");
  assert.equal(adOku("Ayşe 2"), "Ayşe 2");
  for (const x of ["", "  ", "\u200b", "\u3164", "...", "🎂", "a/b", "a:b", "a@b.c", "<b>", "a\u0378", "a\ue000", "a\nb", "a\u0000", "a\u2028b", "a".repeat(EN_UZUN_AD + 1), null, 5]) assert.equal(adOku(x), null, JSON.stringify(x));
});

test("base64url: gidiş dönüş, tek yazım", () => {
  for (const n of [1, 2, 3, 12, 65, 256]) {
    const b = Uint8Array.from({ length: n }, (_, i) => 255 - i);
    assert.equal(b64u(b), Buffer.from(b).toString("base64url"));
    assert.deepEqual(b64uCoz(b64u(b)), b);
  }
  for (const s of ["", "AB", "AA==", "A", "A+/A", "AA AA"]) assert.throws(() => b64uCoz(s), s); // "AB": artık bitleri dolu, "AA" ile aynı bayt
});

test("icerikOku sınırları", () => {
  assert.deepEqual(icerikOku({ metin: "a".repeat(EN_UZUN_METIN), imza: "", fazla: 1 }), { metin: "a".repeat(EN_UZUN_METIN), imza: "" });
  for (const x of [null, "x", {}, { metin: "a" }, { metin: "", imza: "" }, { metin: " \n", imza: "" }, { metin: "a".repeat(EN_UZUN_METIN + 1), imza: "" }, { metin: "a", imza: "b".repeat(EN_UZUN_IMZA + 1) }, { metin: 5, imza: "" }])
    assert.equal(icerikOku(x), null);
});

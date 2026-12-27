// Mektup şifresi, docs/BICIM.md'nin birebir karşılığı. Yalnızca WebCrypto; tarayıcı, Worker, Node ve kurtarma aracı aynı dosyayı kullanır.
import { aad, type Baglam, b64u, b64uCoz, type Icerik, type Zarf } from "./bicim.ts";

type Bayt = Uint8Array<ArrayBuffer>;
const EGRI = { name: "ECDH", namedCurve: "P-256" };

const ozet = async (b: Bayt) => new Uint8Array(await crypto.subtle.digest("SHA-256", b));
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

/** BICIM.md "Açma" 1-3. Mühürlerken (tek kullanımlık özel, kasa açık), açarken (kasa özel, epk) çifti verilir; Z aynı çıkar. */
async function mektupAnahtari(ozel: CryptoKey, karsiAcik: Bayt, epk: Bayt, kasaAcik: Bayt): Promise<CryptoKey> {
  // Değişkende duruyor: Worker tipleri "public" alanını "$public" diye tanıyor.
  const ecdh = { name: "ECDH", public: await crypto.subtle.importKey("raw", karsiAcik, EGRI, false, []) };
  const z = await crypto.subtle.deriveBits(ecdh, ozel, 256);
  const info = new Uint8Array([...new TextEncoder().encode("gunu-gelince/v1"), ...epk, ...kasaAcik]);
  const girdi = await crypto.subtle.importKey("raw", z, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info }, girdi, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

/** SHA-256(65 baytlık açık anahtar) ilk 8 baytı, hex. */
export async function anahtarNo(kasaAcik: string): Promise<string> {
  return hex((await ozet(b64uCoz(kasaAcik))).subarray(0, 8));
}

export async function zarfla(b: Omit<Baglam, "v" | "anahtarNo">, icerik: Icerik, kasaAcik: string): Promise<Zarf> {
  const kasa = b64uCoz(kasaAcik);
  const baglam: Baglam = { ...b, v: 1, anahtarNo: await anahtarNo(kasaAcik) };
  const tek = (await crypto.subtle.generateKey(EGRI, false, ["deriveBits"])) as CryptoKeyPair;
  const epk = new Uint8Array((await crypto.subtle.exportKey("raw", tek.publicKey)) as ArrayBuffer);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const k = await mektupAnahtari(tek.privateKey, kasa, epk, kasa);
  const duz = new TextEncoder().encode(JSON.stringify({ metin: icerik.metin, imza: icerik.imza }));
  const sifre = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad(baglam) }, k, duz);
  return { ...baglam, kasaAcik, epk: b64u(epk), iv: b64u(iv), sifre: b64u(new Uint8Array(sifre)) };
}

/** Uymayan her şeyde hata fırlatır. ozel: P-256 ECDH JWK (d, x, y). */
export async function zarfAc(zarf: Zarf, ozel: JsonWebKey): Promise<Icerik> {
  // anahtarNo AAD'de, kasaAcik info'da: ikisinin birbirini tuttuğunu şifre çözme tek başına göstermez.
  if ((await anahtarNo(zarf.kasaAcik)) !== zarf.anahtarNo) throw new Error("anahtarNo uyuşmuyor");
  const epk = b64uCoz(zarf.epk);
  const d = await crypto.subtle.importKey("jwk", ozel, EGRI, false, ["deriveBits"]);
  const k = await mektupAnahtari(d, epk, epk, b64uCoz(zarf.kasaAcik));
  const duz = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64uCoz(zarf.iv), additionalData: aad(zarf) }, k, b64uCoz(zarf.sifre));
  // Uzunluk sınırları (icerikOku) bilerek aranmaz: sınır ileride değişirse eski mektup yine açılsın.
  try {
    const { metin, imza } = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(duz)) as Record<string, unknown>;
    if (typeof metin === "string" && typeof imza === "string") return { metin, imza };
  } catch {} // JSON.parse hatası mektubun bir parçasını mesajına koyar, dışarı çıkmasın
  throw new Error("mektup içeriği geçersiz");
}

/** Kâğıda basılan biçim: d (32 bayt) + SHA-256(d) ilk 4 baytı, büyük harf hex, 4'lü gruplar. */
export async function kagidaYaz(ozel: JsonWebKey): Promise<string> {
  const d = b64uCoz(ozel.d ?? "");
  if (d.length !== 32) throw new Error("özel anahtar 32 bayt olmalı");
  const yazi = hex(d) + hex((await ozet(d)).subarray(0, 4));
  return yazi.toUpperCase().match(/.{4}/g)!.join(" ");
}

/** Kâğıttaki yazıyı ve zarftaki açık anahtarı JWK'ye çevirir. Boşluk, tire, küçük harf hoş görülür; sağlama tutmazsa hata. */
export async function kagittanOku(yazi: string, kasaAcik: string): Promise<JsonWebKey> {
  const temiz = yazi.replace(/[\s-]/g, "").toLowerCase();
  if (!/^[0-9a-f]{72}$/.test(temiz)) throw new Error("kâğıt anahtar 72 hane olmalı (0-9, A-F)");
  const d = Uint8Array.from(temiz.slice(0, 64).match(/../g)!, (x) => parseInt(x, 16));
  if (hex((await ozet(d)).subarray(0, 4)) !== temiz.slice(64)) throw new Error("kâğıt anahtarda yazım hatası var");
  const acik = b64uCoz(kasaAcik);
  if (acik.length !== 65) throw new Error("kasaAcik 65 bayt olmalı");
  return { kty: "EC", crv: "P-256", d: b64u(d), x: b64u(acik.subarray(1, 33)), y: b64u(acik.subarray(33)) };
}

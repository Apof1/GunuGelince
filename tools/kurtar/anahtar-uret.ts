// Anahtarlar terminale yazılmaz: ekran geçmişinde, günlükte, kabuk geçmişinde kalmasınlar. Anlatımı: OKU.md
//   node tools/kurtar/anahtar-uret.ts              yayın günü BİR KEZ: kasa ve VAPID anahtarı, kâğıda basılacak sayfa
//   node tools/kurtar/anahtar-uret.ts --kagittan   sunucudaki kasa anahtarı kaybolduysa: kâğıttaki 72 haneden yeniden yapar
//   node tools/kurtar/anahtar-uret.ts --vapid      yalnızca yeni VAPID (bildirim) anahtarı, kasaya dokunmaz
import { createECDH, randomUUID } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { b64u, b64uCoz } from "../../shared/bicim.ts";
import { anahtarNo, kagidaYaz, kagittanOku, zarfAc, zarfla } from "../../shared/kripto.ts";
import { gunYaz, UYGULAMA_ADI } from "../../shared/metin.ts";
import { istanbulGunu } from "../../shared/tarih.ts";

const { kagittan, vapid } = parseArgs({ options: { kagittan: { type: "boolean" }, vapid: { type: "boolean" } } }).values;
if (kagittan && vapid) throw new Error("--kagittan ve --vapid birlikte kullanılmaz");
const windows = process.platform === "win32";

let klasor = "";
/** Proje klasörü buluta eşitlenen bir yerde olabilir (OneDrive gibi), bu yüzden geçici klasöre yazılır. */
function yaz(ad: string, icerik: string): string {
  klasor ||= mkdtempSync(join(tmpdir(), "gunu-gelince-"));
  writeFileSync(join(klasor, ad), icerik, { mode: 0o600, flag: "wx" });
  return join(klasor, ad);
}
const gir = (ad: "KASA_OZEL_ANAHTAR" | "VAPID_OZEL_ANAHTAR", yol: string) => {
  const komut = `npx wrangler secret put ${ad} -c workers/kasa/wrangler.jsonc < "${yol}"`;
  return `   ${windows ? `cmd /c '${komut}'` : komut}`;
};
const NEREDE = windows ? "PowerShell'de, proje klasöründeyken" : "proje klasöründeyken";
const sil = () => `Klasörü SİL. Silinmezse anahtar bu bilgisayarda açıkta kalır:
   ${windows ? `Remove-Item -Recurse -Force '${klasor}'` : `rm -rf '${klasor}'`}`;

async function uret() {
  const cift = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const { kty, crv, d, x, y } = (await crypto.subtle.exportKey("jwk", cift.privateKey)) as JsonWebKey & { x: string; y: string };
  return { kty, crv, d, x, y };
}

/** 72 haneyi ekrana basmadan okur, yalnızca kaç hane yazıldığını gösterir. Boru ile de verilebilir. */
async function gizliOku(): Promise<string> {
  const girdi = process.stdin.setEncoding("utf8");
  let yazi = "";
  if (!girdi.isTTY) {
    for await (const p of girdi) yazi += p;
    return yazi;
  }
  console.log("Kâğıttaki 72 haneyi yaz. Haneler görünmez, yalnızca sayısı görünür. Yanlışı geri tuşuyla sil, çıkmak için Ctrl+C.");
  girdi.setRawMode(true);
  try {
    for await (const p of girdi) {
      for (const c of p as string) {
        if (c === "\u0003") throw new Error("vazgeçildi");
        if (c === "\b" || c === "\u007f") yazi = yazi.slice(0, -1);
        else if (/[0-9a-f]/i.test(c) && yazi.length < 72) yazi += c;
      }
      process.stdout.write(`\r${yazi.length}/72 `);
      if (yazi.length === 72) return yazi;
    }
    return yazi;
  } finally {
    girdi.setRawMode(false);
    process.stdout.write("\n");
  }
}

async function kagittanYap(): Promise<void> {
  const yazi = await gizliOku();
  const e = createECDH("prime256v1");
  let kasa: JsonWebKey, no: string;
  try {
    const d = Buffer.from(yazi.replace(/[\s-]/g, "").slice(0, 64), "hex");
    e.setPrivateKey(d.length === 32 ? d : Buffer.alloc(32, 1)); // eksikse nedenini kagittanOku söyler
    const acik = b64u(new Uint8Array(e.getPublicKey()));
    [kasa, no] = [await kagittanOku(yazi, acik), await anahtarNo(acik)];
  } catch (x) {
    const neden = x instanceof Error && x.message.startsWith("kâğıt") ? x.message : "kâğıt anahtarda yazım hatası var";
    console.error(`Olmadı: ${neden}. Hiçbir dosya yazılmadı, yeniden çalıştır.`);
    process.exit(1);
  }
  const yol = yaz("kasa.anahtar.json", JSON.stringify(kasa));
  console.log(`Kâğıttaki anahtarın numarası: ${no}

1. Bu numara kâğıtta yazan numarayla ve yedek dosyalarındaki "anahtarNo" ile aynı mı bak. Değilse DUR, girme.

2. Anahtarı sunucuya gir (${NEREDE}):
${gir("KASA_OZEL_ANAHTAR", yol)}

3. ${sil()}`);
}

async function vapidYap(): Promise<void> {
  const yol = yaz("vapid.anahtar.json", JSON.stringify(await uret()));
  console.log(`Yeni bildirim (VAPID) anahtarı üretildi. Mektuplarla ilgisi yoktur, kasanın anahtarı değişmez.
Girilince eski telefon bildirimleri durur: herkes uygulamadan bildirimi yeniden açmalı. E-postalar etkilenmez.

1. Anahtarı sunucuya gir (${NEREDE}):
${gir("VAPID_OZEL_ANAHTAR", yol)}

2. ${sil()}`);
}

async function hepsiniYap(): Promise<void> {
  const kasa = await uret();
  const kasaAcik = b64u(new Uint8Array([4, ...b64uCoz(kasa.x), ...b64uCoz(kasa.y)]));
  const kagit = await kagidaYaz(kasa);
  const bugun = istanbulGunu(Date.now());

  // Kâğıt, sunucuya girilmeden önce bu mektupla denenir.
  const icerik = { metin: "Bu yazıyı okuyorsan kâğıttaki anahtar doğru.", imza: UYGULAMA_ADI };
  const yazanId = randomUUID();
  const deneme = await zarfla({ mektupId: randomUUID(), yazanId, yazanAd: "Deneme mektubu", acilis: bugun, yazilis: bugun, okurlar: [{ kimlik: yazanId, yazan: "kendim", bildir: false }] }, icerik, kasaAcik);

  const sayfa = `<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Kasa anahtarı</title>
<style>
@page { size: A4; margin: 16mm; }
body { max-width: 178mm; margin: 0 auto; font: 10.5pt/1.45 Arial, sans-serif; color: #000; background: #fff; }
h1 { margin: 0; font-size: 19pt; }
h2 { margin: 5mm 0 1mm; font-size: 12.5pt; }
p, ol { margin: 0 0 2mm; }
ol { padding-left: 6mm; }
.anahtar { margin: 5mm 0 2mm; padding: 5mm; border: 2px solid #000; font: 700 20pt/1.7 Consolas, "Courier New", monospace; text-align: center; word-spacing: .3em; }
.anahtar span { display: block; }
code { font: 9pt/1.4 Consolas, "Courier New", monospace; overflow-wrap: anywhere; }
</style>
</head>
<body>
<h1>${UYGULAMA_ADI}: kasa anahtarı</h1>
<p>Basıldığı gün: <b>${gunYaz(bugun)}</b>. Anahtar numarası: <b><code>${deneme.anahtarNo}</code></b></p>
<div class="anahtar">${kagit.match(/(\w{4} ?){6}/g)!.map((s) => `<span>${s}</span>`).join("")}</div>
<p>72 hane. Yalnızca 0-9 ve A-F vardır: yuvarlak olan her zaman sıfırdır, O harfi yoktur. Son 8 hane yazım hatasını yakalamak içindir.</p>
<h2>Bu kâğıt ne?</h2>
<p>${UYGULAMA_ADI}, ileri bir tarihte açılacak mektupları şifreli saklayan bir uygulamadır. Bu anahtar o mektupların tümünü açar. Uygulama bir gün çalışmazsa mektuplar bu kâğıt ve yedek dosyalarıyla geri gelir. Kâğıt kaybolur, sunucudaki anahtar da giderse mektuplar bir daha açılamaz.</p>
<h2>Nasıl saklanır?</h2>
<ol>
<li>Kapalı zarfta, ateşten ve sudan uzakta. Zarfın üstüne “${UYGULAMA_ADI} kasa anahtarı, atma” ve bugünün tarihini yaz.</li>
<li>Yedek dosyalarıyla aynı yerde ya da aynı kişide durmasın: ikisini birden ele geçiren her mektubu okur.</li>
<li>Fotoğrafı ve ekran görüntüsü alınmaz, telefonda ya da mesajla kimseye söylenmez.</li>
</ol>
<h2>Mektuplar nasıl açılır?</h2>
<ol>
<li>Yedek dosyalarını bul. Her mektup, adı <code>.json</code> ile biten ayrı bir dosyadır.</li>
<li>Yedeklerin yanındaki <code>kurtar.html</code> dosyasını bilgisayarda çift tıklayarak aç. İnternet gerekmez.</li>
<li>Yukarıdaki 72 haneyi yaz, dosyaları seç, “Mektubu aç”a bas.</li>
</ol>
<h2>kurtar.html yoksa (bilgisayardan anlayan biri için)</h2>
<p>Kullanılan her şey yayımlanmış standarttır: P-256 ECDH, HKDF-SHA-256, AES-256-GCM, base64url (dolgusuz). “+” baytları art arda eklemektir; epk, kasaAcik, iv ve sifre dosyadan base64url çözülerek alınır.</p>
<p><code>
d = yukarıdaki ilk 64 hane (32 bayt özel anahtar); son 8 hane = SHA-256(d) ilk 4 baytı<br>
Z = ECDH(d, epk), X koordinatı, 32 bayt<br>
K = HKDF-SHA-256(girdi Z, tuz boş, info = "gunu-gelince/v1" + epk + kasaAcik, 32 bayt)<br>
AAD = gunu-gelince|v1|mektupId|yazanId|base64url(yazanAd)|acilis|yazilis|anahtarNo|okurlar<br>
okurlar = dosyadaki sırayla kimlik:yazan:1 (bildir doğruysa) ya da kimlik:yazan:0, virgülle ayrılmış<br>
düz metin = AES-256-GCM-Aç(K, iv, sifre, AAD); sifre'nin son 16 baytı etikettir; sonuç {"metin","imza"} JSON'u
</code></p>
</body>
</html>
`;

  // Aynı deneme burada, sayfaya gerçekten yazılmış haneleri okuyarak yapılır: tutmazsa hiçbir dosya yazılmaz.
  const basilan = sayfa.match(/<div class="anahtar">(.*?)<\/div>/)![1]!.replace(/<[^>]+>/g, " ");
  await zarfAc(deneme, await kagittanOku(basilan, kasaAcik));

  const kagitYolu = yaz("kagit-anahtar.html", sayfa);
  const denemeYolu = yaz("deneme-mektubu.json", JSON.stringify(deneme));
  const kasaYolu = yaz("kasa.anahtar.json", JSON.stringify(kasa));
  const vapidYolu = yaz("vapid.anahtar.json", JSON.stringify(await uret()));

  console.log(`Anahtar üretildi, numarası ${deneme.anahtarNo}. Anahtarın kendisi yalnızca bu geçici klasörde:
  ${klasor}

DUR: Kasada zaten mektup varsa bu anahtarı girme, eski mektuplar açılmaz olur.

1. Bu sayfayı tarayıcıda aç ve yazdır. PDF olarak kaydetme, fotoğrafını çekme:
   ${kagitYolu}

2. Kâğıdı dene. tools/kurtar/kurtar.html dosyasını aç, anahtarı KÂĞITTAN bakarak yaz, şu dosyayı seç:
   ${denemeYolu}
   "${icerik.metin}" yazısını görmeden devam etme.

3. Anahtarları sunucuya gir (${NEREDE}). "Yeni Worker oluşturulsun mu" sorusu çıkarsa evet:
${gir("KASA_OZEL_ANAHTAR", kasaYolu)}
${gir("VAPID_OZEL_ANAHTAR", vapidYolu)}

4. ${sil()}`);
}

await (kagittan ? kagittanYap() : vapid ? vapidYap() : hepsiniYap());

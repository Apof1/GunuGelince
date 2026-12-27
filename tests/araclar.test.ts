// tools/kurtar araçları. Üretilen anahtarlar uydurmadır, geçici klasörle birlikte silinir. Uzağa bağlanılmaz.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { getPlatformProxy } from "wrangler";
import { b64u, b64uCoz, yeniYerKimligi, zarfOku } from "../shared/bicim.ts";
import { anahtarNo, kagidaYaz, kagittanOku, zarfAc, zarfla } from "../shared/kripto.ts";
import { denemeAnahtari } from "../tools/duzenek.ts";
import { kurtarHtml } from "../tools/kurtar/derle.ts";
import type { KasaEnv } from "../workers/kasa/ortam.ts";

const klasor = mkdtempSync(join(tmpdir(), "araclar-"));
after(() => rmSync(klasor, { recursive: true, force: true }));
const calistir = (dosya: string, ...a: string[]) => spawnSync(process.execPath, [dosya, ...a], { encoding: "utf8", env: { ...process.env, CI: "1", TEMP: klasor, TMP: klasor, TMPDIR: klasor } });
/** wrangler d1, yerel depoda. */
function d1(depo: string, ayar: "kasa" | "web", ...a: string[]): string {
  const r = calistir("node_modules/wrangler/bin/wrangler.js", "d1", ...a, "-c", ayar === "kasa" ? "workers/kasa/wrangler.deneme.jsonc" : "workers/web/wrangler.jsonc", "--local", "--persist-to", depo);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return r.stdout;
}
const uretAcik = async (): Promise<string> => {
  const cift = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  return b64u(new Uint8Array((await crypto.subtle.exportKey("raw", cift.publicKey)) as ArrayBuffer));
};

test("depodaki kurtar.html güncel", async () => {
  assert.ok(readFileSync("tools/kurtar/kurtar.html", "utf8") === (await kurtarHtml()), "yeniden üret: node tools/kurtar/derle.ts");
});

test("anahtar-uret: kâğıttaki haneler çalışır, anahtar ekrana yazılmaz, dosyalar proje dışında", async () => {
  const r = calistir("tools/kurtar/anahtar-uret.ts");
  assert.equal(r.status, 0, r.stderr);
  const cikti = join(klasor, readdirSync(klasor).find((x) => x.startsWith("gunu-gelince-"))!);
  const oku = (ad: string) => readFileSync(join(cikti, ad), "utf8");
  assert.deepEqual(readdirSync(cikti).sort(), ["deneme-mektubu.json", "kagit-anahtar.html", "kasa.anahtar.json", "vapid.anahtar.json"]);
  const [kasa, vapid] = [JSON.parse(oku("kasa.anahtar.json")), JSON.parse(oku("vapid.anahtar.json"))];
  assert.notEqual(kasa.d, vapid.d);

  const haneler = oku("kagit-anahtar.html").match(/<div class="anahtar">(.*?)<\/div>/)![1]!.replace(/<[^>]+>/g, " ");
  const deneme = zarfOku(JSON.parse(oku("deneme-mektubu.json")))!;
  const kagittan = await kagittanOku(haneler, deneme.kasaAcik);
  assert.deepEqual(kagittan, kasa, "kâğıt ile sunucuya girilecek anahtar aynı");
  assert.match((await zarfAc(deneme, kagittan)).metin, /kâğıttaki anahtar doğru/);
  assert.ok(oku("kagit-anahtar.html").includes(deneme.anahtarNo));

  const ekran = r.stdout + r.stderr;
  const hex = (await kagidaYaz(kasa)).slice(0, 9);
  for (const gizli of [kasa.d, vapid.d, hex, hex.replace(" ", ""), hex.replace(" ", "").toLowerCase()]) assert.ok(!ekran.includes(gizli), "anahtar ekrana yazılmış");
  // Biri bu dosyaları projeye taşırsa da depoya girmesin.
  assert.equal(execFileSync("git", ["check-ignore", "--no-index", "kagit-anahtar.html", "kasa.anahtar.json", "vapid.anahtar.json", "yedek-al/x.json"], { encoding: "utf8" }).trim().split("\n").length, 4);
});

test("anahtar-uret --kagittan: kâğıttan sunucunun anahtarı, görünmeyen girişle; --vapid kasaya dokunmaz", async () => {
  const oncekiler = new Set(readdirSync(klasor));
  const yeniler = () => readdirSync(klasor).filter((x) => x.startsWith("gunu-gelince-") && !oncekiler.has(x) && oncekiler.add(x));
  const kasa = await denemeAnahtari();
  const { d: ozel, x, y } = kasa;
  const kagit = await kagidaYaz(kasa);
  const no = await anahtarNo(b64u(new Uint8Array([4, ...b64uCoz(x!), ...b64uCoz(y!)])));
  // Terminal taklidi: geri tuşu, satır sonu ve tanınmayan harf de basılır.
  const terminal = `import { PassThrough } from "node:stream"; const g = new PassThrough(); g.isTTY = true; const ham = []; g.setRawMode = (x) => ham.push(x);
    Object.defineProperty(process, "stdin", { value: g }); process.on("exit", () => console.log("ham:" + ham)); for (const c of process.env.TUSLAR) g.write(c);`;
  const kos = (secenek: string, girdi: string, tty: boolean) =>
    spawnSync(process.execPath, [...(tty ? ["--import", `data:text/javascript,${encodeURIComponent(terminal)}`] : []), "tools/kurtar/anahtar-uret.ts", secenek], { encoding: "utf8", input: girdi, env: { ...process.env, TEMP: klasor, TMP: klasor, TMPDIR: klasor, TUSLAR: girdi } });

  for (const [girdi, tty] of [[kagit, false], [`F\b${kagit.slice(0, 30)}O\r7\u007f${kagit.slice(30)}`, true]] as const) {
    const r = kos("--kagittan", girdi, tty);
    assert.equal(r.status, 0, r.stderr);
    const [cikan] = yeniler();
    assert.deepEqual(readdirSync(join(klasor, cikan!)), ["kasa.anahtar.json"]);
    assert.deepEqual(JSON.parse(readFileSync(join(klasor, cikan!, "kasa.anahtar.json"), "utf8")), kasa);
    assert.ok(r.stdout.includes(no) && r.stdout.includes("secret put KASA_OZEL_ANAHTAR") && !r.stdout.includes("VAPID"));
    for (const gizli of [ozel!, kagit.slice(0, 9), kagit.slice(-9)]) assert.ok(!(r.stdout + r.stderr).includes(gizli), "anahtar ekranda");
    if (tty) assert.match(r.stdout, /72\/72[\s\S]*ham:true,false/);
  }
  for (const [girdi, neden] of [[kagit.slice(5), /72 hane/], [`${kagit.slice(0, -1)}${kagit.endsWith("0") ? "1" : "0"}`, /yazım hatası/], ["F".repeat(72), /yazım hatası/]] as const) {
    const r = kos("--kagittan", girdi, false);
    assert.equal(r.status, 1);
    assert.match(r.stderr, neden);
    assert.deepEqual(yeniler(), []);
  }
  const r = kos("--vapid", "", false);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readdirSync(join(klasor, yeniler()[0]!)), ["vapid.anahtar.json"]);
  assert.ok(r.stdout.includes("secret put VAPID_OZEL_ANAHTAR") && !r.stdout.includes("KASA_OZEL_ANAHTAR"));
});

test("yedek-al: kimlik veritabanı tarihli dosyayla alınır, boş veritabanına geri konur; kısa ömürlü tablolar alınmaz", () => {
  const [depo, hedef, yeniDepo] = [join(klasor, "kimlik1"), join(klasor, "kimlik-yedek"), join(klasor, "kimlik2")];
  const al = () => calistir("tools/kurtar/yedek-al.ts", hedef, "--local", "--persist-to", depo);
  const dosyalar = () => readdirSync(hedef).filter((x) => x.startsWith("kimlik-"));
  d1(depo, "kasa", "migrations", "apply", "MEKTUPLAR");
  d1(depo, "web", "migrations", "apply", "KIMLIK");
  let r = al();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /kimlik veritabanı .* alınamadı ya da boş/);
  assert.deepEqual(dosyalar(), [], "boş veritabanı yedek sayılmaz");

  const kayitlar = [
    "INSERT INTO uye (id, ad, eposta) VALUES ('u1', 'D''Arc; -- ğ', 'a@deneme.example'), ('u2', 'Selin', 'b@deneme.example')",
    "INSERT INTO gecis (id, uye_id, ad, acik_anahtar, sayac, olusturma_ms) VALUES ('g1', 'u1', 'iPhone', 'AA--BB', 3, 1798150526736)",
    "INSERT INTO kurtarma_kodu (ozet, uye_id) VALUES ('kod-ozeti', 'u1')",
    "INSERT INTO kisi (id, sahip, hedef_id, hesap_id, ad, iliski, ben, kayit_sahibi, bagli_ms) VALUES ('k1', 'u1', 'yer', 'u2', 'Çocuk', 'cocuk', 'baba', 'u1', 5), ('k2', 'u1', 'yer2', NULL, 'Doğacak', 'cocuk', 'baba', 'u1', NULL)",
    "INSERT INTO oturum (ozet, uye_id, dogrulama_ms, bitis_ms) VALUES ('oturum-ozeti', 'u1', 1, 2)",
  ];
  d1(depo, "web", "execute", "KIMLIK", "--command", kayitlar.join("; "));
  r = al();
  assert.equal(r.status, 0, r.stderr);
  const [dosya] = dosyalar();
  assert.match(dosya!, /^kimlik-\d{4}(-\d\d){5}\.sql$/);
  assert.ok(r.stdout.includes(dosya!));
  assert.ok(!readFileSync(join(hedef, dosya!), "utf8").includes("oturum"));

  d1(yeniDepo, "web", "migrations", "apply", "KIMLIK");
  d1(yeniDepo, "web", "execute", "KIMLIK", "--file", join(hedef, dosya!));
  const dok = (x: string) => JSON.parse(d1(x, "web", "execute", "KIMLIK", "--json", "--command", ["uye", "gecis", "kurtarma_kodu", "kisi"].map((t) => `SELECT * FROM ${t}`).join("; "))).map((x: any) => x.results);
  assert.deepEqual(dok(yeniDepo), dok(depo));
});

test("yedek-al: indirir, var olanı yeniden indirmez, eksik, bozuk, kayıp ve takılmış olanı söyler, sağlam kopyayı ezmez", async () => {
  const [depo, hedef] = [join(klasor, "depo"), join(klasor, "yedek")];
  /** npm start'ın kullandığıyla aynı yerel depo; yedek-al çalışırken kapalı olmalı. */
  const depoda = async (is: (env: KasaEnv) => Promise<unknown>) => {
    const p = await getPlatformProxy<KasaEnv & Record<string, unknown>>({ configPath: "workers/kasa/wrangler.deneme.jsonc", persist: { path: join(depo, "v3") }, envFiles: [] });
    await is(p.env).finally(() => p.dispose());
  };
  const acik = await uretAcik();
  const yazanId = randomUUID() as string;
  const [saglam, bozuk, eksik] = await Promise.all(
    [1, 2, 3].map(() => zarfla({ mektupId: randomUUID(), yazanId, yazanAd: "Kerem", acilis: "2044-12-25", yazilis: "2026-12-25", okurlar: [{ kimlik: yazanId, yazan: "kendim", bildir: false }] }, { metin: "x", imza: "" }, acik)),
  );
  const yol = (z = saglam!) => `mektuplar/${yazanId}/${z.mektupId}.json`;
  const koy = (env: KasaEnv, z: typeof saglam, govde = JSON.stringify(z)) => env.YEDEK.put(yol(z), govde);
  await depoda(async (env) => {
    // Aracın okuduğu sütunlar kadar tablo yeter.
    await env.MEKTUPLAR.batch(["CREATE TABLE mektup (yazan_id, id, iv, sifre)", "CREATE TABLE bekleyen (muhur_ms)", "CREATE TABLE onarim (id)"].map((x) => env.MEKTUPLAR.prepare(x)));
    for (const z of [saglam!, bozuk!, eksik!]) await env.MEKTUPLAR.prepare("INSERT INTO mektup VALUES (?, ?, ?, ?)").bind(z.yazanId, z.mektupId, z.iv, z.sifre).run();
    await env.MEKTUPLAR.prepare("INSERT INTO bekleyen VALUES (?)").bind(Date.now() - 60_000).run(); // sıradaki cron'u bekliyor, uyarı değil
    await koy(env, saglam);
    await koy(env, bozuk, JSON.stringify(bozuk).slice(0, -20));
  });

  const al = () => calistir("tools/kurtar/yedek-al.ts", hedef, "--local", "--persist-to", depo);
  // Kimlik veritabanı bu testte yok, o uyarı dışındakilere bakılır.
  const uyarilar = (r: { stderr: string }) => r.stderr.split("\n").filter((x) => x && !x.includes("kimlik veritabanı"));
  let r = al();
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout, /3 mühürlü mektup: 1 yeni indirildi, 0 zaten vardı, 2 sorunlu/);
  assert.match(r.stderr, new RegExp(`BOZUK: ${yol(bozuk)}`));
  assert.match(r.stderr, new RegExp(`EKSİK: ${yol(eksik)}`));
  assert.deepEqual(readdirSync(join(hedef, "mektuplar", yazanId)), [`${saglam!.mektupId}.json`], "bozuk ve yarım dosya bırakılmaz");
  assert.deepEqual(JSON.parse(readFileSync(join(hedef, yol()), "utf8")), saglam);

  // Yedekteki kopya bozulsa bile bilgisayardaki sağlam kopya kalır; bilgisayardaki bozulursa yeniden iner.
  await depoda((env) => Promise.all([koy(env, eksik), koy(env, bozuk), koy(env, saglam, "{}")]));
  writeFileSync(join(hedef, yol(bozuk)), "yarım");
  r = al();
  assert.match(r.stdout, /3 mühürlü mektup: 2 yeni indirildi, 1 zaten vardı, 0 sorunlu/);
  assert.deepEqual(uyarilar(r), []);
  for (const z of [saglam, bozuk, eksik]) assert.deepEqual(JSON.parse(readFileSync(join(hedef, yol(z)), "utf8")), z);

  // Diskte tek harfi bozulmuş, boyu ve biçimi aynı kopya da fark edilir.
  writeFileSync(join(hedef, yol(bozuk)), JSON.stringify({ ...bozuk!, sifre: (bozuk!.sifre[0] === "A" ? "B" : "A") + bozuk!.sifre.slice(1) }));
  // Veritabanından kaybolan mektup ve takılmış mühür söylenir, eldeki kopyaya dokunulmaz.
  await depoda((env) => env.MEKTUPLAR.batch([env.MEKTUPLAR.prepare("DELETE FROM mektup WHERE id = ?").bind(eksik!.mektupId), env.MEKTUPLAR.prepare("UPDATE bekleyen SET muhur_ms = 1"), env.MEKTUPLAR.prepare("INSERT INTO onarim VALUES ('x')"), env.MEKTUPLAR.prepare("UPDATE mektup SET sifre = 'x' WHERE id = ?").bind(saglam!.mektupId)]));
  r = al();
  assert.equal(r.status, 1);
  assert.match(r.stdout, /2 mühürlü mektup: 1 yeni indirildi, 1 zaten vardı, 0 sorunlu/);
  assert.deepEqual(JSON.parse(readFileSync(join(hedef, yol(bozuk)), "utf8")), bozuk);
  assert.match(r.stderr, /1 mektup onarım sırasında/);
  assert.match(r.stderr, new RegExp(`veritabanındaki 1 mektup yedektekinden farklı.*\\n +${yol(saglam)}`));
  assert.match(r.stderr, /süresi dolmuş 1 mektup henüz mühürlenememiş/);
  assert.match(r.stderr, /şu 1 mektubun kopyası burada var ama veritabanında yok/);
  assert.ok(r.stderr.includes(eksik!.mektupId) && !r.stderr.includes(bozuk!.mektupId));
  assert.deepEqual(JSON.parse(readFileSync(join(hedef, yol(eksik)), "utf8")), eksik);
});

test("geri-yukle: ürettiği SQL gerçek şemaya wrangler ile girer; en uzun mektup, tuhaf ad; uymayan dosya atlanır", async () => {
  const [depo, yedek] = [join(klasor, "depo2"), join(klasor, "geri")];
  mkdirSync(yedek);
  const kasaAcik = await uretAcik();
  const yazanId = "11111111-1111-4111-8111-111111111111";
  const damga = "a--b".repeat(11).slice(0, 43); // base64url içinde "--" geçebilir, SQL yorumu sanılmamalı
  const okurlar = [{ kimlik: yazanId, yazan: "kendim" as const, bildir: false }, { kimlik: yeniYerKimligi(), yazan: "baba" as const, bildir: true }].sort((a, b) => (a.kimlik < b.kimlik ? -1 : 1));
  const z = { ...(await zarfla({ mektupId: randomUUID(), yazanId, yazanAd: "D'Arc;\nDROP TABLE mektup -- ğ", acilis: "2044-12-25", yazilis: "2026-12-25", okurlar }, { metin: "漢".repeat(20_000), imza: "" }, kasaAcik)), sifre: "A--".repeat(46_666), muhurMs: 5, damga };
  const yaz = (ad: string, x: unknown) => writeFileSync(join(yedek, ad), JSON.stringify(x));
  yaz("iyi.json", z);
  yaz("ayni-kopya.json", z);
  const kotu = { ad: { ...z, yazanAd: "" }, damga: { ...z, damga: "x'); DELETE FROM mektup; --" }, damgasiz: { ...z, damga: undefined }, zaman: { ...z, muhurMs: "1); --" }, no: { ...z, anahtarNo: "0123456789abcdef" }, oku: { ...z, okurlar: [{ ...okurlar[0], yazan: "'" }] }, bos: null };
  for (const [ad, x] of Object.entries(kotu)) yaz(`kotu-${ad}.json`, x);

  const uret = () => calistir("tools/kurtar/geri-yukle.ts", yedek, "--local", "--persist-to", depo); // depo boş: kimlik veritabanı da yok
  const r = uret();
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^1 mektup, 0 adres yazıldı, 7 dosya atlandı/);
  assert.match(r.stderr, /UYARI: kimlik veritabanı \(KIMLIK\) okunamadı/);
  for (const ad of Object.keys(kotu)) assert.match(r.stderr, new RegExp(`ATLANDI.*kotu-${ad}\\.json`));
  const sql = readFileSync(join(yedek, "geri-yukle.sql"), "utf8");
  assert.ok(sql.split("\n").every((x) => x.length < 100_000), "D1'in ifade sınırı");

  // Şüphe varsa SQL hiç yazılmaz, öncekinin dosyası da kalmaz.
  const durur = (ad: string, x: unknown, neden: RegExp) => {
    yaz(ad, x);
    const r = uret();
    assert.equal(r.status, 1);
    assert.match(r.stderr, neden);
    assert.ok(!existsSync(join(yedek, "geri-yukle.sql")), ad);
    rmSync(join(yedek, ad));
  };
  durur("oynanmis-kopya.json", { ...z, acilis: "2027-01-01" }, /DUR: aynı mektubun birbirinden farklı iki kopyası var[\s\S]*iyi\.json\n.*oynanmis-kopya\.json/);
  const baska = await zarfla({ ...z, mektupId: randomUUID() }, { metin: "x", imza: "" }, await uretAcik());
  for (const satir of [`${z.anahtarNo}: 2 dosya`, `${baska.anahtarNo}: 1 dosya\\n +baska-anahtar\\.json`]) durur("baska-anahtar.json", { ...baska, muhurMs: 5, damga }, new RegExp(`DUR: dosyalar farklı anahtarlarla yazılmış[\\s\\S]*${satir}`));

  writeFileSync(join(klasor, "uygula.sql"), sql);
  d1(depo, "kasa", "migrations", "apply", "MEKTUPLAR");
  d1(depo, "kasa", "execute", "MEKTUPLAR", "--file", join(klasor, "uygula.sql"));
  const [o] = JSON.parse(d1(depo, "kasa", "execute", "MEKTUPLAR", "--json", "--command", "SELECT * FROM onarim"));
  assert.deepEqual(o.results.map((x: any) => ({ ...x, json: JSON.parse(x.json) })), [{ yazan_id: yazanId, id: z.mektupId, json: z, hazir: 1 }], "yedek dosyası eksiksiz, onarım tablosunda");
});

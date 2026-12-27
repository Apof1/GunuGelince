// Açılış anı her yıl aynı kuralla: Istanbul'da gün başı. Bir de biçim v1'in yıllar sonra da açıldığının kanıtı.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { type Zarf, zarfOku } from "../shared/bicim.ts";
import { kagittanOku, zarfAc, zarfla } from "../shared/kripto.ts";
import { kur } from "../tools/duzenek.ts";
import { GONDERIM, MUHUR, YAZILIS } from "./yardim.ts";

const d = await kur();
after(() => d.kapat());
const { KASA } = d.webEnv;

test("Istanbul'da günden 1 saniye önce kapalı, gün başında açık", async () => {
  // gün -> o günün başı (UTC): beklenen an elle yazılı, koddaki gün hesabından alınmaz.
  const anlar = {
    "2027-01-01": "2026-12-31T21:00:00Z",
    "2027-07-15": "2027-07-14T21:00:00Z",
    "2028-02-29": "2028-02-28T21:00:00Z",
    "2028-03-01": "2028-02-29T21:00:00Z",
    "2044-02-29": "2044-02-28T21:00:00Z",
    "2044-12-25": "2044-12-24T21:00:00Z",
    "2045-01-01": "2044-12-31T21:00:00Z",
    "2100-03-01": "2100-02-28T21:00:00Z", // 2100'de 29 Şubat yok
    "2126-12-25": "2126-12-24T21:00:00Z", // en uzak
  };
  await d.saat(GONDERIM);
  const { kasaAcik } = await KASA.acikAnahtar();
  const yazanId = randomUUID() as string;
  const zarflar = new Map<string, string>();
  for (const acilis of Object.keys(anlar)) {
    const z = await zarfla({ mektupId: randomUUID(), yazanId, yazanAd: "Kerem", acilis, yazilis: YAZILIS, okurlar: [{ kimlik: yazanId, yazan: "kendim", bildir: false }] }, { metin: acilis, imza: "" }, kasaAcik);
    assert.equal((await KASA.gonder(yazanId, z)).tamam, true, acilis);
    zarflar.set(acilis, z.mektupId);
  }
  await d.saat(MUHUR);
  await d.cron();
  const durum = async (id: string) => (await KASA.listele(yazanId)).mektuplar.find((m) => m.mektupId === id)!.durum;
  for (const [acilis, an] of Object.entries(anlar)) {
    const id = zarflar.get(acilis)!;
    await d.saat(new Date(Date.parse(an) - 1000).toISOString());
    assert.equal(await durum(id), "kilitli", acilis);
    assert.equal((await KASA.ac(yazanId, id)).tamam, false, `${acilis} 1 saniye önce`);
    await d.saat(an);
    assert.equal(await durum(id), "acilabilir", acilis);
    const s = await KASA.ac(yazanId, id);
    assert.ok(s.tamam, `${acilis} gün başı`);
    assert.equal(s.icerik.metin, acilis);
  }
});

test("biçim v1 örnek zarfı hâlâ açılıyor", async () => {
  // shared/kripto.test.ts'teki örneğin ikinci kopyası, bilerek: biri "düzeltilirse" diğeri bağırsın. Örneği değil kodu düzelt.
  const kagit = "EA1E 33D6 3964 7029 BC14 AA85 BB8F A365 14D5 5EFF 8F7B E6BA 2F42 3A8D C7C4 150E 41A1 9FAA";
  const dosya = `{"v":1,"mektupId":"33333333-3333-4333-8333-333333333333","yazanId":"11111111-1111-4111-8111-111111111111","yazanAd":"Ümit Şahin","acilis":"2044-06-15","yazilis":"2026-12-25","okurlar":[{"kimlik":"11111111-1111-4111-8111-111111111111","yazan":"kendim","bildir":false},{"kimlik":"22222222-2222-4222-8222-222222222222","yazan":"baba","bildir":true}],"anahtarNo":"6169995a7778cded","kasaAcik":"BMJocxCV-tlKAQ43SKK5mS3XGR_f-imO9JmQjsMSJOHwbc70lwCVPNHLO6HH8OHRGbxDVFbkxKAcz1fy9rCU3uk","epk":"BA8a-Omy8r2lWADauT-CWvDFS7ixfL1-dd91ANGzURnqW1oAXwgasx6uW0d6PBYnMDFH-F-zvlk-yMZ5ml6-70w","iv":"IDHnr5UtFpgiXlAm","sifre":"vrkfszhjPyNMr7WIleiUALqKgUQgEL7omLQYlVHL7GxnVmoz4vOzwH2hcTi6lN1M15ER2BjHMlqYV4gNuqSwjtueCF80209iw0f1W9W4v-t1do82_3Vo7g"}`;
  const z = zarfOku(JSON.parse(dosya)) as Zarf;
  assert.deepEqual(await zarfAc(z, await kagittanOku(kagit, z.kasaAcik)), { metin: "Canım kızım, bugün 18 yaşındasın. 🎂", imza: "Baban" });
});

// Uçtan uca testlerin ortak adımları. Hepsi gerçek HTTP uçlarından ve gerçek oturumla geçer.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { GetUclari, PostUclari } from "../shared/api.ts";
import type { Icerik, Zarf } from "../shared/bicim.ts";
import { DOGACAK_COCUK_ADI, type Iliski, type Kisi, okurlariKur } from "../shared/iliski.ts";
import { zarfla } from "../shared/kripto.ts";
import type { Cihaz, Hesap } from "../workers/web/deneme.ts";

export const YAZILIS = "2026-12-25";
export const GONDERIM = `${YAZILIS}T12:00:00+03:00`;
export const MUHUR = `${YAZILIS}T17:00:00+03:00`; // 5 saat sonra

export async function post<Y extends keyof PostUclari>(c: Cihaz, yol: Y, govde: PostUclari[Y][0]): Promise<PostUclari[Y][1]> {
  const r = await c.post(yol, govde);
  assert.equal(r.durum, 200, `${yol}: ${JSON.stringify(r.govde)}`);
  return r.govde;
}
export async function al<Y extends keyof GetUclari>(c: Cihaz, yol: Y): Promise<GetUclari[Y]> {
  const r = await c.get(yol);
  assert.equal(r.durum, 200, yol);
  return r.govde;
}

/** a QR gösterir, b okutur, a onaylar. kisiId doluysa b, a'nın "ileride katılacak kişi" kaydına bağlanır (6 hane). */
export async function esles(a: Hesap, b: Hesap, iliski: Iliski, ben: Iliski, kisiId: string | null = null) {
  const { id, jeton, kisaKod } = await post(a, "/api/esles/olustur", { iliski, ben, kisiId });
  await post(b, "/api/esles/bak", { kod: jeton });
  const { dogrulama } = await post(b, "/api/esles/kabul", { kod: jeton, ben: null });
  await post(a, "/api/esles/onayla", { id, dogrulama });
  return { jeton, kisaKod, dogrulama };
}

/** Eşleşmiş iki ebeveyn ve ikisinin de listesinde olan doğacak çocuk. */
export async function aileKur(baba: Hesap, anne: Hesap) {
  await esles(baba, anne, "es", "es");
  const { kisi } = await post(baba, "/api/kisi/ileride", { ad: DOGACAK_COCUK_ADI, iliski: "cocuk", ben: "baba", dogumTarihi: null });
  assert.deepEqual((await al(anne, "/api/kisiler")).estenEklenebilir, [{ hedefId: kisi.hedefId, ad: DOGACAK_COCUK_ADI, iliski: "cocuk" }]);
  const { kisi: annede } = await post(anne, "/api/kisi/esten-ekle", { hedefId: kisi.hedefId, ben: "anne" });
  assert.equal(annede.hedefId, kisi.hedefId);
  return { cocuk: kisi, annedekiCocuk: annede, es: (await al(baba, "/api/kisiler")).kisiler.find((k) => k.iliski === "es")! };
}

/** Arayüzün yaptığı: kasanın anahtarı ve günüyle, seçilen kişilere zarf. */
export async function zarfYap(h: Hesap, secilen: Kisi[], acilis: string, icerik: Icerik, { mektupId = randomUUID() as string, kendime = true } = {}): Promise<Zarf> {
  const durum = await al(h, "/api/durum");
  assert.ok(durum.girisli);
  const { kisiler } = await al(h, "/api/kisiler");
  // okurlariKur eşi nesne kimliğiyle tanır (includes): seçilenler aynı listeden alınmalı.
  secilen = kisiler.filter((k) => secilen.some((s) => s.id === k.id));
  return zarfla({ mektupId, yazanId: h.id, yazanAd: h.ad, acilis, yazilis: durum.kasa.bugun, okurlar: okurlariKur(h.id, kendime, secilen, kisiler) }, icerik, durum.kasa.kasaAcik);
}

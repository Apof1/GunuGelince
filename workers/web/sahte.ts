// Yalnızca web testleri: kasa ve bildirimin yerine geçen, çağrıları kaydeden sahteler. D1 ve hız sınırı gerçektir.
import type { Duzenek } from "../../tools/duzenek.ts";
import type { BildirimRpc, KasaRpc } from "../../shared/rpc.ts";
import type { WebEnv } from "./ortam.ts";

export function sahteOrtam(d: Duzenek) {
  const postalar: { kime: string; tur: string; kod: string | null }[] = [];
  const cagrilar: [string, ...unknown[]][] = [];
  const baglar = new Map<string, string>();
  const kasa: KasaRpc = {
    acikAnahtar: async () => ({ kasaAcik: "acik", bugun: "2026-12-25" }),
    gonder: async (...a) => (cagrilar.push(["gonder", ...a]), { tamam: true, muhurMs: 5 }),
    listele: async (...a) => (cagrilar.push(["listele", ...a]), { bugun: "2026-12-25", simdi: 1, bekleyenler: [], mektuplar: [] }),
    ac: async (...a) => (cagrilar.push(["ac", ...a]), { tamam: false }),
    bekleyeniGetir: async (...a) => (cagrilar.push(["getir", ...a]), { tamam: false }),
    bekleyeniDegistir: async (...a) => (cagrilar.push(["degistir", ...a]), { tamam: true, muhurMs: 6 }),
    bekleyendenVazgec: async (...a) => (cagrilar.push(["vazgec", ...a]), { tamam: false }),
    yerBagla: async (yer, uye) => {
      if (!baglar.has(yer)) baglar.set(yer, uye);
      return { tamam: baglar.get(yer) === uye };
    },
    yerBagGeriAl: async (yer) => ({ tamam: baglar.delete(yer) }),
  };
  const bildirim: BildirimRpc = {
    iletisimAyarla: async (...a) => void cagrilar.push(["iletisim", ...a]),
    hesapPostasi: async (kime, tur, kod) => (postalar.push({ kime, tur, kod }), { tamam: true }),
    kurtarmaUyarisi: async (...a) => void cagrilar.push(["uyari", ...a]),
    denemeBildirimi: async (...a) => (cagrilar.push(["deneme", ...a]), { giden: 1 }),
    yeniCihazUyarisi: async (...a) => void cagrilar.push(["yeniCihaz", ...a]),
    pushHepsiniSil: async (...a) => void cagrilar.push(["pushHepsiniSil", ...a]),
    durum: async () => ({ cihazSayisi: 0, vapidAcik: "" }),
    pushEkle: async (...a) => (cagrilar.push(["pushEkle", ...a]), { tamam: a[1] !== null }),
    pushSil: async (...a) => (cagrilar.push(["pushSil", ...a]), { tamam: true }),
  };
  const env: WebEnv = { ...d.webEnv, KASA: kasa, BILDIRIM: bildirim, SITE_ADRESI: d.site };
  return { env, kasa, bildirim, postalar, cagrilar, baglar };
}

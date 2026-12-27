// Sunucuyla tek konuşma yeri. 403 yeniden-dogrula burada, bir kez, passkey onayıyla aşılır.
import { startAuthentication, WebAuthnError } from "@simplewebauthn/browser";
import type { Durum, GetUclari, PostUclari } from "../shared/api.ts";
import { botOnayi } from "./bot.ts";
import { dugme, e, pusula } from "./dom.ts";
import { ApiHatasi, Uyari } from "./hata.ts";

export type Oturum = Extract<Durum, { girisli: true }>;

async function iste(yol: string, init: RequestInit): Promise<any> {
  let yanit: Response;
  try {
    yanit = await fetch(yol, { ...init, signal: AbortSignal.timeout(30_000) });
  } catch {
    throw new ApiHatasi("ag");
  }
  const govde = await yanit.json().catch(() => null);
  if (yanit.ok && govde) return govde;
  const kod = govde?.hata ?? "sunucu";
  if (kod === "giris-gerekli") dispatchEvent(new Event("giris-gerekli"));
  throw new ApiHatasi(kod);
}

/** Turnstile site anahtarı: yalnızca yayında dolu. Çıkınca da durur, yoksa yenilemeden yeniden girilemez. */
export let botAnahtari: string | null = null;
const BOTLU = new Set<string>(["/api/kayit/eposta", "/api/giris/basla", "/api/kurtarma/eposta", "/api/kurtarma/authenticator"]);

export const getir = <Y extends keyof GetUclari>(yol: Y): Promise<GetUclari[Y]> => iste(yol, {});

export async function gonder<Y extends keyof PostUclari>(yol: Y, govde: PostUclari[Y][0]): Promise<PostUclari[Y][1]> {
  const yolla = async () => {
    const bot = !oturum && botAnahtari && BOTLU.has(yol) && { "X-Bot-Onayi": await botOnayi(botAnahtari) };
    return iste(yol, { method: "POST", headers: { "Content-Type": "application/json", ...bot }, body: JSON.stringify(govde) });
  };
  try {
    return await yolla();
  } catch (h) {
    if (!(h instanceof ApiHatasi) || h.kod !== "yeniden-dogrula") throw h;
    await onayAl();
    return yolla();
  }
}

/** Passkey penceresinin hatalarını sade cümleye çevirir. */
export async function passkey<T>(is: () => Promise<T>): Promise<T> {
  try {
    return await is();
  } catch (h) {
    if (h instanceof WebAuthnError && h.code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED") throw new Uyari("Bu cihazda zaten bir geçiş anahtarın var.");
    throw new Uyari("Geçiş anahtarı kullanılamadı ya da işlem yarıda kaldı. Yeniden dene.");
  }
}

export async function passkeyIleGir(): Promise<void> {
  const optionsJSON = await gonder("/api/giris/basla", {});
  await gonder("/api/giris/bitir", { yanit: await passkey(() => startAuthentication({ optionsJSON })) });
}

const onayAl = () =>
  pusula<void>("Önce sen olduğunu doğrula", (bitir, kapat) => [
    e("p", "Bu adım hesabını ve mektuplarını korur. Geçiş anahtarını bir kez daha kullan."),
    oturum?.kurtarmaylaGirdi && e("p", "Hesabını kurtararak girdin. Anahtarın sende değilse önce ", e("a", { href: "#/ayarlar", click: kapat }, "Ayarlar’dan yeni bir geçiş anahtarı ekle"), "."),
    e(
      "div.yan-yana",
      // Safari passkey penceresini yalnızca dokunuştan sonra açar, o yüzden düğme şart.
      dugme("Doğrula", () => passkeyIleGir().then(bitir), "dugme", { mesajlar: { gecersiz: "Bu geçiş anahtarı bu hesabın değil. Yeniden dene." } }),
      dugme("Vazgeç", kapat, "baglanti"),
    ),
  ]);

/** undefined: henüz bilinmiyor, null: girişsiz. */
export let oturum: Oturum | null | undefined;
/** Doluysa passkey doğru, bu cihaz eskilerinden birinin onayını bekliyor. */
export let onaySayisi: string | null = null;
export async function oturumYukle(): Promise<Oturum | null> {
  const d = await getir("/api/durum");
  onaySayisi = d.girisli ? null : d.onaySayisi;
  botAnahtari = d.botAnahtari;
  return (oturum = d.girisli ? d : null);
}
/** Yanıt gelene ya da sinyal kesilene kadar sorar. "online" olayı ağ gerçekten çalışmadan da gelir, tek deneme yetmez. */
export async function oturumBekle(sinyal?: AbortSignal): Promise<Oturum | null | undefined> {
  for (let ms = 500; !sinyal?.aborted; ms = Math.min(ms * 2, 15_000)) {
    try {
      return await oturumYukle();
    } catch {
      await new Promise<void>((coz) => {
        const t = setTimeout(bitir, ms);
        function bitir() {
          clearTimeout(t);
          removeEventListener("online", bitir);
          coz();
        }
        addEventListener("online", bitir);
      });
    }
  }
}
/** Önceki kişinin yazdığı adresler de bellekten silinsin diye duyurulur. */
export const oturumuUnut = () => {
  oturum = null;
  dispatchEvent(new Event("oturum-bitti"));
};

const SEKMELER = new BroadcastChannel("cikis");
/** Bir sekmede çıkılınca ötekiler de kapanır: ekranda ve bellekte mektup kalmasın. */
export const cikisiDuyur = (uyeId: string) => SEKMELER.postMessage(uyeId);
export const cikisiDinle = (is: (uyeId: string) => void) => SEKMELER.addEventListener("message", (o) => is(o.data));
/** Yalnızca girişli ekranlarda çağrılır. */
export const ben = (): Oturum => {
  if (!oturum) throw new ApiHatasi("giris-gerekli");
  return oturum;
};

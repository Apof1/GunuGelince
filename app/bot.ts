// Cloudflare Turnstile. Betik yalnızca gerektiğinde yüklenir; anahtar yayın ayarından gelir, boşsa hiç devreye girmez.
import { ApiHatasi } from "./hata.ts";

interface Turnstile {
  render(kutu: HTMLElement, ayar: Record<string, unknown>): string;
  remove(id: string): void;
}
const ADRES = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"; // Cloudflare: tam bu adresten yüklenmeli
const OMUR = 4 * 60_000; // onay 5 dakika geçerli
const BETIK_SURE = 20_000;
const ONAY_SURE = 90_000; // kutucuk çıkarsa dokunmaya da yetmeli

let politika: { createScriptURL(x: string): string } | undefined; // CSP aynı adla ikinci politikaya izin vermez

let betik: Promise<Turnstile> | undefined;
const yukle = () =>
  (betik ??= new Promise<Turnstile>((coz, reddet) => {
    const s = document.createElement("script");
    const tt = (globalThis as { trustedTypes?: { createPolicy(ad: string, k: object): { createScriptURL(x: string): string } } }).trustedTypes;
    politika ??= tt?.createPolicy("bot", { createScriptURL: () => ADRES });
    s.src = politika ? politika.createScriptURL("") : ADRES;
    setTimeout(() => reddet(new ApiHatasi("bot-onayi")), BETIK_SURE);
    s.onload = () => coz((globalThis as unknown as { turnstile: Turnstile }).turnstile);
    s.onerror = () => reddet(new ApiHatasi("bot-onayi"));
    document.head.append(s);
  }).catch((h) => {
    betik = undefined; // ağ dönünce yeniden denensin
    throw h;
  }));

let hazir: { onay: Promise<string>; ms: number } | null = null;

/** Ekran açılırken çağrılır ki düğmeye basınca beklenmesin: Safari geçiş anahtarını yalnızca dokunuşun hemen ardından açar. */
export function botHazirla(anahtar: string | null): void {
  if (!anahtar || (hazir && Date.now() - hazir.ms < OMUR)) return;
  hazir = { onay: onayAl(anahtar), ms: Date.now() };
  hazir.onay.catch(() => (hazir = null));
}

/** Her onay bir kez kullanılır. */
export async function botOnayi(anahtar: string): Promise<string> {
  botHazirla(anahtar);
  const { onay } = hazir!;
  hazir = null;
  return onay;
}

async function onayAl(sitekey: string): Promise<string> {
  const t = await yukle();
  const kutu = document.createElement("div");
  kutu.className = "bot";
  document.body.append(kutu);
  let id = "";
  let sure: ReturnType<typeof setTimeout> | undefined;
  try {
    // Çoğu ziyaretçi hiçbir şey görmez; Cloudflare kuşkulanırsa kutucuk çıkar.
    return await new Promise<string>((coz, reddet) => {
      const olmadi = () => (reddet(new ApiHatasi("bot-onayi")), true);
      sure = setTimeout(olmadi, ONAY_SURE); // hiç yanıt gelmezse düğme kilitli kalmasın
      id = t.render(kutu, { sitekey, appearance: "interaction-only", callback: coz, "error-callback": olmadi, "timeout-callback": olmadi, "unsupported-callback": olmadi });
    });
  } finally {
    clearTimeout(sure);
    if (id) t.remove(id);
    kutu.remove();
  }
}

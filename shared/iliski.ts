// Kişiler arası ilişki ve ondan doğan kurallar. web denetler, arayüz aynı kuralla ekranı kurar.
import type { Okur, Rol } from "./bicim.ts";

export type Iliski = Exclude<Rol, "kendim">;

/** Cinsiyet sorulmaz: "cocuk" yeter, "kiz"/"ogul" isteğe bağlıdır. */
export const cocuk = (r: Rol): boolean => r === "cocuk" || r === "kiz" || r === "ogul";
export const DOGACAK_COCUK_ADI = "İleride doğacak çocuğum"; // hazır kayıt adı, sonradan değiştirilebilir
const ebeveyn = (r: Rol) => r === "anne" || r === "baba";

/** "O benim <iliski>m, ben onun <ben>iyim" tutarlı mı? */
export const iliskiUygun = (iliski: unknown, ben: unknown): boolean => {
  const [a, b] = [iliski as Rol, ben as Rol];
  return (a === "es" && b === "es") || (a === "diger" && b === "diger") || (cocuk(a) && ebeveyn(b)) || (ebeveyn(a) && cocuk(b));
};

/** Kullanıcının Kişilerim kaydı. */
export interface Kisi {
  id: string;
  hedefId: string; // mektuba okur olarak yazılan kimlik
  ad: string; // kullanıcının verdiği ad ya da karşıdakinin adı
  iliski: Iliski; // o benim neyim
  ben: Iliski; // ben onun nesiyim
  dogumTarihi: string | null;
  hesapVar: boolean; // false: ileride katılacak kişi
  yazilabilir: boolean; // false: karşı taraf kaldırdı, kayıt yalnızca bağı geri almak için duruyor
  bagGeriAlinabilir: boolean; // yeni bağlandıysa 24 saat true
}

/** Seçilenlerden okur listesi kurar: yazan hep okur; çocuğa yazılmışsa yazanın eşi de okur (seçilmediyse bildirimsiz). */
export function okurlariKur(yazanId: string, kendimeBildir: boolean, secilen: Kisi[], kisiler: Kisi[]): Okur[] {
  const okurlar: Okur[] = [{ kimlik: yazanId, yazan: "kendim", bildir: kendimeBildir }];
  for (const k of secilen) okurlar.push({ kimlik: k.hedefId, yazan: k.ben, bildir: true });
  const es = kisiler.find((k) => k.iliski === "es");
  if (es && secilen.some((k) => cocuk(k.iliski)) && !secilen.some((k) => k.hedefId === es.hedefId)) okurlar.push({ kimlik: es.hedefId, yazan: "es", bildir: false });
  return okurlar.sort((a, b) => (a.kimlik < b.kimlik ? -1 : 1));
}

/** Sunucu tarafı: listedeki herkes yazanın etkin kişisi mi, rolleri doğru mu, çocuğa yazılmışsa eş listede mi? */
export function okurlarUygun(okurlar: Okur[], kisiler: Kisi[]): boolean {
  const kisi = new Map(kisiler.map((k) => [k.hedefId, k]));
  const digerleri = okurlar.filter((o) => o.yazan !== "kendim");
  if (!digerleri.every((o) => kisi.get(o.kimlik)?.ben === o.yazan)) return false;
  const es = kisiler.find((k) => k.iliski === "es");
  const cocuga = digerleri.some((o) => cocuk(kisi.get(o.kimlik)!.iliski));
  return !cocuga || !es || digerleri.some((o) => o.kimlik === es.hedefId);
}

// Bütün "gün" hesabı burada. Gün = Europe/Istanbul takvim günü, "YYYY-MM-DD".
// Saat farkı elle eklenmez: Türkiye kuralı değiştirirse Intl'in saat dilimi verisi bilir.
export const SAAT_DILIMI = "Europe/Istanbul";

const bicim = new Intl.DateTimeFormat("en-CA", {
  timeZone: SAAT_DILIMI,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  hourCycle: "h23",
});

const parca = (ms: number) => Object.fromEntries(bicim.formatToParts(ms).map((p) => [p.type, p.value]));

export function istanbulGunu(ms: number): string {
  const p = parca(ms);
  return `${p.year}-${p.month}-${p.day}`;
}

export const istanbulSaati = (ms: number): number => Number(parca(ms).hour);

export function gecerliGun(x: unknown): x is string {
  if (typeof x !== "string" || !/^[12]\d{3}-\d{2}-\d{2}$/.test(x)) return false;
  const t = Date.parse(`${x}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().startsWith(x);
}

const GUN = 86_400_000;
export const gunEkle = (gun: string, n: number): string => new Date(Date.parse(`${gun}T00:00:00Z`) + n * GUN).toISOString().slice(0, 10);

/** b - a, gün olarak. */
export const gunFarki = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / GUN);

/** n. yaş günü. 29 Şubat doğumlu, artık olmayan yılda 1 Mart'ta kutlar. */
export function yilEkle(gun: string, n: number): string {
  const [y, a, g] = gun.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y + n, a - 1, g)).toISOString().slice(0, 10);
}

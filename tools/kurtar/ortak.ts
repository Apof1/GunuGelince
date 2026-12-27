// yedek-al ve geri-yukle'nin ortak yanı: [klasör] [--local [--persist-to depo]], doğru veritabanına giden wrangler, SQL yazısı.
import { execFile } from "node:child_process";
import { parseArgs, promisify } from "node:util";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { local: { type: "boolean" }, "persist-to": { type: "string", default: ".wrangler/yerel" } } });
export const klasor = positionals[0] ?? "yedek-al";
export const yerel = Boolean(values.local);
const AYAR = { kasa: `workers/kasa/wrangler${yerel ? ".deneme" : ""}.jsonc`, web: "workers/web/wrangler.jsonc" };
const nereden = yerel ? ["--local", "--persist-to", values["persist-to"]] : ["--remote"];

export const wrangler = async (ayar: keyof typeof AYAR, ...a: string[]): Promise<string> =>
  (await promisify(execFile)(process.execPath, ["node_modules/wrangler/bin/wrangler.js", ...a, "-c", AYAR[ayar], ...nereden], { maxBuffer: 2 ** 30 })).stdout;

/** Bir veritabanı sorgusunun (";" ile birden çok olabilir) sonuç satırları. */
export const sorgula = async (ayar: keyof typeof AYAR, sorgu: string): Promise<any[][]> =>
  (JSON.parse(await wrangler(ayar, "d1", "execute", ayar === "kasa" ? "MEKTUPLAR" : "KIMLIK", "--json", "--command", sorgu)) as { results: any[] }[]).map((x) => x.results);

export const sqlYazi = (s: string): string => `'${s.replaceAll("'", "''")}'`;

// kurtar.html'i üretir: node tools/kurtar/derle.ts. Çıktı depoda durur ki bu araçlar kaybolsa da elde çalışan bir dosya olsun.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { build } from "esbuild";
import { UYGULAMA_ADI } from "../../shared/metin.ts";

const ozet = (s: string) => `'sha256-${createHash("sha256").update(s).digest("base64")}'`;

export async function kurtarHtml(): Promise<string> {
  const { outputFiles } = await build({
    entryPoints: ["tools/kurtar/kurtar.ts", "tools/kurtar/kurtar.css"],
    outdir: "bellek",
    write: false,
    bundle: true,
    minify: true,
    format: "iife",
    target: ["safari16.4", "chrome120", "firefox120"],
    loader: { ".woff2": "dataurl", ".svg": "dataurl" },
    logLevel: "warning",
  });
  const cikti = (uzanti: string) => outputFiles.find((f) => f.path.endsWith(uzanti))!.text.trim();
  const [betik, stil] = [cikti(".js"), cikti(".css")];
  const parca: Record<string, string> = {
    AD: UYGULAMA_ADI,
    BETIK: betik,
    STIL: stil,
    CSP: `default-src 'none'; script-src ${ozet(betik)}; style-src ${ozet(stil)}; font-src data:; img-src data:; base-uri 'none'; form-action 'none'`,
  };
  return readFileSync("tools/kurtar/sayfa.html", "utf8").replace(/%([A-Z]+)%/g, (_, ad) => parca[ad]!);
}

if (import.meta.main) writeFileSync("tools/kurtar/kurtar.html", await kurtarHtml());

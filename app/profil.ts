// Profil: ad ve fotoğraf. Fotoğraf cihazda küçültülüp yeniden çizilir; konum gibi gizli bilgiler gitmez.
import { EN_BUYUK_FOTO, EN_UZUN_AD, FOTO_KENAR } from "../shared/bicim.ts";
import { ben, getir, gonder } from "./api.ts";
import { alan, baslik, dugme, e, form, ust } from "./dom.ts";
import { adiOku } from "./giris.ts";
import { Uyari } from "./hata.ts";
import { git, type Sayfa } from "./sayfa.ts";

const tuval = (resim: ImageBitmap, x: number, y: number, kenar: number) => {
  const c = e("canvas", { width: String(FOTO_KENAR), height: String(FOTO_KENAR), "aria-hidden": "true" });
  const t = c.getContext("2d")!;
  t.fillStyle = "#fff"; // JPEG'de saydamlık yok: boyanmazsa siyah olur
  t.fillRect(0, 0, FOTO_KENAR, FOTO_KENAR);
  t.drawImage(resim, x, y, kenar, kenar, 0, 0, FOTO_KENAR, FOTO_KENAR);
  resim.close(); // büyük fotoğraf bellekte kalmasın
  return c;
};

/** Yuvarlak fotoğraf; yoksa adın baş harfi. Tuvale çizilir: CSP'ye data: ya da blob: izni gerekmez. */
export function avatar(ad: string, foto: string | null | undefined, sinif = ""): HTMLElement {
  const kutu = e(`span.avatar${sinif}` as "span", { "aria-hidden": "true" }, [...ad][0]?.toLocaleUpperCase("tr"));
  if (foto)
    void createImageBitmap(new Blob([Uint8Array.from(atob(foto), (c) => c.charCodeAt(0))], { type: "image/jpeg" })).then(
      (r) => kutu.replaceChildren(tuval(r, 0, 0, r.width)),
      () => {}, // bozuk resimde baş harf kalır
    );
  return kutu;
}

async function kucult(dosya: File): Promise<string> {
  const r = await createImageBitmap(dosya).catch(() => {
    throw new Uyari("Bu dosya açılamadı. Başka bir fotoğraf seç.");
  });
  const kenar = Math.min(r.width, r.height);
  const c = tuval(r, (r.width - kenar) / 2, (r.height - kenar) / 2, kenar);
  for (const nitelik of [0.85, 0.6, 0.35]) {
    const foto = c.toDataURL("image/jpeg", nitelik).split(",")[1]!;
    if (foto.length <= EN_BUYUK_FOTO) return foto;
  }
  throw new Uyari("Bu fotoğraf küçültülemedi. Başka bir fotoğraf seç.");
}

export async function profil(s: Sayfa) {
  const { foto: eski } = await getir("/api/profil");
  let foto = eski;
  let hazirlik: Promise<unknown> = Promise.resolve();
  const a = alan("Adın", e("input", { value: ben().ben.ad, maxlength: String(EN_UZUN_AD), autocomplete: "name" }), "Yeni mektuplarda bu ad görünür. Gönderdiğin mektuplarda eski adın kalır.");
  const resim = e("div");
  const dosya = e("input", {
    type: "file",
    accept: "image/*",
    hidden: true,
    change: () => sec.click(),
  });
  // Seçilen dosyayı işleyen gizli düğme: bekleme ve hata gösterimi öteki düğmelerle aynı olsun.
  const sec = dugme("", async () => {
    const [d] = dosya.files ?? [];
    dosya.value = "";
    if (!d) return;
    hazirlik = kucult(d).then((f) => ((foto = f), goster()));
    await hazirlik;
  });
  sec.hidden = true;
  const kaldir = dugme("Fotoğrafı kaldır", () => ((foto = null), goster()), "baglanti");
  const goster = () => {
    resim.replaceChildren(avatar(a.girdi.value, foto, ".avatar-buyuk"));
    kaldir.hidden = !foto;
  };
  goster();
  s.goster(
    "Profilin",
    e(
      "main.ekran",
      ust("Ayarlara dön", "#/ayarlar"),
      form(
        "dar",
        "Kaydet",
        async () => {
          const ad = adiOku(a);
          await hazirlik.finally(() => (hazirlik = Promise.resolve())); // seçilen fotoğraf sessizce düşmesin
          if (foto !== eski) await gonder("/api/foto", { foto });
          if (ad !== ben().ben.ad) await gonder("/api/ben", { ad });
          git("#/ayarlar");
        },
        [baslik("Profilin"), resim, e("div.yan-yana", dugme("Fotoğraf seç", () => dosya.click(), "dugme dugme-ikinci"), kaldir, dosya, sec), e("p.kucuk.soluk", "Fotoğrafını yalnızca eşleştiğin kişiler görür."), a.kutu],
        { alan: a },
      ),
    ),
  );
}

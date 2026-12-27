import { zamanlanmis } from "./bildirim/index.ts";
import { muhurleriBas } from "./kasa.ts";
import type { KasaEnv } from "./ortam.ts";

export { BildirimKapisi } from "./bildirim/index.ts";
export { KasaKapisi } from "./kasa.ts";

// fetch bilerek yok: kasanın internetten çağrılabilecek hiçbir kapısı olmasın.
export default {
  async scheduled(_olay, env) {
    // Biri bozulursa diğeri yine çalışsın.
    const sonuclar = await Promise.allSettled([muhurleriBas(env), zamanlanmis(env)]);
    if (sonuclar.some((s) => s.status === "rejected")) throw new Error("zamanlanmis is basarisiz");
  },
} satisfies ExportedHandler<KasaEnv>;

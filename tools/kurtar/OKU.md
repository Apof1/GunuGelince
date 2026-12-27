# Kurtarma: uygulama yok olsa da mektupları açmak

İki şey gerekir, biri olmadan diğeri işe yaramaz:
- **Kâğıt**: üstünde 72 haneli anahtar yazan sayfa.
- **Yedek**: her mektup için adı `.json` ile biten bir dosya. İçi şifrelidir.

## Mektup açmak (herkes yapabilir)
1. `kurtar.html` dosyasına çift tıkla. İnternet gerekmez, kapatabilirsin. Bilgisayar kullan, telefon bu dosyayı düzgün açmaz.
2. Kâğıttaki 72 haneyi yaz. Boşluklar ve büyük-küçük harf önemsiz.
3. Yedek dosyalarını seç. Kimin yazdığını ve açılacağı günü görürsün.
4. Günü gelmiş mektupta "Mektubu aç"a bas.

| Ne yazıyor | Ne yapmalı |
|---|---|
| 72 hane olmalı | Eksik ya da fazla yazmışsın. Yalnızca 0-9 ve A-F vardır; O harfi yok, sıfırdır |
| yazım hatası var | Bir hane yanlış. 8 ile B, 0 ile D karışır |
| başka bir anahtarın kâğıdı ya da dosya bozulmuş | Kâğıttaki anahtar numarası ekrandakiyle aynı mı bak. Aynıysa yedeğin başka kopyasını dene |
| Günü gelmedi | O günü bekle, ya da bilgisayarın tarihi yanlışsa düzelt |

## Yedek almak (Cloudflare hesabının sahibi, yılda bir)
Proje klasöründe:
```
npx wrangler login
node tools/kurtar/yedek-al.ts
```
**Proje OneDrive gibi buluta kopyalanan bir klasördeyse başka yere yaz:** `node tools/kurtar/yedek-al.ts C:\yedek-al`. Yedekte adlar, e-postalar ve authenticator sırları açık durur.
`yedek-al` klasörüne (ya da verdiğin klasöre) şunlar yazılır:
- `mektuplar/`: şifreli mektuplar. Yalnızca yeniler iner. Diskte bozulmuş kopya da fark edilir ve yeniden indirilir.
- `kimlik-<tarih>.sql`: hesaplar, girişler ve kimin kime bağlı olduğu. Bu olmadan mektuplar doğru kişiye ulaşmaz. **İçinde adlar ve e-postalar açık yazılıdır, gizli tut.** Yenisi gelince eskisini silebilirsin.
- `ozetler.txt`: bozulmayı anlamak için parmak izleri. Silme.

Bitince `yedek-al` klasörünü **ve `kurtar.html` dosyasını** birlikte bir USB belleğe kopyala. Kâğıtla aynı yere koyma.
**Bu adımı her yıl yap, yalnızca kopya için değil.** Veritabanından tamamen silinmiş bir mektubu uygulama kendisi fark edemez; bunu tek söyleyen, elindeki kopyalarla karşılaştıran bu komuttur ("veritabanında yok"). Bu yüzden hep aynı `yedek-al` klasörüyle çalıştır.
Son 5 saatte gönderilenler henüz mühürlenmediği için yedekte olmaz.

| Ne yazıyor | Ne yapmalı |
|---|---|
| İNDİRİLEMEDİ, kimlik veritabanı alınamadı | Bir daha çalıştır |
| EKSİK, BOZUK | Mektup hâlâ veritabanındadır, bilen birine göster |
| henüz mühürlenememiş | O mektuplar yedekte yok, kasanın günlüğüne bakılmalı |
| veritabanında yok, yedektekinden farklı | **Kopyaları silme**, aşağıdaki bölüme bak |

## Veritabanını geri yüklemek (bilen biriyle)
**Önce anahtar, sonra geri yükleme.** Kasadaki anahtar yanlışsa kasa koyduğun yedekleri "oynanmış" sayıp siler, baştan yüklemen gerekir. Anahtar uyarısı geldiyse ya da emin değilsen önce aşağıdaki "Kâğıttaki anahtarı sunucuya geri koymak" bölümünü yap.

1. **Kaybolan veritabanını bir ana döndür** (ücretsiz planda son 7, ücretlide son 30 gün). Bozulmadan hemen önceki anı seç:
   ```
   npx wrangler d1 time-travel restore MEKTUPLAR --timestamp=2044-06-15T09:00:00+03:00 -c workers/kasa/wrangler.jsonc
   npx wrangler d1 time-travel restore KIMLIK --timestamp=2044-06-15T09:00:00+03:00 -c workers/web/wrangler.jsonc
   ```
   Yalnızca bozulan için çalıştır. Olmuyorsa onun yerine yeni ve boş bir veritabanı kur, kimliğini `wrangler.jsonc`ye yaz, yayınla (`docs/YAYIN.md` 1 ve 3).
2. **Hesaplar** (yalnızca `KIMLIK` boş kurulduysa), en yeni dosyayla:
   ```
   npx wrangler d1 execute KIMLIK --remote -c workers/web/wrangler.jsonc --file yedek-al/kimlik-TARIH.sql
   ```
   O tarihten sonra açılan hesaplar ve eşleşmeler geri gelmez.
3. **Mektuplar. Atlama**: 1. adım, seçtiğin andan sonra mühürlenenleri geri getirmez.
   Dosyaları tazele: Cloudflare paneli, R2 → `gunu-gelince-yedek` → `mektuplar`, bilgisayardaki `yedek-al` klasörüne. Sonra:
   ```
   node tools/kurtar/geri-yukle.ts yedek-al
   npx wrangler d1 execute MEKTUPLAR --remote -c workers/kasa/wrangler.jsonc --file yedek-al/geri-yukle.sql
   ```
   Kasa 15 dakikada bir bu kayıtları doğrular, eksik ve bozuk mektupları yerine koyar. Sağlam mektuba dokunmaz, yeniden çalıştırmak zararsızdır.
4. Yarım saat sonra `node tools/kurtar/yedek-al.ts` çalıştır. "onarım sırasında" diyorsa biraz daha bekle. "veritabanında yok" ya da "farklı" demiyorsa hepsi yerindedir. Diyorsa kasa o yedeği reddetmiştir: `ISLETEN_EPOSTA`ya gelen uyarıya bak.

| geri-yukle ne diyor | Ne yapmalı |
|---|---|
| DUR: farklı iki kopya | Dosyayı R2'den yeniden indir, ötekini klasörden çıkar. SQL yazılmadı |
| DUR: farklı anahtarlar | Kâğıttaki numarayla aynı olmayan dosyaları klasörden çıkar. SQL yazılmadı |
| ATLANDI | O dosya bozuk. R2'den yeniden indir |
| KIMLIK okunamadı | Bildirim adresleri eksik, haber gitmez. Önce 2. adımı yap |

Bilmen gerekenler:
- **Vazgeçilmiş mektup geri gelebilir.** Döndüğün anda bekleyen, sonra yazanın vazgeçtiği bir mektup yeniden belirir; 5 saati çoktan dolduğu için mühürlenir ve bir daha silinemez. Olabildiğince yakın bir an seç, kullanıcılara haber ver.
- **Geri alınmış çocuk bağı da geri gelebilir.** Yanlış kişi bağlanıp sonra geri alındıysa ve daha eski bir ana dönüldüyse o kişi mektupları yeniden görür. O günlerde geri alma olduysa bağları kontrol et.
- Boş veritabanına yüklendiyse sonradan bağlanan kişi (çocuk) mektuplarını görmez. Uygulamadan **çıkıp yeniden girmesi** gerekir, bağ o anda kurulur. O zamana kadar haber yazana ve eşine gider.
- Boş veritabanına yüklendiyse henüz mühürlenmemiş mektuplar ve kimin açtığı gelmez: günü çoktan gelmiş mektuplar yeniden mühürlü görünür, haberleri bir kez daha gider. Telefon bildirimleri, herkes uygulamayı bir kez açınca döner.

## Kâğıttaki anahtarı sunucuya geri koymak
Sunucudaki anahtar silindiyse, yanlış girildiyse ya da "Kasada şimdiki anahtardan farklı bir anahtarla yazılmış mektup var" uyarısı geldiyse:
```
node tools/kurtar/anahtar-uret.ts --kagittan
```
Kâğıttaki 72 haneyi yaz (ekranda görünmez, yalnızca sayısı görünür). Gösterdiği numara kâğıttakiyle aynıysa yazdığı `KASA_OZEL_ANAHTAR` komutunu çalıştır, sonra geçici klasörü sil. Mektuplar kaldığı yerden açılır.

## Anahtarı üretmek (yayın günü, bir kez)
```
node tools/kurtar/anahtar-uret.ts
```
Ekrana yazdığı dört adımı sırayla yap: yazdır, kâğıdı dene, sunucuya gir, klasörü sil.
Kasada mektup varken **ikinci kez üretip girme**: eski mektuplar açılmaz olur.

Yalnızca bildirim (VAPID) anahtarı kaybolduysa: `node tools/kurtar/anahtar-uret.ts --vapid`. Kasanın anahtarına dokunmaz.

`kurtar.html`i yeniden üretmek için: `node tools/kurtar/derle.ts`. Şifre biçimi: `docs/BICIM.md`.

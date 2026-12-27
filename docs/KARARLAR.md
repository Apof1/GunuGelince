# Kararlar

Planın 2. ve 3. bölümünün üstüne alınan ya da belgeyle sınanan kararlar. Tarih: 25 Aralık 2026.

| Karar | Neden | Kaynak / kanıt |
|---|---|---|
| R2 bucket lock "Indefinite" | Belge: silmeyi ve üzerine yazmayı engeller, önceden var olan nesneleri de korur, yaşam döngüsü kurallarını ezer. Hesap sahibi kuralı kaldırabilir: dürüst sınır | developers.cloudflare.com/r2/buckets/bucket-locks/ |
| Kasa kapalı: `workers_dev:false`, `preview_urls:false`, route yok **ve `fetch` işleyicisi yok** | Belge, `workers_dev:false`un tek başına "Version/Preview/Deployment URL"leri kapatmadığını söylüyor. İşleyici olmayınca adres açılsa bile cevap verecek kod yok | .../configuration/routing/workers-dev/ + yerel deneme: "Handler does not export a fetch() function" |
| `web`de de `preview_urls:false` | Belge: sürüm adresleri üretim verisiyle çalışır. Eski, açığı olan bir sürüm açık kalmasın | .../version-urls/ |
| İki ayrı D1: `KIMLIK` (web) ve `MEKTUPLAR` (kasa) | `web`in mektup satırlarına hiç bağlantısı olmasın | plan 3.4 |
| D1'de silmeyi ve değiştirmeyi reddeden tetikleyiciler | Kasadaki bir kod hatası bile mektup silemesin. D1 belgesi tetikleyiciden söz etmiyor, yerelde çalıştığı denendi; **yayında bir kez daha denenmeli** | yerel deneme |
| Kasa mühürlerken mektubu bir kez çözüp denetler, sonra düz metni bırakır | Bozuk ya da yanlış anahtarla şifrelenmiş mektup 18 yıl sonra değil hemen fark edilsin | |
| Bekleyen ve mühürlü mektup ayrı tablolarda | Mühürlü tablo "silme ve değiştirme yasak" tetikleyicisi taşıyabilsin; düzenleme yalnızca `bekleyen`e dokunabilir | plan 2 |
| Mühür işareti (`muhurleniyor`) tek ifadeyle konur, R2'ye o ifadenin döndürdüğü yazılır | Son saniyedeki düzenleme ile mühür yarışırsa yedekle kayıt farklı olmasın | |
| Okuyabilecekler listesi AAD'nin içinde | Veritabanında alıcı eklemek mektubu açmasın, bozsun | |
| Turnstile (Cloudflare bot onayı) eklendi | Kullanıcı istedi. İlk karar "üçüncü taraf script yok" idi; siteyi zaten Cloudflare sunduğu için güvenilen taraf artmıyor. Betik yalnızca hesap açma, giriş ve kurtarmada yüklenir. Katı CSP ve Trusted Types ile gerçek Edge'de denendi. Bir gün kapanırsa `TURNSTILE_ACIK` boşaltılır | developers.cloudflare.com/turnstile |
| Bot Fight Mode kapalı kalsın | Sayfaya kendi satır içi betiğini ekliyor (CSP ihlali), belli adresler için kapatılamıyor, uygulama isteklerini de sorgulayabiliyor | developers.cloudflare.com/bots/get-started/bot-fight-mode |
| Authenticator tek başına girdirmez, e-posta kodu da ister | 6 hane tek başına denenerek bulunabilir ve sırrı veritabanında durmak zorunda; iki ayrı şey birlikte istenince 48 saat bekletmeye gerek kalmaz (kullanıcı isteği) | rfc-editor.org/rfc/rfc6238 |
| Yeni cihazı eski cihaz onaylar | Passkey iCloud/Google ile başka cihaza geçebilir; o bulut hesabı çalınsa bile mektuplar görünmesin (kullanıcı isteği) | docs/SOZLESME.md |
| Güvenlik postalarının hesap ve tür başına günlük sınırı 20 | Tek hesap günün bütün posta hakkını harcayamasın. Tür başına, çünkü "yeni cihaz" seli "kurtarmayla girildi" haberini susturamamalı | tests/denetim-a.test.ts |
| Çocuk kaydını ilk açan kaldırırsa hak şimdiki eşine, eş yoksa kaydı tutan tek kişiye geçer; birden çok eski eş varsa kaldırılamaz | Hak yanlış kişiye geçerse o kişi ötekinin çocuğa yazdığını okutabilecek bir hesap bağlayabilirdi | tests/denetim-a.test.ts |
| Cihaz kimliği = tarayıcıya verilen rastgele anahtar, donanım numarası değil | Web sitesi IMEI ya da seri numarası okuyamaz. Kalıcı kilit de yok: telefon değişince 18 yıllık mektuplar kaybolurdu | |
| 400 gün hiç girilmediyse onay istenmez | Yıllar sonra dönen kişinin onaylatacağı cihaz kalmaz; kapıda kalması kaybetmek demek | |
| Rehber eşitleme yok | iPhone Safari'de kapalı ("disabled by default"); olan tarayıcıda da eşitleme değil, tek tek seçme. Rehberdeki başkalarının numarasını toplamak ayrıca KVKK yükü | caniuse.com/mdn-api_contactsmanager |
| Profil fotoğrafı 256x256 JPEG, D1'de ayrı tabloda | Tarayıcı küçültüp yeniden çizer, yani konum gibi EXIF bilgisi sunucuya gitmez. Yalnızca karşılıklı eşleşmiş kişiler görür. Mektuba girmez, mühürle ilgisi yok |
| Rafın bütün haberleri üstteki çanda (kullanıcı isteği) | Tek yerde dursun. Yeni cihaz ve kurtarma uyarısı varsa çan kendiliğinden açılır, yoksa gözden kaçardı |
| Gönderince 5 saniye sonra rafa dönülür | Yalnızca yeni gönderimde. Zarfa sonradan basan kalır, yoksa düzenlemeye ya da vazgeçmeye yetişemez. Dokunmak ya da tuşa basmak sayımı durdurur |
| Mühür basma animasyonu zarfa her bakışta oynar | Mühür çoğu zaman uygulama kapalıyken basılır, bir kez oynasa kimse görmezdi |
| Telefon numarasıyla giriş yok | SMS ücretli, hat başkasına taşınırsa hesap da gider, numara 18 yılda değişir. NIST SMS'i "kısıtlı" yöntem sayıyor | pages.nist.gov/800-63-4/sp800-63b.html |
| E-postayla kurtarma 48 saat bekler | E-postası çalınan kişinin hesabı hemen gitmesin; bu sürede cihazlarına uyarı gider, passkey ile girmesi iptal eder | |
| İleride katılacak kişiye bağlama: 6 haneli karşılaştırma + taze passkey + 24 saat geri alma | Yanlış kişinin bağlanması yıllarca sürecek okuma yetkisi demek. 24 saatten sonra kesinleşir | |
| Eş, yazanın eklediği çocuk kaydını kendi listesine alabilir | Yazan 18 yıl sonra hayatta olmayabilir; çocuğu biri bağlayabilmeli. Eş çocuğa yazılan mektubu zaten okur. Eşlik biterse bağlama hakkı da biter (denetçi A buldu) | |
| Kasa kabul ettiği her kaydı damgalar (HMAC) | Zarfı herkes üretebilir; veritabanına yazabilen biri mühürlü mektubu okutabiliyor ya da sahtesiyle değiştirebiliyordu (denetçi B buldu). Yeni gizli anahtar gerektirmez | docs/SOZLESME.md |
| Yer kimlikleri UUID sürüm 8, hesaplar sürüm 4 | Kasa ek kayıt tutmadan ayırt etsin; ele geçirilmiş `web` hesabı kayıt gibi bağlayamasın ya da kaydı hesap gibi gösterip çocuğun bağlanmasını engelleyemesin (denetçi B, 2. tur) | |
| 6 haneli karşılaştırma her eşleşmede | QR'ı çalan, eşin adını takıp eş olabiliyordu (denetçi A) | |
| Kaldırılan kişinin beklemedeki mektubu yine ulaşır | Mektup kaldırmadan önce gönderilmişti; mühürlü mektuplarla aynı kural. Okur listesi şifreye bağlı, sessizce silmek yazanın mektubunu yok ederdi | |
| Ayrılıktan sonra eski eşin, ilk açanın çocuk kaydına yazdığı mektupları ancak ilk açan o çocuğu bağlarsa çocuk görür | Güvenlik ile kolaylık arasında seçim; eski eş çocuğu kendi listesine ayrıca ekleyip yeni mektuplarını oraya yazabilir | |
| QR için `qr` paketi | iOS Safari'de `BarcodeDetector` kapalı (17.0-27.3 "disabled by default"). `qr` bağımlılıksız, hem üretir hem okur | caniuse.com/mdn-api_barcodedetector, github.com/paulmillr/qr |
| QR hem uygulama içinden hem telefon kamerasıyla okunur | Ana ekrandaki uygulama ile Safari oturumunun ortak olduğu resmî kaynakta bulunamadı: ayrı varsayıldı. Kamerayla açılan sayfa "uygulamadan okut ya da kodu yaz" der | belge bulunamadı |
| Cron 15 dakikada bir | Yedek, mühürden sonra en geç 15 dakikada yazılsın | |
| Zarfta kasanın açık anahtarı da durur | Kâğıtta yalnızca kısa özel anahtar (72 hex) yazsın, kurtarma aracı gerisini yedekten alsın | |
| Deneme saati ayrı giriş dosyasında (`index.deneme.ts`) | Yayın paketinde saati değiştirecek kod hiç bulunmasın | tests/ paketi tarar |
| Uygulamadan yedek indirme yok; yıllık e-posta yalnızca hatırlatır | Plan 3.4 "toplu dışa aktar yok" ile 4. bölüm "yedeği indir" çelişiyordu, güvenli olan seçildi. Yedeği hesap sahibi `docs/YAYIN.md`deki yolla alır | |
| Bildirimler: aynı gün ve yıl için tek bildirim ("2026 yılından 3 mesajınız var") | Beş mektup beş ayrı bildirim olmasın | |
| "Tam bir kez" yerine kilitli sıra: önce al, sonra gönder, sonra işaretle | Gönderimle işaretleme arasında çökme olursa ikinci kez gidebilir; hiç gitmemesinden iyidir. Olağan durumda bir kez gider | |
| Hız sınırı için Cloudflare'in kendi bağlantısı | Yaklaşık ve bölgeseldir, yalnızca sel önler. Kurtarma kodu 80 bit, QR jetonu 256 bit; kısa kodlar deneme sınırlı ve kısa ömürlü | .../bindings/rate-limit/ |
| Gün hesabı `Intl` ile, "+3" yazılmadan | Türkiye saat kuralını değiştirirse kod eskimesin | |

## Bağımlılıklar
| Paket | Nerede | Neden |
|---|---|---|
| `@simplewebauthn/server` | web Worker | Passkey doğrulamayı elle yazmamak için |
| `@simplewebauthn/browser` | arayüz | Aynı kütüphanenin tarayıcı yarısı |
| `qr` | arayüz | QR üretme ve kameradan okuma; bağımlılığı yok |
| `wrangler`, `esbuild`, `typescript`, `playwright-core`, tip paketleri | yalnızca geliştirme | Yayına girmez |

# Günü Gelince - Plan (eski geçici adı: Zaman Mektubu)

İleri bir tarihe kilitlenen mektupların yazıldığı, herkese açık web uygulaması. Çıkış noktası: henüz doğmamış bir çocuğa bugünden mektup yazmak.
O gün gelince "2026 yılından bir mesajınız var" bildirimi gider ve mektup açılır. O güne kadar kimse okuyamaz, mühürden sonra kimse değiştiremez, silemez.

**Kapsam 25 Aralık 2026'da genişledi** (kullanıcının sözüyle): herkes hesap açar, iki hesap QR ile eşleşir, mühürden önce 5 saat düzeltme süresi vardır, bildirimin kime gideceği seçilir. Aşağısı yeni kapsama göre güncellendi; ayrıntı `docs/SOZLESME.md`.

## 1. Kesin istekler (kullanıcıdan)
- Not, seçilen güne kadar tamamen gizli. İçerik hiçbir ekranda, yanıtta, günlükte (log) görünmez.
- Günü gelince bildirim: "X yılından mesajınız var" (X = yazıldığı yıl).
- Telefon ve bilgisayardan girilir. iPhone birinci sınıf hedef, native uygulama yok.
- Kimse açamasın, kimse silemesin, saldırıya dayanıklı olsun.
- Tasarım "baya güzel" olsun.
- Yayın yeri serbest: "hangisi iyiyse".
- Herkes hesap açıp giriş yapabilir (davet yok).
- Mühür "gönder"den 5 saat sonra basılır. O zamana kadar yazan düzeltebilir ya da vazgeçebilir; sonra ne tarih ne başka bir şey değişir.
- İki hesap QR okutarak eşleşir: eş, çocuk (isterse kız/oğul), anne, baba.
- Henüz doğmamış çocuk için hazır kayıt: "İleride doğacak çocuğum". Cinsiyet ve isim sorulmaz.
- Mühür basılınca alıcı rafında mühürlü zarfı görür (kimden, ne zaman yazıldı, ne zaman açılacak), içeriği görmez.
- Bildirimin kimlere gideceği seçilir. Çocuğa yazılan mektubu anne de baba da okur.
- Bildirim kişiye göre: "Eşiniz bugüne ... bir not bırakmış", "Babanız size ... bir mesaj gönderdi".

## 2. Verilen kararlar
| Konu | Karar | Neden |
|---|---|---|
| Biçim | PWA (Ana Ekrana Eklenen site) | iOS 16.4+ web bildirimi sadece ana ekrana eklenmiş sitede çalışır |
| Yayın | Cloudflare Workers + D1 + R2 | İki ayrı Worker'la anahtar ayrımı, saatlik zamanlayıcı, silmeye kilitli yedek (R2 bucket lock) tek yerde. Supabase ücretsiz planı düşük kullanımda projeyi duraklatıyor. Vercel de olurdu ama veritabanı ve kilitli yedek için ek servis ister |
| Giriş | E-posta doğrulamalı açık kayıt, passkey (Face ID / parmak izi), tek kullanımlık kurtarma kodları, 48 saat beklemeli e-postayla kurtarma | Çalınacak şifre yok |
| Yazan da okuyamaz | Mühür basıldıktan sonra yazan sadece "şu tarihe bir mektup var" görür | "hiçbir şekilde görünmesin" |
| Silme / düzenleme | Yalnızca ilk 5 saat, yalnızca yazan. Sonra yok | "mühür basıldıktan sonra ne tarih değişsin ne de başka bişi" |
| Henüz doğmamış çocuk | "İleride katılacak kişi" kaydı; hesabı açılınca QR ile bağlanır | Çocuk doğmadan mektup yazılabilsin |
| İlk sürüm | Sadece metin | Fotoğraf ve ses istenmedi |

## 3. Güvenlik tasarımı
Tarayıcı --(şifreli)--> `web` Worker --(service binding RPC)--> `kasa` Worker --> D1 + R2

1. **Şifreleme tarayıcıda.** Mektup, kasanın AÇIK anahtarıyla cihazda şifrelenir (WebCrypto: tek kullanımlık ECDH P-256 + HKDF-SHA256 + AES-256-GCM). `web` düz metni hiç görmez. Elle yazılmış kripto yok.
2. **Açılış tarihi şifrenin içinde kimliği doğrulanmış veri (AAD):** sürüm, mektup kimliği, yazan, açılış tarihi, yazılış tarihi, okuyabilecekler listesi. Veritabanında tarihi ya da alıcıyı değiştirmek mektubu açmaz, sadece bozar.
3. **Özel anahtar sadece `kasa` Worker'ında** (secret). `kasa`nın dışarı açık adresi yok, sadece `web` çağırabilir.
4. **`kasa`nın yalnızca şu işlemleri var:** gönder, listele (tarih + durum), aç; mühür basılana kadar yalnızca yazana getir, değiştir, vazgeç; ileride katılacak kişiyi hesaba bağla. **Mühürden sonra** sil, güncelle, tarih ya da alıcı değiştir YOK; toplu dışa aktar hiç yok. `web`in D1/R2 mektup verisine doğrudan bağlantısı da yok. Site ele geçirilse bile silme ve erken açma çağrısı bulunmaz.
5. **`aç`:** tarihi sunucu saatiyle ve şifrenin içindeki tarihle karşılaştırır. Erkense, yoksa ve yetkisizse aynı genel hata döner.
6. **Saat dilimi:** Europe/Istanbul, gün 00:00'da açılır, bildirim 09:00'da.
7. **Yedek:** 5 saat dolup mühür basılınca mektubun şifreli hâli R2'ye yazılır, süresiz bucket lock açık. Yazılamazsa mektup beklemede kilitli kalır, 15 dakikada bir yeniden denenir, işletene uyarı gider.
8. **Kurtarma:** özel anahtarın kopyası kâğıda basılır, kapalı zarfta durur. Şifreli yedek başka kişide durur. (Herkese açılınca kimde duracağı: `docs/YAYIN-ONCESI.md`.) Tek başına ikisi de işe yaramaz. İnternetsiz çalışan küçük bir `kurtar` aracı ikisini birleştirir.
9. **Site güvenliği:** katı CSP (inline script yok, üçüncü taraf script yok), HttpOnly+Secure+SameSite çerez, CSRF koruması, hız sınırı, girdi sınırı, mektup HTML olarak değil düz metin olarak gösterilir. Günlüklere içerik, anahtar, e-posta yazılmaz. Service worker mektup içeriğini önbelleğe almaz.
10. **Taslak:** yalnızca cihazda durur, mühürlenince silinir. Ekranda "taslak bu cihazda duruyor" yazar.

### Dürüst sınırlar
- Cloudflare hesabının sahibi teoride kodu değiştirip kasayı açabilir, kilidi kaldırıp silebilir. "Hiç kimse" matematiksel olarak ancak dış bir zaman kilidi ağına (drand/tlock) güvenerek olur. O ağ 18 yıl yaşamazsa mektuplar sonsuza dek kaybolur, bu yüzden seçilmedi. Hesap passkey ile korunmalı, uygulamayı kullananlar bunu bilmeli.
- Mektup yazılırken cihazın kendisi ele geçirilmişse koruma yoktur.

## 4. 18 yıl dayanma
- Bağımlılık en az: çerçevesiz ya da çok hafif arayüz, standart Web API'leri. Her bağımlılığın gerekçesi yazılır.
- Şifre biçimi sürümlü (`v1`) ve `docs/BICIM.md`de belgeli: uygulama yok olsa da başka biri kurtarma aracını yeniden yazabilsin.
- Web bildirim aboneliği yıllarca yaşamaz. Asıl güvence e-posta: açılış günü e-posta + varsa web bildirimi. Açılmazsa 7 gün ve 30 gün sonra bir kez daha.
- Yılda bir "hâlâ buradayız, iletişim bilgin doğru mu, yedeği indir" e-postası.
- Bildirim ve e-postada içerik asla olmaz, sadece yazıldığı yıl.
- Kurtarma tatbikatı: yayından önce yedek + kâğıt anahtarla bir mektup gerçekten açılır.
- Alan adı yıllık ücretli ve yenilenmeli.

## 5. Ekranlar
1. Karşılama, kayıt (e-posta kodu, ad, passkey, kurtarma kodları), giriş, kurtarma
2. Raf: mühür bekleyenler (geri sayım, düzenle, vazgeç), yazdığım kilitli mektuplar, açılmış mektuplar
3. Yazma: sakin, tam ekran kâğıt
4. Tarih seçme: takvim + kısayollar (1., 7., 18. yaş; seçilen çocuğun doğum tarihi girilmişse)
5. Alıcı seçimi: kendim, eşim, çocuğum...; "bu mektubu şu kişiler okuyacak"
6. Gönder onayı: "5 saatin var, sonra sen de okuyamazsın, silemezsin" + mühür animasyonu
7. Açılış: zarfın açılması, kişiye göre cümle
8. Kişilerim: QR göster/okut, ilişki onayı, ileride katılacak kişi
9. Ayarlar: bildirim, e-posta, passkey'ler, kurtarma kodları, iPhone'da ana ekrana ekleme anlatımı

Tasarım yönü: elde tutulan bir hatıra hissi, kâğıt, mum mühür, el yazısına yakın ama okunaklı Türkçe karakterli yazı tipi. Klişe bebek pembesi, mor geçişli yapay zekâ görünümü ve hazır kart ızgarası yok. Yazı tipleri siteden sunulur. Açık/koyu tema, 375 px, klavye, ekran okuyucu ve azaltılmış hareket desteklenir.

## 6. Ekip (lider + 7 ajan) ve dosya sahipliği
| # | Ajan | Sahip olduğu yer | İş |
|---|---|---|---|
| L | Lider (oturumun kendisi) | `docs/`, `shared/`, kök ayarlar | İskelet, sözleşmeler (`shared/`: tipler, RPC arayüzü, şifre biçimi), birleştirme |
| 1 | Tasarım | `design/` | Görsel yön, renk/yazı değişkenleri, 7 ekranın durağan HTML'i |
| 2 | Kasa ve kripto | `workers/kasa/`, `shared/crypto*` | Şifreleme, D1 şeması, mühürle/listele/aç, R2 yedeği |
| 3 | Giriş ve API | `workers/web/` | Passkey, davet, oturum, hız sınırı, başlıklar |
| 4 | Arayüz | `app/` | Ekranlar, PWA, service worker |
| 5 | Bildirim | `workers/kasa/bildirim/` | Saatlik zamanlayıcı, e-posta, web push, tekrar ve yıllık kontrol |
| 6 | Kurtarma ve test | `tools/kurtar/`, `tests/` | Kurtarma aracı, uçtan uca testler, sahte saatle 18 yıl testi |
| 7 | Saldırgan denetçi | kod yazmaz | Erken açma, silme, başka ailenin mektubu, tarih oynama, XSS, sızan log |

**Sıra:** A) Lider iskelet ve sözleşme → B) 1, 2, 3 aynı anda → C) 4, 5, 6 aynı anda → D) 7 denetler, sahipleri düzeltir, 7 tekrar bakar → E) Lider bitirir.
İki ajan aynı dosyaya dokunmaz. Sözleşme değişikliğini yalnızca lider yapar.

## 7. Bitti sayılma ölçütleri
- [x] Yerelde uçtan uca: iki hesap açılır → eş olarak eşleşir → "İleride doğacak çocuğum" eklenir → mektup yazılır → 5 saat içinde düzeltilir → mühür → tarih gelmeden açılamaz → yıllar ilerletilir → çocuk hesap açıp bağlanır → üç kişiye doğru metinle bildirim → üçü de okur → dördüncü hesap hiçbir şey öğrenemez
- [x] 4:59:59'da düzenlenir, 5:00:00'da düzenlenmez; eşzamanlı düzenle/mühürle; geç çalışan cron
- [x] Çalınmış ya da yeniden kullanılan QR, onaysız eşleşme, sahte "çocuğum" bağlaması reddedilir
- [x] Gününden 1 saniye önce kapalı, gün başında açık (Europe/Istanbul)
- [x] D1'de tarih, alıcı, yazan ya da şifreli metin değiştirilince açılmıyor
- [x] Mühürden sonra `web` üzerinden silme/güncelleme yolu olmadığını gösteren test
- [x] Alıcı mühürden önce hiçbir şey, mühürden sonra yalnızca kapalı zarfı görür; yabancı hiçbir zaman mektubun varlığını öğrenemiyor
- [x] Veritabanı dökümü, yanıtlar ve loglarda düz metin yok (test metniyle aranır)
- [x] D1 tamamen silinip R2 yedeği + kâğıt anahtarla mektup geri geliyor
- [x] Bildirim iki kez gitmiyor, hata olursa tekrar deniyor
- [x] 375 px ve masaüstünde ekran görüntüsüyle kontrol edildi
- [x] Denetçinin yüksek ve orta bulguları kapandı

## 8. Yayından önce insan gerekir
Cloudflare hesabı, alan adı, e-posta adreslerinin doğrulanması, gerçek anahtarın üretimi ve kâğıda basılması, gerçek iPhone'da bildirim denemesi. Test anahtarı asla gerçek yayında kullanılmaz.

## 9. Kaynaklar (25 Aralık 2026'da arama özetlerinden; uygulamadan önce ilgili sayfayı doğrula)
- R2 bucket lock: https://developers.cloudflare.com/r2/buckets/bucket-locks/
- Service binding RPC: https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/rpc/
- Workers sınırları (ücretsiz: 5 cron, çağrı başına 10 ms CPU): https://developers.cloudflare.com/workers/platform/limits/
- E-posta (ücretsiz planda yalnızca doğrulanmış adreslere; belgeler çelişkili): https://developers.cloudflare.com/email-service/platform/pricing/
- iOS web bildirimi: https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/
- Supabase duraklatma: https://supabase.com/docs/guides/platform/free-project-pausing
- Doğrulanmadı: `workers_dev = false` ile adresi tamamen kapatma. Ajan 2 belgeden teyit etsin.

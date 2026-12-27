# Herkese açmadan önce karar isteyen konular

Bunların hiçbirine karar verilmedi. Her konuda seçenekler ve bir öneri var. Fiyatlar 25 Aralık 2026'da resmî sayfalardan okundu, yayından önce yeniden bakılmalı.
**Hukukla ilgili bölümler hukuki görüş değildir. Yayından önce KVKK/GDPR bilen bir avukata danışılmalı.**

## 1. Tek anahtar herkesin mektubunu açar
Bugün kasada tek bir özel anahtar var. Çalınırsa, veritabanı ya da yedek de ele geçirilirse, bütün kullanıcıların bütün mektupları okunur. Kaybolursa hiçbiri okunamaz.

| Seçenek | Kazanç | Bedel |
|---|---|---|
| a) Bugünkü hâl: tek anahtar, tek kâğıt | En basit, kurtarması en kolay | Tek kâğıt = her şey |
| b) Kâğıdı 3 parçaya böl, 2'si yetsin | Tek kişi ne açabilir ne kaybettirebilir | Bilinen bir araçla (ör. `ssss`) yapılmalı, parçaları tutan kişiler değişince yenilenmeli |
| c) Her yıl yeni anahtar | Sızan bir anahtar yalnızca o yılın mektuplarını açar | Kasa bütün eski anahtarları da taşır, her yıl yeni kâğıt. Biçimdeki `anahtarNo` buna hazır, kasa kodu değil |
| d) Kullanıcı başına ayrı anahtar, ana anahtarla sarılı | Bir kullanıcının anahtarı yok edilince yedekteki mektupları da okunamaz olur: silme hakkı için bilinen yol | Kasada yeni tablo ve biçim `v2`; sarılı anahtarların da kalıcı yedeği gerekir |

**Öneri:** birkaç tanıdıkla denerken (a). Herkese açmadan önce (b) + (d); (c) sonra eklenebilir.
Karar isteyen: kâğıdı ya da parçaları kimler tutacak?

## 2. Ekranda ne söz verilecek?
Uygulama "mühürden sonra kimse değiştiremez, silemez" diyor; bu, uygulamanın içindeki herkes için doğru. **İşleten kişi** için teoride doğru değil: kodu değiştirebilir, kilidi kaldırabilir. Ayarlar ekranında bu açıkça yazıyor. Tanıtımda "kimse açamaz", "%100 güvenli" gibi mutlak sözler kullanılmamalı.

## 3. "Kimse silemez" ile silme hakkı
KVKK (m. 7 ve 11) ve GDPR (m. 17) kişilere verilerinin silinmesini isteme hakkı tanır. Süresiz R2 kilidi ve "silme yok" ilkesi bununla çelişebilir.

| Seçenek | Not |
|---|---|
| a) Silme talebi elle işlenir: işleten kilidi kaldırıp siler | Kod gerekmez; "kimse silemez" sözü zayıflar |
| b) Kullanıcı başına anahtar (1d): anahtar yok edilir, şifreli kalıntı okunamaz | Teknik olarak en temizi; hukuken yeterli sayılıp sayılmadığını uzman söylemeli |
| c) Kilit süresiz değil, "açılış + N yıl" | Eski veriler sonsuza dek durmaz |

Ayrıca karar isteyen: yazan hesabını sildirmek isterse alıcıya bırakılmış mühürlü mektup ne olacak? Yazan ölürse? Alıcı "bana yazılanı silin" derse?
**Bugünkü sürümde "hesabımı sil" düğmesi yok.** Herkese açmadan önce olmalı.

## 4. Kişisel veri ve çocuklar
- Aydınlatma metni (hangi veri, neden, ne kadar süre, nerede) ve kullanım koşulları yazılmalı. Veri Cloudflare'de, yani yurt dışında durur: aktarım şartları (KVKK m. 9) uzmanla konuşulmalı.
- Profil fotoğrafı da kişisel veridir: aydınlatma metninde ve hesap silmede yeri olmalı (`foto` tablosu).
- Çocuk hesabı: kaç yaşından itibaren, kimin onayıyla? GDPR'de çevrimiçi hizmet için rıza yaşı ülkeye göre 13-16; Türkiye için uzman görüşü gerekir. Uygulama şu an yaş sormuyor.
- Mektuplarda üçüncü kişilerin bilgileri ve hassas konular (sağlık, inanç) geçebilir.
- Doğum tarihi yalnızca yaş kısayolları için, isteğe bağlı tutuluyor.

## 5. E-posta ve maliyet (hedef: ayda 0 TL)
| Kalem | (a) Yalnızca bir aile | (b) Herkese açık, küçük kullanım |
|---|---|---|
| Adres | deneme: `workers.dev`, 0. Kalıcı: kendi alan adı, yıllık ücretli | aynı |
| Workers | ücretsiz plan: günde 100.000 istek, istek başına 10 ms işlemci | aynı plan yeterse 0; yetmezse Workers Paid en az 5 USD/ay |
| Veritabanı (D1) | ücretsiz: 5 GB, günde 100.000 satır yazma | aynı |
| Kilitli yedek (R2) | ücretsiz: 10 GB (100.000'den fazla mektup) | aynı; aşan GB başına ayda 0,015 USD, 1 Ocak 2027'den sonra yeni üyelikte 0,0185 |
| E-posta | Cloudflare: hesapta doğrulanmış adreslere ücretsiz | dış servisin ücretsiz kotası (aşağıda) ya da Workers Paid içindeki aylık 3.000 |
| **Aylık toplam** | **0** | **0 olabilir; büyürse 5 USD/ay** |

Kaynak: developers.cloudflare.com → workers/platform/pricing, workers/platform/limits, d1/platform/pricing, r2/pricing, email-service/platform/pricing.
Kart istenip istenmediğine R2 açılırken bakılmalı (sayfada görülmedi).
**10 ms sınırı denenmeden (b) için ücretsiz plan sözü verilemez:** passkey doğrulaması bu sınıra yakın olabilir, ancak gerçek ortamda ölçülür.

**Ücretsiz planda yabancı adreslere e-posta.** Cloudflare ücretsiz planda buna izin vermiyor. Kendi alan adıyla kullanılabilen servisler:

| Servis | Ücretsiz kota | Not | İlk ücretli |
|---|---|---|---|
| Resend | ayda 3.000, **günde 100** | herhangi bir adrese gönderilebildiği sayfada açıkça yazıyor; 3 alan adı | 20 USD/ay |
| Mailjet | ayda 6.000, günde 200 | kart istemiyor; logo ekleyip eklemediği belirsiz | 8,10 USD/ay (yıllık) |
| SMTP2GO | ayda 1.000 | kart istemiyor; Gmail gibi adresle üyelik almıyor | 10 USD/ay |
| MailerSend | ayda 500 | kart istiyor; logo eklediği anlaşılıyor | 7 USD/ay |
| Postmark | ayda 100 | kayıt için az | 15 USD/ay |
| Amazon SES | ücretsiz kota yazmıyor, 1.000'i 0,10-0,16 USD | en ucuz ücretli seçenek, kurulumu zor | kullandıkça |
| Brevo | sayfası okunamadı | elle bakılmalı | |

**Öneri:** (a) için Cloudflare. (b) için önce Resend'in ücretsiz kotası, günde 100'e dayanınca Workers Paid (3.000 dahil, tavan ücretli yükselir).
Bedeli: dış servis, alıcıların adresini, kayıt kodlarını ve "Babanız size..." cümlesini görür (mektup metnini asla). Aydınlatma metnine yazılmalı.
Servis değiştirmek: gönderim tek yerde, `workers/kasa/ortam.ts` içindeki `epostaGonder`. Günlük tavan `workers/web/wrangler.jsonc` içindeki `EPOSTA_GUNLUK_TAVAN` (kayıt ve hesap postaları); açılış günü bildirimleri tavana takılmaz ama servisin kotasına takılırsa sonraki turlarda yeniden denenir.

## 6. 18 yıl kim bakacak?
Alan adı, 5 USD, kütüphane güncellemeleri ve yıllık kontrol birinin işi. Herkese açılırsa başkalarının mektupları da bu kişiye emanet olur. İşleten bırakırsa ne olacağı (devir, mektupları toplu teslim, önceden haber) baştan yazılmalı.

## 7. Aile kuralları (ürün kararı)
Bugünkü davranış, değiştirilebilir: çocuğa yazılanı, yazanın **o anki eşi** okur; üvey çocuğa yazılanı yeni eş de okur, ayrılmış öz ebeveyn okuyamaz. "İleride doğacak çocuğum" kaydını yalnızca ilk açan ve onun o anki eşi hesaba bağlayabilir; eski eş kendi kaydını ayrıca açmalıdır. Bağ 24 saat sonra kalıcıdır: çocuk o hesabı yitirirse hesap kurtarma yolunu kullanır, mektuplar başka hesaba taşınamaz.

## 7b. Kötüye kullanım
Tehdit ya da taciz mektubu ileri tarihe kilitlenebilir ve işleten de okuyamaz. Alıcı açtığında şikâyet edebilmeli, kişiyi kaldırabilmeli. Kaldırma var, şikâyet yolu yok. Bot kaydına karşı Turnstile var; Cloudflare'in ziyaretçinin tarayıcısından topladığı bilgiler aydınlatma metninde geçmeli.

## 8. Adres kalıcı olmalı
Passkey'ler alan adına bağlıdır: adres değişirse hiçbir passkey yeni adreste çalışmaz. **Herkese açmadan önce kalıcı adres seçilmeli.** **Passkey'ler ve uzun süre bekleyecek gerçek mektuplar, başkasının yönettiği bir alan adına bağlanmamalı.**

| Aşama | Aday | Maliyet | Not |
|---|---|---|---|
| Deneme | Cloudflare'in ücretsiz `...workers.dev` adresi | 0 | `web` ayarında yalnızca deneme için `workers_dev: true`; kasa kapalı kalır. Kendi alan adı olmadan e-posta yalnızca Cloudflare'de doğrulanmış yollarla denenebilir |
| Kalıcı, herkese açık | kendi alan adın | yıllık alan adı ücreti | İşletenin kendi adına, otomatik yenilemeli |

Gerçek mektuplar **kalıcı adres seçildikten sonra** başlamalı. Deneme adresinde yazılanlar deneme sayılır, saklanacağı sözü verilmez.
Adres, passkey kimliği (`rpId`) ve e-posta göndericisi koddan değil ayardan gelir (`SITE_ADRESI`, `GONDEREN`).

Adres yine de değişmek zorunda kalırsa:
1. Eski ve yeni adres en az bir yıl birlikte açık kalır; eski adres kendi passkey'iyle girişe izin vermeyi sürdürür.
2. Bütün hesaplara e-posta: "adres değişti". Eski adrese girince uyarı görünür.
3. Kullanıcı yeni adreste kurtarma koduyla ya da 48 saatlik e-postayla kurtarma yoluyla girip yeni passkey ekler.
4. Bildirim izni ve ana ekran simgesi de yeniden kurulur.
5. Mektuplar etkilenmez: şifreleme adrese bağlı değildir.
WebAuthn'in "ilişkili adresler" özelliği (`/.well-known/webauthn`) taşımayı kolaylaştırabilir, denenmedi.

## 9. Uygulamanın adı
"Günü Gelince" (karar verildi). Tek yer: `shared/metin.ts` → `UYGULAMA_ADI`. Ad sonradan değişse bile şifre biçimindeki `gunu-gelince` sözcükleri **değiştirilmez**: eski mektuplar açılmaz olur.

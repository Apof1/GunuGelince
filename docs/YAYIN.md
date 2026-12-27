# Yayına alma

Kendi kopyanı yayınlamak için. Hesap, alan adı ve para isteyen adımları uygulamayı işletecek kişi yapar.
Komutlar proje klasöründe, sırayla çalıştırılır.

## 0. Önce gerekenler
- [ ] İşletenin adına Cloudflare hesabı, passkey ile korunmuş. Hesabın sahibi teoride mektuplara erişebilir; bu kullananlara baştan söylenir.
- [ ] Hesaba ve alan adına ulaşabilecek ikinci bir güvenilir kişi. İşleten ulaşılamaz olursa ödeme ve yenileme durmasın.
- [ ] Ödeme yolu: kart süresi dolunca ya da ödeme aksayınca kime haber gideceği belli.
- [ ] Alan adı, işletenin kendi adına, otomatik yenileme açık (başkasının alan adının altı olmaz). Yalnızca deneme için ücretsiz `workers.dev` adresi yeter: `workers/web/wrangler.jsonc` içinde `workers_dev: true`; oradaki mektuplar deneme sayılır. **Alan adı sonradan değişirse passkey'ler çalışmaz**, kurtarma kodları gerekir. 18 yıl tutulacak bir ad seç.
- [ ] E-posta kararı: ücretsiz planda yalnızca hesapta doğrulanmış adreslere e-posta gider. Başka adreslere de gitsin istenirse Workers Paid planı gerekir (fiyat: developers.cloudflare.com/email-service/platform/pricing/).

## 1. Kaynaklar
```
npx wrangler login
npx wrangler d1 create gunu-gelince-kimlik
npx wrangler d1 create gunu-gelince-mektuplar
npx wrangler r2 bucket create gunu-gelince-yedek
npx wrangler r2 bucket lock add gunu-gelince-yedek suresiz mektuplar/ --retention-indefinite --force
npx wrangler r2 bucket lock list gunu-gelince-yedek
```
Son komut `suresiz` adında, `mektuplar/` önekli, süresiz bir kural göstermeli. Göstermiyorsa **devam etme**: yedekler silinebilir kalır.
`workers/*/wrangler.jsonc` ilk `npm run derle`de `wrangler.example.jsonc`den kopyalanır, git'e girmez. Çıkan veritabanı kimliklerini ve alan adını iki `wrangler.jsonc` dosyasındaki `YAYINDA-DOLDUR...` yerlerine yaz (`SITE_ADRESI` iki dosyada aynı olmalı).
`workers/web/wrangler.jsonc` içindeki alan adını değiştir: `"routes": [{ "pattern": "ALAN-ADI", "custom_domain": true }]`.
E-posta gönderimi için alan adını Cloudflare panelinde Email Sending'e ekle, `GONDEREN` o alan adından bir adres olsun.
`workers/kasa/wrangler.jsonc` içindeki `ISLETEN_EPOSTA`ya **gerçekten okuduğun** bir adres yaz ve bu adresi Cloudflare'de doğrula. Yedek yazılamaz, anahtar yanlış girilir ya da kayıt bozulursa tek haberci bu adrestir.

### Bot onayı ve istek seli
1. Panelde Turnstile → yeni widget. Alan adı yalnızca kendi adresin, tür "Managed".
2. **Site anahtarını** `workers/web/wrangler.jsonc` içindeki `TURNSTILE_ACIK` yerine yaz. **Gizli anahtarı** dosyaya yazma, şu komut sorunca yapıştır (web ilk kez yayınlandıktan sonra): `npx wrangler secret put TURNSTILE_GIZLI -c workers/web/wrangler.jsonc`. Girilmeden kimse hesap açamaz; bu bilerek böyle.
3. Panelde Security → WAF → Rate limiting rules: ücretsiz planda bir kural var. Yol `/api/` ile başlıyorsa, IP başına 10 saniyede 50 istekten sonra engelle. Bu sel sunucuya ulaşmadan kesilir.
4. Panelde SSL/TLS → Edge Certificates: **Always Use HTTPS** açık, **Minimum TLS Version** 1.2. Açılmazsa site şifresiz `http://` ile de gelir ve ortak ağdaki biri sahte sayfa gösterebilir. Dene: `curl -sI http://ALAN-ADI` 301 dönmeli.
5. Panelde profil → Connected Applications: Wrangler dışında, kullanmadığın bir uygulamanın Workers ya da D1 yetkisi kalmasın.
6. **Bot Fight Mode'u açma:** sayfaya kendi betiğini ekliyor, güvenlik kurallarımızla çakışıyor ve belli sayfalar için kapatılamıyor.

## 2. Gerçek anahtar (bir kez)
`tools/kurtar/OKU.md`ye uy: `node tools/kurtar/anahtar-uret.ts` kâğıdı ve sunucuya girilecek anahtarları hazırlar, adımları ekrana yazar. Kâğıt, yedeği saklayandan başka birinde kapalı zarfta durur, ekran görüntüsü alınmaz, fotoğrafı çekilmez.
**Yereldeki deneme anahtarı yayında asla kullanılmaz.**

## 3. Yayın
```
npx wrangler d1 migrations apply MEKTUPLAR --remote -c workers/kasa/wrangler.jsonc
npx wrangler d1 migrations apply KIMLIK --remote -c workers/web/wrangler.jsonc
npx wrangler deploy -c workers/kasa/wrangler.jsonc
npm run derle
npx wrangler deploy -c workers/web/wrangler.jsonc
```

## 4. Açmadan önce denenecekler (gerçek mektuptan önce!)
- [ ] Hesap açma, giriş ve kurtarma gerçek Turnstile ile çalışıyor (iPhone dahil; Safari geçiş anahtarı penceresini açıyor mu bak).
- [ ] Google Authenticator bağla, başka cihazdan e-posta + uygulama koduyla gir.
- [ ] Yarına bir deneme mektubu yaz. Bugün açılmadığını, yarın 09:00'dan sonra e-posta ve bildirimin geldiğini gör.
- [ ] **Gerçek iPhone**: Safari → Paylaş → Ana Ekrana Ekle → uygulamayı oradan aç → Ayarlar'dan bildirimi aç → ertesi gün bildirimi gör. (Bu bilgisayarda denenemedi.)
- [ ] `ISLETEN_EPOSTA` kutusuna, ilk yayından sonraki 15 dakika içinde "uyarı adresin çalışıyor" postası geldi. Gelmediyse yukarıdaki adres adımına dön.
- [ ] D1 tetikleyicileri yayında da çalışıyor mu (deneme mektubunun mührü basıldıktan sonra; tablo boşken denemenin anlamı yok): `npx wrangler d1 execute MEKTUPLAR --remote -c workers/kasa/wrangler.jsonc --command "UPDATE mektup SET v = v"` **hata vermeli**.
- [ ] R2 kilidi: panelden deneme mektubunun yedeğini silmeyi dene, **silinmemeli**.
- [ ] Kurtarma tatbikatı: `node tools/kurtar/yedek-al.ts` ile yedeği indir, interneti kapat, `tools/kurtar/kurtar.html` + kâğıt anahtarla deneme mektubunu aç.
- [ ] Passkey ile girişin işlemci süresine panelden bak: ücretsiz planda sınır 10 ms.
- [ ] Cloudflare panelinde kasanın ve web'in Domains bölümünde alan adı dışında açık adres olmadığını gör.

## 5. Yılda bir
Hatırlatma e-postası gelince: girilebiliyor mu, e-posta doğru mu, alan adı ve hesap ödemesi sürüyor mu, yedeği yenile, kâğıt yerinde mi.

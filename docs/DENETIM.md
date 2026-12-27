# Denetim ve kanıt (25 Aralık 2026)

`npm test`: **282 testin 282'si geçti**, atlanan yok. Hepsi bu bilgisayarda, uydurma verilerle. `npm run tip` temiz.

## PLAN 7. bölüm ölçütleri
| Ölçüt | Kanıt |
|---|---|
| Uçtan uca senaryo: iki hesap, eş, "İleride doğacak çocuğum", düzeltme, mühür, yıllar, üç okur, dördüncü hesap | `tests/senaryo.test.ts` (gerçek HTTP, gerçek passkey imzası) |
| 4:59:59 düzenlenir, 5:00:00 düzenlenmez; yarış; geç cron | `workers/kasa/kasa.test.ts`, `tests/saldirgan-ic.test.ts` |
| Çalınmış/yeniden kullanılan QR, onaysız eşleşme, sahte bağlama | `workers/web/kisi.test.ts`, `tests/kurallar.test.ts`, `tests/saldirgan-dis.test.ts` |
| Gününden 1 sn önce kapalı, gün başında açık | `tests/zaman.test.ts`, `tests/senaryo.test.ts` |
| D1'de tarih, alıcı, yazan, şifreli metin değişince açılmıyor | `workers/kasa/kasa.test.ts` |
| Mühürden sonra silme/güncelleme yolu yok | `tests/yuzey.test.ts` (RPC ve HTTP uçlarının tam listesi, yayın paketi) |
| Alıcı yalnızca kapalı zarfı, yabancı hiçbir şeyi görür | `tests/senaryo.test.ts`, `tests/kurallar.test.ts`, `tests/denetim-f1.test.ts` |
| Döküm, yanıt ve günlükte düz metin yok | `tests/sizinti.test.ts` |
| D1 silinip R2 + kâğıt anahtarla geri geliyor | `tests/felaket.test.ts` |
| Bildirim iki kez gitmiyor, hatada yineleniyor | `workers/kasa/bildirim/bildirim.test.ts` |
| 375 px ve masaüstü | `ekran-goruntuleri/`; 44 ekran, iki boyut, iki tema çekildi, yatay taşma yok |
| Yüksek ve orta bulgular kapandı | aşağıda |

## Dört denetim
Denetçilerin hiçbiri kodu yazmadı, birbirinin bulgusunu görmedi. Bulgular kalıcı teste dönüştü.

| Denetçi | Kapsam | Bulgu | Durum |
|---|---|---|---|
| A, dışarıdan (Opus) | kayıt, oturum, kurtarma, QR, eski eş, tarayıcı | 1 yüksek, 6 orta, 5 düşük | 11 kapandı, 1 orta bilinçli kabul (aşağıda). **İkinci turu yarım kaldı** |
| B, içeriden (Opus) | web ya da veritabanı ele geçirilmiş, yedek, zaman | 1. tur: 1 kritik, 1 yüksek, 4 orta, 4 düşük. 2. tur: 6 orta, 1 düşük | hepsi kapandı |
| F1, kullanıcı gözüyle (Fable) | hesap, eşleşme, okuma yetkisi, taslak, çok sekme | 4 orta, 5 düşük | hepsi kapandı, denetçi yeniden baktı |
| F2, içeriden ve 18 yıl (Fable) | biçim, damga, cron, geri yükleme, anahtar, belgeler | 4 orta, 2 düşük; yeniden bakışta 2 düşük | hepsi kapandı. İlk altıyı denetçi yeniden doğruladı, son ikisini onun testleri doğruluyor |

**A'nın ikinci turu:** ajan, model tarafındaki güvenlik filtresine takılıp durdu; aynı iş başka sözlerle yeniden denenmedi. Yani A'nın bulgularına yapılan düzeltmelere A yeniden saldırmadı. Yerine daha dar bir iş yapıldı: ayrı bir ajan sözleşme kurallarını testledi (`tests/kurallar.test.ts`), 4 hata buldu, hepsi kapandı. F1 de aynı alanlara bağımsız baktı.
**Bilinçli kabul:** kaldırılan kişinin, kaldırılmadan önce gönderdiği ama mührü henüz basılmamış mektubu yine ulaşır. Neden: `KARARLAR.md`.

## İkinci dalga: sonradan eklenen bölümler
Cihaz onayı, authenticator, bot onayı, profil fotoğrafı, gönderim animasyonu ve son üç düzeltme. İki yeni denetçi (Opus), kodu yazmayan ve birbirini görmeyen ajanlar.

| Denetçi | Bulgu | Durum |
|---|---|---|
| Sunucu | 3 orta, 7 düşük | 9'u kapandı, 1 düşük bilinçli kabul edildi. Yeniden bakışta 1 orta, 2 düşük daha buldu (ikisini düzeltmeler doğurmuştu), hepsi kapandı. Testler: `tests/denetim-a.test.ts` |
| Ekranlar | 1 yüksek, 7 orta, 9 düşük | hepsi kapandı. Testler: `tests/denetim-b.test.ts` |

`npm test` bu dalgadan sonra: 347 testin 347'si geçti.

Yüksek olan: yayında çıkış yapan kişi sayfayı yenilemeden yeniden giremiyordu (bot onayı anahtarı unutuluyordu).

## Açık kalan küçük şeyler (düşük)
Önceki üçü kapandı:
- Kurtarmayla giren kişiye doğrulama penceresi "önce Ayarlar'dan yeni geçiş anahtarı ekle" yolunu da gösterir.
- Çocuk kaydını ilk açan kaldırırsa bağlama hakkı kaydı listesinde tutan eşine geçer; sonra ayrılsalar da çocuk bağlanabilir.
- Bağı kaldıran kişi, geri alma süresince alıcı listesinde görünmez.

## Bu bilgisayarda denenemeyenler
Gerçek iPhone (passkey, kamera, ana ekran, bildirim, klavye); gerçek push ve e-posta teslimi; gerçek Cloudflare: R2 kilidi, D1 tetikleyicileri, cron, 10 ms işlemci sınırı, Time Travel. Hepsi `YAYIN.md` 4. bölümünde açmadan önce denenecekler listesinde.

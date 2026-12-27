# Güvenlik: neye karşı korur, neye karşı korumaz

## Dürüst sınırlar
- **Uygulamayı işleten kişi** (Cloudflare hesabının sahibi) kodu değiştirip kasayı açabilir, kilidi kaldırıp silebilir. "Kimse açamaz" denemez; ekranda da böyle yazar.
- **`web` ele geçirilirse** saldırgan gününden önce açamaz ve silemez, ama o andan sonra yazılan yeni mektupları yazılırken görebilir (sayfanın kodunu o sunar), 5 saatlik bekleme içindekileri görüp değiştirebilir, günü gelmişleri okuyabilir, ileride katılacak kişi kayıtlarını yanlış hesaba bağlayabilir.
- **Veritabanına yazabilen biri** mühürlü mektubu açamaz ve sahtesiyle değiştiremez (damga), ama satırı silip gizleyebilir (kilitli yedek durur, `geri-yukle` geri getirir), sahte zarf görüntüsü ve sahte "mesajınız var" haberi üretebilir, 5 saatlik bekleme içindeki mektubu eski sürümüne döndürebilir, vazgeçilmiş mektubu ya da geri alınmış bir kişi bağını geri koyabilir, yeni gönderimleri durdurabilir (işletene uyarı gider).
- **Passkey'in bulut hesabı (iCloud, Google) çalınırsa** saldırgan yeni cihazdan giremez, eski cihazın onayı gerekir. Açık telefonu ve kilidini birlikte ele geçiren ise onaylı cihazdadır; ona karşı Ayarlar'daki Cihazların bölümünden uzaktan çıkarma var. Onay sayısını telefonda birine okuyan kullanıcıyı uygulama koruyamaz, yalnızca uyarır.
- **Authenticator sırrı** özet olarak saklanamaz, kimlik veritabanında ve onun yedeğinde durur. Tek başına girdirmez, e-posta kutusu da gerekir. E-postası ve authenticator'ı (ör. aynı Google hesabı) birlikte çalınan kişinin hesabına beklemeden girilebilir; cihazlarına uyarı gider.
- **Yazılan cihaz ele geçirilmişse** koruma yoktur. Taslak cihazda şifresiz durur, mühürlenince silinir.
- **Kâğıt anahtar + yedek bir araya gelirse** her mektup açılır. İkisi ayrı yerde, ayrı kişide durmalı.
- **Kuantum bilgisayar:** P-256, yeterince büyük bir kuantum bilgisayara dayanmaz. Bu yüzden şifreli metin de hiçbir yerden dışarı verilmez. Tarayıcılar ML-KEM'i desteklediğinde `v2` biçimi düşünülmeli.

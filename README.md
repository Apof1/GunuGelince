<p align="right"><a href="README.md"><img src="docs/dil/tr-on.svg" height="34" alt="Türkçe"></a> <a href="README.en.md"><img src="docs/dil/en-off.svg" height="34" alt="English"></a></p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/kapak-dark.svg">
  <img src="docs/kapak-light.svg" alt="Günü Gelince. Günü gelene kadar mühürlü kalan mektuplar." width="100%">
</picture>

Bugün yaz, 2044'te açılsın. O güne kadar yazan bile okuyamaz. **[gunugelince.com](https://gunugelince.com)**

> Site hâlâ deneme aşamasında, gerçek mektup yazma.

<p align="center">
<img src="ekran-goruntuleri/telefon/06-mektup-yaz.png" alt="Mektup yazma ekranı" width="24%">
<img src="ekran-goruntuleri/telefon/10-5-saatlik-mum.png" alt="Mühürden önceki beş saatlik mum" width="24%">
<img src="ekran-goruntuleri/telefon/11-raf.png" alt="Bekleyen zarfların rafı" width="24%">
<img src="ekran-goruntuleri/telefon/13-gunu-geldi.png" alt="Günü gelen zarf" width="24%">
</p>

## Nasıl çalışır

1. **Yaz.** Mektup daha cihazındayken şifrelenir.
2. **Bekle.** Beş saat boyunca bir mum yanar. O sürede düzeltebilir ya da vazgeçebilirsin.
3. **Mühür basılır.** Artık metin de tarih de değişmez.
4. **Günü gelir.** Yazana ve seçtiği kişilere haber gider, herkes mührü kendi kırar.

```mermaid
flowchart LR
    T[Tarayıcı<br>şifreler] --> W[web] --> K[kasa<br>dışarıya kapalı]
    K --> D[(D1)]
    K --> R[(R2<br>kilitli yedek)]
```

Anahtar yalnız kasada durur ve kasanın "sil" diye bir komutu yoktur. İşleten kişinin teorik erişimi dahil bütün sınırlar [docs/GUVENLIK.md](docs/GUVENLIK.md) içinde.

<details>
<summary><b>Bilgisayarında denemek</b></summary>
<br>

```
npm install
npm start
```

`http://localhost:8787` adresini aç, uydurma bir e-postayla hesap aç. Kodlar ve e-postalar terminale düşer, gerçekten gitmez. Aynı terminale şunlar yazılabilir:

| Komut | Ne yapar |
|---|---|
| `ileri 5` | Saati 5 saat ileri alır, mühür basılır |
| `saat 2044-06-15 09:00` | O güne gider |
| `saat bugun` | Bugüne döner |
| `cik` | Kapatır |

Testler `npm test`, tip denetimi `npm run tip`.

</details>

<details>
<summary><b>Belgeler</b></summary>
<br>

[Plan](PLAN.md) · [Sözleşme](docs/SOZLESME.md) · [Şifre biçimi](docs/BICIM.md) · [Kararlar](docs/KARARLAR.md) · [Güvenlik](docs/GUVENLIK.md) · [Denetim](docs/DENETIM.md) · [Yayın öncesi](docs/YAYIN-ONCESI.md) · [Yayın](docs/YAYIN.md)

</details>

<p align="right"><a href="README.md"><img src="docs/dil/tr-off.svg" height="30" alt="Türkçe"></a> <a href="README.en.md"><img src="docs/dil/en-on.svg" height="30" alt="English"></a></p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/kapak-en-dark.svg">
  <img src="docs/kapak-en-light.svg" alt="Günü Gelince. Letters that stay sealed until their day comes." width="100%">
</picture>

Write today, open in 2044. Until that day not even the writer can read it. **[gunugelince.com](https://gunugelince.com)** ("günü gelince" means "when its day comes")

> The site is still in testing, don't write a real letter yet.

<p align="center">
<img src="ekran-goruntuleri/telefon/06-mektup-yaz.png" alt="Writing a letter" width="24%">
<img src="ekran-goruntuleri/telefon/10-5-saatlik-mum.png" alt="The five hour candle before the seal" width="24%">
<img src="ekran-goruntuleri/telefon/11-raf.png" alt="The shelf of waiting envelopes" width="24%">
<img src="ekran-goruntuleri/telefon/13-gunu-geldi.png" alt="An envelope whose day has come" width="24%">
</p>

## How it works

1. **Write.** The letter is encrypted while it is still on your device.
2. **Wait.** A candle burns for five hours. During that time you can edit it or change your mind.
3. **The seal is pressed.** From now on neither the text nor the date changes.
4. **Its day comes.** The writer and the people they chose are told, and each one breaks the seal themselves.

```mermaid
flowchart LR
    T[Browser<br>encrypts] --> W[web] --> K[vault<br>closed to the outside]
    K --> D[(D1)]
    K --> R[(R2<br>locked backup)]
```

The key lives only in the vault, and the vault has no "delete" command. Every limit, including the operator's theoretical access, is written down in [docs/GUVENLIK.md](docs/GUVENLIK.md) (in Turkish).

<details>
<summary><b>Trying it on your computer</b></summary>
<br>

```
npm install
npm start
```

Open `http://localhost:8787` and sign up with a made-up e-mail. Codes and e-mails are printed in the terminal, nothing is really sent. You can type these in the same terminal:

| Command | What it does |
|---|---|
| `ileri 5` | Moves the clock 5 hours ahead, the seal is pressed |
| `saat 2044-06-15 09:00` | Jumps to that day |
| `saat bugun` | Back to today |
| `cik` | Quits |

Tests: `npm test`. Type check: `npm run tip`.

</details>

<details>
<summary><b>Documents (in Turkish)</b></summary>
<br>

[Plan](PLAN.md) · [Contract](docs/SOZLESME.md) · [Cipher format](docs/BICIM.md) · [Decisions](docs/KARARLAR.md) · [Security](docs/GUVENLIK.md) · [Audit](docs/DENETIM.md) · [Before release](docs/YAYIN-ONCESI.md) · [Release](docs/YAYIN.md)

</details>

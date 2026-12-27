// Yalnızca durağan önizleme: #durum ile ekran değiştirir, animasyonları sınıf ekleyerek oynatır. Yayına girmez.
const ekranlar = [...document.querySelectorAll("main")];
const azHareket = matchMedia("(prefers-reduced-motion: reduce)").matches;
const cubuk = document.createElement("nav");
cubuk.className = "onizleme";
cubuk.setAttribute("aria-label", "Önizleme durumları");
for (const e of ekranlar) {
  const a = document.createElement("a");
  a.href = `#${e.id}`;
  a.textContent = e.id;
  cubuk.append(a);
}
if (new URLSearchParams(location.search).has("cubuk")) document.body.append(cubuk);

function goster() {
  const secili = ekranlar.find((e) => e.id === location.hash.slice(1)) ?? ekranlar[0];
  for (const e of ekranlar) e.hidden = e !== secili;
  scrollTo(0, 0);
  const zarf = secili.querySelector(".oynat-muhur");
  if (!zarf) return;
  zarf.classList.remove("basildi");
  zarf.classList.replace("bekliyor", "basiliyor") || zarf.classList.add("basiliyor");
  setTimeout(() => zarf.classList.replace("basiliyor", "basildi"), azHareket ? 0 : 1500);
}
addEventListener("hashchange", goster);
goster();

document.addEventListener("submit", (o) => o.preventDefault());
document.addEventListener("click", (o) => {
  const d = o.target.closest("button, [data-zarf-ac]");
  if (!d) return;
  if (d.dataset.ac) document.getElementById(d.dataset.ac).showModal();
  if ("kapat" in d.dataset) d.closest("dialog").close();
  if ("duz" in d.dataset) d.setAttribute("aria-pressed", String(document.querySelector("div.mektup").classList.toggle("mektup-duz")));
  if ("zarfAc" in d.dataset) {
    const zarf = d.closest("main").querySelector(".buyuk-zarf");
    if (zarf.classList.contains("aciliyor")) return;
    zarf.classList.add("aciliyor");
    setTimeout(() => {
      zarf.classList.remove("aciliyor");
      location.hash = "okuma";
    }, azHareket ? 0 : 2400);
  }
});
document.getElementById("sakladim")?.addEventListener("change", (o) => {
  document.getElementById("kod-bitir").disabled = !o.target.checked;
});

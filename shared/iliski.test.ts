import assert from "node:assert/strict";
import { test } from "node:test";
import { ROLLER } from "./bicim.ts";
import { type Iliski, iliskiUygun, type Kisi, okurlariKur, okurlarUygun } from "./iliski.ts";

const kisi = (hedefId: string, iliski: Iliski, ben: Iliski): Kisi => ({ id: `kayit-${hedefId}`, hedefId, ad: hedefId, iliski, ben, dogumTarihi: null, hesapVar: true, yazilabilir: true, bagGeriAlinabilir: false });
const es = kisi("b-es", "es", "es");
const kizi = kisi("a-kiz", "kiz", "baba");
const dost = kisi("d-dost", "diger", "diger");
const herkes = [es, kizi, dost];
const ben = (bildir = true) => ({ kimlik: "c-ben", yazan: "kendim" as const, bildir });

test("iliskiUygun: yalnızca karşılıklı roller", () => {
  const uygun = ROLLER.flatMap((a) => ROLLER.filter((b) => iliskiUygun(a, b)).map((b) => `${a}-${b}`));
  assert.deepEqual(uygun.sort(), ["anne-cocuk", "anne-kiz", "anne-ogul", "baba-cocuk", "baba-kiz", "baba-ogul", "cocuk-anne", "cocuk-baba", "diger-diger", "es-es", "kiz-anne", "kiz-baba", "ogul-anne", "ogul-baba"]);
  for (const x of [null, undefined, "amca", 5]) assert.equal(iliskiUygun(x, x), false);
});

test("okurlariKur: yazan hep var, çocuğa yazılınca eş bildirimsiz eklenir, sıralıdır", () => {
  assert.deepEqual(okurlariKur("c-ben", true, [], herkes), [ben()]);
  assert.deepEqual(okurlariKur("c-ben", false, [dost], herkes), [ben(false), { kimlik: "d-dost", yazan: "diger", bildir: true }]);
  const cocuga = okurlariKur("c-ben", true, [kizi], herkes);
  assert.deepEqual(cocuga, [{ kimlik: "a-kiz", yazan: "baba", bildir: true }, { kimlik: "b-es", yazan: "es", bildir: false }, ben()]);
  assert.deepEqual(okurlariKur("c-ben", true, [kizi, es], herkes).filter((o) => o.kimlik === "b-es"), [{ kimlik: "b-es", yazan: "es", bildir: true }]);
});

test("okurlarUygun: kurulan liste geçer, oynanmış liste geçmez", () => {
  for (const secilen of [[], [es], [dost], [kizi], [kizi, es, dost]]) assert.ok(okurlarUygun(okurlariKur("c-ben", true, secilen, herkes), herkes));
  assert.ok(okurlarUygun(okurlariKur("c-ben", true, [kizi], [kizi]), [kizi])); // eş yoksa aranmaz
  const cocuga = okurlariKur("c-ben", true, [kizi], herkes);
  assert.equal(okurlarUygun(cocuga.filter((o) => o.yazan !== "es"), herkes), false, "eş çıkarılmış");
  assert.equal(okurlarUygun([...cocuga, { kimlik: "e-yabanci", yazan: "diger", bildir: true }], herkes), false, "yabancı");
  assert.equal(okurlarUygun([ben(), { kimlik: "d-dost", yazan: "baba", bildir: true }], herkes), false, "yanlış rol");
});

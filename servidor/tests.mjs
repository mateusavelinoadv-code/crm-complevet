// Testes sem tocar no WhatsApp: número, saúde e trava de login.
import assert from "node:assert";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
process.env.SUPABASE_URL = "https://exemplo.supabase.co";
process.env.SUPABASE_ANON_KEY = "anon-de-teste";
const { normalizarNumero, servidor } = require("./server.js");

assert.equal(normalizarNumero("62 99999-9999"), "5562999999999");
assert.equal(normalizarNumero("+55 62 98161-8773"), "5562981618773");
assert.equal(normalizarNumero("062984876321"), "5562984876321");
assert.equal(normalizarNumero("+55 062 98487-6321"), "5562984876321");
assert.equal(normalizarNumero("123"), null);
assert.equal(normalizarNumero(""), null);

await new Promise(r => servidor.listen(0, r));
const base = "http://127.0.0.1:" + servidor.address().port;
const saude = await (await fetch(base + "/saude")).json();
assert.equal(saude.ok, true);
assert.equal(saude.codigo, undefined);
const semLogin = await fetch(base + "/whatsapp/status");
assert.equal(semLogin.status, 401);
const codigoSemLogin = await fetch(base + "/whatsapp/codigo", {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ numero: "62999999999" })
});
assert.equal(codigoSemLogin.status, 401);
const conversasSemLogin = await fetch(base + "/whatsapp/conversas");
assert.equal(conversasSemLogin.status, 401);
const enviarSemLogin = await fetch(base + "/whatsapp/enviar", {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ numero: "62999999999", texto: "oi" })
});
assert.equal(enviarSemLogin.status, 401);
servidor.close();
console.log("testes do servidor: ok");

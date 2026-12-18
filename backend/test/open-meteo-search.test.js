const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createWeatherClient } = require("../src/services/weather-client");
const meteo = require("../../frontend/open-meteo.js");

const payload = { results: [
  { name: "Canoas", admin1: "Rio Grande do Sul", country: "Brasil", latitude: -29.91667, longitude: -51.18333, timezone: "America/Sao_Paulo" },
  { name: "Canoas", admin1: "Santa Catarina", country: "Brasil", latitude: -27.17, longitude: -50.35, timezone: "Fuso/Invalido" },
  { name: "Canoas", latitude: 9.97, longitude: -83.9 },
] };
const reply = (body, status = 200, headers = {}) => Promise.resolve({
  ok: status >= 200 && status < 300, status, json: async () => body, headers: { get: name => headers[name.toLowerCase()] ?? null },
});
// Relógio e temporizador falsos: nenhuma espera real.
function harness({ send, fallback } = {}) {
  let clock = Date.UTC(2026, 11, 17, 15);
  const calls = [], backend = [];
  const search = meteo.createCitySearch({
    now: () => clock, setTimer: () => 1, clearTimer() {},
    fetch: (url, init) => { calls.push({ url, init }); return send(url, init, calls.length); },
    fallback: async (term, signal) => { backend.push(term); return fallback ? fallback(term, signal) : { data: [{ cidade: "Do backend", lat: 1, lon: 2, timezone: null }] }; },
  });
  return { search, calls, backend, tick: ms => { clock += ms; } };
}

test("sucesso devolve o mesmo formato e a mesma validação de findCities do backend", async () => {
  const backend = createWeatherClient({ requestJson: async () => payload, logger: { error() {} } });
  const expected = await backend.findCities("Canoas", 5);
  const { search, calls } = harness({ send: () => reply(payload) });
  const cities = await search.search("Canoas");
  assert.deepEqual(cities, expected);
  assert.equal(cities[0].cidade, "Canoas, Rio Grande do Sul");
  assert.equal(cities[1].timezone, null);
  assert.equal(cities[2].country, undefined);
  const url = new URL(calls[0].url);
  assert.equal(url.origin + url.pathname, "https://geocoding-api.open-meteo.com/v1/search");
  assert.deepEqual(Object.fromEntries(url.searchParams), { name: "Canoas", count: "5", language: "pt", format: "json" });
  // Mesmos limites: no máximo cinco itens, e qualquer item inválido derruba a resposta.
  const many = { results: Array.from({ length: 9 }, (_, i) => ({ name: "C" + i, latitude: 1, longitude: 2 })) };
  assert.equal(meteo.parseCities(many).length, 5);
  for (const bad of [{ results: [{ name: "X", latitude: 91, longitude: 0 }] }, { results: [{ name: "", latitude: 1, longitude: 1 }] },
    { results: "x" }, { error: true }, []]) assert.throws(() => meteo.parseCities(bad), error => error.status === 502);
  assert.throws(() => meteo.parseCities({}), error => error.status === 404);
  assert.throws(() => meteo.parseCities({ results: [] }), error => error.status === 404);
});

test("a chamada direta não envia cabeçalhos próprios, para não gerar preflight de CORS", async () => {
  const { search, calls } = harness({ send: () => reply(payload) });
  await search.search("Canoas");
  assert.equal(calls.length, 1);
  assert.equal("headers" in calls[0].init, false);
  assert.equal(calls[0].init.credentials, "omit");
  assert.equal(calls[0].init.referrerPolicy, "no-referrer");
});

test("429 guarda o prazo do Retry-After em memória e não repete antes dele, nem no backend", async () => {
  const { search, calls, backend, tick } = harness({ send: () => reply({}, 429, { "retry-after": "120" }) });
  await assert.rejects(search.search("canoas"), error => error.status === 429 && error.retryAfter === 120);
  tick(30000);
  await assert.rejects(search.search("recife"), error => error.status === 429 && error.retryAfter === 90);
  assert.equal(calls.length, 1);
  assert.deepEqual(backend, []);
  tick(90000);
  await assert.rejects(search.search("recife"), error => error.status === 429);
  assert.equal(calls.length, 2);
  // Sem Retry-After legível: espera padrão de 60 s, como o backend.
  const bare = harness({ send: () => reply({}, 429) });
  await assert.rejects(bare.search.search("canoas"), error => error.retryAfter === 60);
  assert.equal(meteo.retrySeconds("Wed, 17 Dec 2026 15:02:00 GMT", Date.UTC(2026, 11, 17, 15)), 120);
});

test("erro de rede, CORS ou 5xx usa /api/buscar-cidade e suspende a chamada direta por 5 minutos", async () => {
  const failures = [() => Promise.reject(new TypeError("Failed to fetch")), () => reply({}, 503),
    () => Promise.resolve({ ok: true, status: 200, json: async () => { throw new SyntaxError("json"); } })];
  for (const failing of failures) {
    const { search, calls, backend, tick } = harness({ send: failing });
    assert.equal((await search.search("canoas"))[0].cidade, "Do backend");
    assert.deepEqual(backend, ["canoas"]);
    await search.search("recife");
    assert.equal(calls.length, 1, "a chamada direta fica suspensa");
    assert.deepEqual(backend, ["canoas", "recife"]);
    tick(300001);
    await search.search("manaus");
    assert.equal(calls.length, 2);
  }
});

test("sem resultados (404) e cancelamento não caem para o backend; o limite do plano B segue o backend", async () => {
  const empty = harness({ send: () => reply({ generationtime_ms: 0.3 }) });
  await assert.rejects(empty.search.search("zzzz"), error => error.status === 404);
  assert.deepEqual(empty.backend, []);
  const aborted = harness({ send: (url, init) => new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted")))) });
  const controller = new AbortController();
  const pending = aborted.search.search("canoas", { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, error => error.name === "AbortError");
  assert.deepEqual(aborted.backend, []);
  const limited = harness({ send: () => Promise.reject(new TypeError("x")), fallback: () => { throw Object.assign(new Error("limite"), { status: 429, retryAfter: 30 }); } });
  await assert.rejects(limited.search.search("canoas"), error => error.status === 429 && error.retryAfter === 30);
});

test("cache de 1 hora por termo, sem diferenciar caixa nem espaços", async () => {
  const { search, calls, tick } = harness({ send: () => reply(payload) });
  const first = await search.search("Canoas");
  first[0].cidade = "alterada";
  assert.equal((await search.search("  canoas ")).at(0).cidade, "Canoas, Rio Grande do Sul");
  assert.equal(calls.length, 1);
  tick(3600000 - 1);
  await search.search("CANOAS");
  assert.equal(calls.length, 1);
  tick(2);
  await search.search("canoas");
  assert.equal(calls.length, 2);
  await search.search("recife");
  assert.equal(calls.length, 3);
});

test("no máximo uma requisição direta por vez: a nova busca cancela a anterior", async () => {
  const signals = [];
  const { search } = harness({ send: (url, init, n) => {
    signals.push(init.signal);
    return n === 1 ? new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted")))) : reply(payload);
  } });
  const first = search.search("cano");
  const second = search.search("canoas");
  await assert.rejects(first, error => error.name === "AbortError");
  assert.equal((await second).length, 3);
  assert.equal(signals[0].aborted, true);
  assert.equal(signals[1].aborted, false);
});

test("termos fora das regras da rota são recusados antes de qualquer requisição", async () => {
  const { search, calls, backend } = harness({ send: () => reply(payload) });
  for (const term of ["ca", "  ab ", "a<b>c", "x".repeat(121), "ab\u0001c", 7]) {
    await assert.rejects(search.search(term), error => error.status === 400);
  }
  assert.equal(calls.length + backend.length, 0);
});

test("coordenadas digitadas à mão ficam com 3 casas; as da cidade escolhida e da instalação carregada não mudam", () => {
  assert.equal(meteo.roundCoordinate(-29.91667), -29.917);
  assert.equal(meteo.roundCoordinate(-22.60834), -22.608);
  assert.equal(meteo.roundCoordinate(0.0004), 0);
  assert.equal(Object.is(meteo.roundCoordinate(-0.0004), 0), true);
  assert.equal(meteo.roundCoordinate(NaN) !== meteo.roundCoordinate(NaN), true);
  const city = { latitude: -29.91667, longitude: -51.18333 };
  assert.deepEqual(meteo.manualCoordinates({ latitude: -29.91667, longitude: -51.18333 }, city), city);
  // Só a latitude foi digitada: a longitude da cidade continua como o provedor devolveu.
  assert.deepEqual(meteo.manualCoordinates({ latitude: -29.123456, longitude: -51.18333 }, city), { latitude: -29.123, longitude: -51.18333 });
  assert.deepEqual(meteo.manualCoordinates({ latitude: -29.123456, longitude: -51.987654 }, null), { latitude: -29.123, longitude: -51.988 });
  const source = fs.readFileSync(path.join(__dirname, "../../frontend/installation-settings.js"), "utf8");
  assert.match(source, /visit\.apply\(visitorValues\(\), official\)/);
  assert.doesNotMatch(source.slice(source.indexOf("adminSave.addEventListener")), /visitorValues/);
});

test("as páginas com busca carregam open-meteo.js e o aviso de privacidade; o build publica o arquivo", () => {
  const read = name => fs.readFileSync(path.join(__dirname, "../../frontend", name), "utf8");
  const aviso = "A busca de cidades é feita pelo seu navegador, direto no Open-Meteo.";
  for (const page of ["previsao.html", "configuracoes.html"]) {
    const html = read(page);
    assert.match(html, /<script src="open-meteo\.js"><\/script>/);
    assert.ok(html.indexOf("open-meteo.js") < html.indexOf("visitor.js"));
    assert.ok(html.includes(aviso), page);
  }
  assert.match(read("previsao.html"), /<p id="busca-privacidade">/);
  assert.match(fs.readFileSync(path.join(__dirname, "../../scripts/build-frontend.js"), "utf8"), /\[\\w-\]\+\\\.\(html\|css\|js/);
  assert.match("open-meteo.js", /^[\w-]+\.(html|css|js|svg|webp|woff2|txt)$/);
});

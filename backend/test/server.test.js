const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createEcoflowServer } = require("../server");
const { readConfig } = require("../config");
const { validateTelemetry } = require("../security");
const { createMemoryRepository } = require("../src/repositories/memory-repository");

// Credenciais sintéticas, exclusivas dos testes; nunca usadas no serviço real.
const deviceKey = "test-device-".padEnd(64, "d");
const adminKey = "test-admin-".padEnd(64, "a");
const simulationPassword = "fixture lake blue orchard";
const simulationHeaders = { "x-simulation-password": simulationPassword };
const environment = { DEVICE_API_KEY: deviceKey, ADMIN_API_KEY: adminKey, SIMULATION_PASSWORD: simulationPassword };
const reading = { tensao: 40, corrente: 5, potencia: 200, temperatura: 35.5 };
const weatherFor = local => ({
  clima: { cidade: local.cidade, temperatura: 25, nebulosidade: 15, fator_geracao: 1, descricao: "Céu limpo", icone: "01d" },
  previsao: Array.from({ length: 7 }, (_, i) => ({ dia: "Ter", data: `${17 + i}/11`, geracao_est: 14 })),
});

async function start(t, overrides = {}, env = environment) {
  const calls = [];
  const events = [];
  const weatherClient = {
    async findCity(nome) { calls.push(["find", nome]); return { cidade: `${nome}, RJ`, lat: -22, lon: -43 }; },
    async getWeather(local) { calls.push(["weather", local]); return weatherFor(local); },
    async getCurrent(local) { calls.push(["weather", local]); return { ...weatherFor(local).clima, observedAt: new Date().toISOString() }; },
    async getForecast(local) { return weatherFor(local).previsao; },
    ...overrides,
  };
  const runtime = createEcoflowServer({ config: readConfig(env), repository: createMemoryRepository(),
    weatherClient, logger: { error() {}, log() {} } });
  t.mock.method(runtime.io, "to", () => ({ emit: (name, data) => events.push({ name, data: structuredClone(data) }) }));
  t.after(() => runtime.close());
  await runtime.initialize();
  await new Promise((resolve, reject) => {
    runtime.server.once("error", reject);
    runtime.server.listen(0, "127.0.0.1", resolve);
  });
  const base = `http://127.0.0.1:${runtime.server.address().port}`;
  const request = async (path, options = {}) => {
    const response = await fetch(`${base}${path}`, options);
    const text = await response.text();
    let body;
    try { body = JSON.parse(text); } catch { body = text; }
    return { status: response.status, headers: response.headers, body };
  };
  const post = (path, body, headers = {}) => request(path, {
    method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body),
  });
  return { ...runtime, request, post, calls, events };
}

test("configuração falha sem chaves, com chaves fracas ou iguais", () => {
  for (const env of [{}, { ...environment, DEVICE_API_KEY: "curta" }, { ...environment, ADMIN_API_KEY: deviceKey }]) {
    assert.throws(() => readConfig(env));
  }
  const config = readConfig(environment);
  assert.equal(config.port, 3001);
  assert.equal(config.deviceApiKey, deviceKey);
  assert.ok(config.allowedOrigins.includes("http://localhost:5500"));
});

test("configuração valida porta e origens exatas", () => {
  for (const PORT of ["0", "65536", "abc", "2.5"]) assert.throws(() => readConfig({ ...environment, PORT }));
  for (const ALLOWED_ORIGINS of ["*", "null", "", "https://example.com/path", "ftp://example.com", "https://example.com/"]) {
    assert.throws(() => readConfig({ ...environment, ALLOWED_ORIGINS }));
  }
  const config = readConfig({ ...environment, PORT: "8080", ALLOWED_ORIGINS: "https://example.com, https://example.com" });
  assert.equal(config.port, 8080);
  assert.deepEqual(config.allowedOrigins, ["https://example.com"]);
});

test("configuração aceita frase de simulação exclusiva e não guarda o valor na configuração", () => {
  for (const value of [adminKey, deviceKey, "curta", " " + simulationPassword, simulationPassword + "\n", "x".repeat(129)]) {
    assert.throws(() => readConfig({ ...environment, SIMULATION_PASSWORD: value }), error => error.variable === "SIMULATION_PASSWORD");
  }
  const config = readConfig(environment);
  assert.match(config.simulationPasswordDigest, /^[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify(config).includes(simulationPassword));
  assert.throws(() => readConfig({ ...environment, SIMULATION_PASSWORD: "", DEFAULT_SOURCE: "simulated" }),
    error => error.variable === "SIMULATION_PASSWORD");
});

test("importação e criação não consultam clima nem iniciam simulação", async t => {
  const api = await start(t);
  assert.equal(api.getMode(), "real");
  assert.deepEqual(api.calls, []);
  assert.deepEqual(api.events, []);
});

test("simulação explícita inicia uma vez e deixa de sobrescrever telemetria aceita", async t => {
  const api = await start(t);
  await api.post("/api/modo-simulado", undefined, simulationHeaders);
  const beforeTick = api.events.length;
  t.mock.timers.enable({ apis: ["setInterval"] });
  api.startBackgroundTasks();
  api.startBackgroundTasks();
  await api.refreshMeteorology();
  t.mock.timers.tick(3000);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(api.events.length, beforeTick + 2); // Uma amostra e a atualização do clima.
  assert.equal(api.calls.filter(([type]) => type === "weather").length, 1);
  await api.post("/api/dados", reading, { "x-api-key": deviceKey });
  const before = (await api.request("/api/dados")).body;
  const count = api.events.length;
  t.mock.timers.tick(9000);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(api.events.length, count);
  assert.deepEqual((await api.request("/api/dados")).body, before);
});

test("ingestão exige a chave do dispositivo, não a chave administrativa", async t => {
  const api = await start(t);
  const before = (await api.request("/api/dados")).body;
  for (const headers of [{}, { "x-api-key": "incorreta" }, { "x-api-key": adminKey }, { "x-admin-key": adminKey }]) {
    assert.equal((await api.post("/api/dados", reading, headers)).status, 401);
  }
  assert.deepEqual((await api.request("/api/dados")).body, before);
  assert.equal(api.getMode(), "real");
  assert.equal(api.events.length, 0);
});

test("instalação pública exige a chave administrativa para editar e rejeita revisões antigas", async t => {
  const api = await start(t);
  const { body: { data: [site] } } = await api.request("/api/instalacoes");
  const { name, timezone, latitude, longitude, performanceRatio, tiltDeg, azimuthDeg, settingsRevision } = site;
  const draft = { name, timezone, latitude, longitude, performanceRatio, tiltDeg, azimuthDeg, settingsRevision,
    panelCount: 10, panelPowerWp: 425, tariffPerKwh: 1.25, investment: 7000 };
  function update(data, headers = {}) {
    return api.request("/api/instalacoes", { method: "PUT", headers: { "Content-Type":"application/json", ...headers }, body: JSON.stringify(data) });
  }
  for (const headers of [{}, simulationHeaders, { "x-api-key": deviceKey }]) assert.equal((await update(draft, headers)).status, 401);
  const admin = { "x-admin-key": adminKey };
  assert.equal((await update({ ...draft, longitude: 181 }, admin)).status, 400);
  const saved = await update(draft, admin);
  assert.equal(saved.status, 200);
  assert.equal(saved.body.data[0].installedPowerW, 4250);
  assert.equal(saved.body.data[0].settingsRevision, 1);
  assert.equal((await update(draft, admin)).status, 409);
  assert.equal((await api.request("/api/dados")).body.potencia_instalada, 4250);
  assert.equal((await api.post("/api/simular", { cenario: "ceu_limpo" }, simulationHeaders)).status, 400);
  assert.equal((await api.post("/api/simular", { cenario: "ceu_limpo", hora: "12:00" }, simulationHeaders)).status, 200);
  assert.equal((await api.request("/api/dados")).body.potencia, 4250);
  await new Promise(resolve => setTimeout(resolve, 4));
  assert.equal((await api.post("/api/simular", { cenario: "nublado", hora: "22:45" }, simulationHeaders)).status, 200);
  const night = (await api.request("/api/dados")).body;
  assert.equal(night.potencia, 0);
  assert.deepEqual(night.simulacao, { cenario: "nublado", hora: "22:45" });
  assert.equal((await api.post("/api/encerrar-simulacao", {}, simulationHeaders)).status, 200);
  assert.equal((await api.request("/api/dados")).body.origem, "real");
  assert.deepEqual(api.calls, []);
});

test("sugestões para instalação consultam apenas geocodificação e mantêm a configuração", async t => {
  const searches = [];
  const data = [{ cidade: "Niterói", lat: -22.88, lon: -43.1, timezone: "America/Sao_Paulo" }];
  const api = await start(t, { async findCities(query) { searches.push(query); return data; } });
  const before = (await api.request("/api/instalacoes")).body;
  const path = "/api/buscar-cidade/";
  assert.equal((await api.request(path + "ni?sugestoes=1")).status, 400);
  assert.equal((await api.request(path + "Niteroi?sugestoes=1&lat=-22")).status, 400);
  assert.deepEqual((await api.request(path + "Niter%C3%B3i?sugestoes=1")).body, { data });
  assert.deepEqual(searches, ["Niterói"]);
  assert.deepEqual(api.calls, []);
  assert.deepEqual((await api.request("/api/instalacoes")).body, before);
});

test("telemetria válida atualiza snapshot e publica evento com contrato do ESP32", async t => {
  const api = await start(t);
  const result = await api.post("/api/dados", reading, { "x-api-key": deviceKey });
  assert.equal(result.status, 200);
  assert.equal(result.body.status, "ok");
  assert.equal(result.body.modo, "real");
  assert.equal(result.body.created, true);
  assert.equal(typeof result.body.measurementId, "string");
  assert.equal(api.getMode(), "real");
  const snapshot = (await api.request("/api/dados")).body;
  assert.equal(snapshot.potencia, 200);
  assert.equal(snapshot.temperatura_painel, 35.5);
  assert.equal(api.events.length, 1);
  assert.equal(api.events[0].name, "atualizacao");
  assert.deepEqual(api.events[0].data, snapshot);
});

test("payloads inválidos não alteram estado, modo nem eventos", async t => {
  const api = await start(t);
  const before = (await api.request("/api/dados")).body;
  const invalid = [{}, [], null, { ...reading, tensao: "40" }, { ...reading, corrente: null },
    { ...reading, potencia: -1 }, { ...reading, potencia: 150001 }, { ...reading, temperatura: 151 },
    { ...reading, temperatura: -51 }, { ...reading, tensao: 1501 }, { ...reading, corrente: 101 },
    { ...reading, extra: true }, { tensao: 40, corrente: 5, potencia: 200 }];
  for (const body of invalid) {
    const response = await api.post("/api/dados", body, { "x-api-key": deviceKey });
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.deepEqual((await api.request("/api/dados")).body, before);
    assert.equal(api.getMode(), "real");
  }
  assert.equal(api.events.length, 0);
  for (const potencia of [NaN, Infinity, -Infinity]) assert.ok(validateTelemetry({ ...reading, potencia }).length);
});

test("zero e limites inclusivos são números válidos", async t => {
  const api = await start(t);
  for (const body of [
    { tensao: 0, corrente: 0, potencia: 0, temperatura: -50 },
    { tensao: 1500, corrente: 100, potencia: 150000, temperatura: 150 },
  ]) assert.equal((await api.post("/api/dados", body, { "x-api-key": deviceKey })).status, 200);
});

test("JSON malformado, tipo inadequado, infinito JSON e corpo grande são rejeitados com JSON seguro", async t => {
  const api = await start(t);
  const cases = [
    { body: "{", type: "application/json", status: 400 },
    { body: JSON.stringify(reading), type: "text/plain", status: 415 },
    { body: '{"tensao":40,"corrente":5,"potencia":1e999,"temperatura":35}', type: "application/json", status: 400 },
    { body: JSON.stringify({ ...reading, extra: "x".repeat(9000) }), type: "application/json", status: 413 },
  ];
  for (const item of cases) {
    const r = await api.request("/api/dados", { method: "POST", body: item.body, headers: { "Content-Type": item.type, "x-api-key": deviceKey } });
    assert.equal(r.status, item.status);
    assert.equal(typeof r.body.erro, "string");
    assert.equal(r.body.stack, undefined);
  }
  assert.equal(api.getMode(), "real");
  assert.equal(api.events.length, 0);
});

test("rotas de simulação e credenciais de administração ou dispositivo ficam isoladas", async t => {
  const api = await start(t);
  await api.post("/api/dados", reading, { "x-api-key": deviceKey });
  const before = (await api.request("/api/dados")).body;
  for (const path of ["/api/simular", "/api/modo-simulado", "/api/encerrar-simulacao"]) {
    for (const headers of [{}, { "x-admin-key": adminKey }, { "x-api-key": deviceKey }]) {
      assert.equal((await api.post(path, { cenario: "falha_painel" }, headers)).status, 401);
    }
  }
  assert.equal(api.getMode(), "real");
  assert.deepEqual((await api.request("/api/dados")).body, before);
  assert.equal(api.events.length, 1);
  const draft = { description: "Manutenção de teste", performedAt: "2026-12-05" };
  assert.equal((await api.post("/api/manutencoes", draft, { "x-admin-key": simulationPassword })).status, 401);
  assert.equal((await api.post("/api/dados", reading, { "x-api-key": simulationPassword })).status, 401);
  assert.equal((await api.post("/api/manutencoes", draft, { "x-admin-key": adminKey })).status, 201);
});

test("senha de simulação preserva cenários existentes e pode voltar ao modo simulado", async t => {
  const api = await start(t);
  const headers = simulationHeaders;
  for (const cenario of ["nublado", "ceu_limpo", "falha_painel", "reset"]) {
    assert.equal((await api.post("/api/simular", { cenario, hora: "12:00" }, headers)).status, 200);
  }
  const simulated = (await api.request("/api/dados")).body;
  assert.equal(simulated.origem, "simulated");
  assert.deepEqual(simulated.paineis, []); // Medição agregada não inventa painéis individuais.
  await api.post("/api/dados", reading, { "x-api-key": deviceKey });
  assert.equal((await api.request("/api/modo-simulado", { method: "POST", headers })).status, 200);
  assert.equal(api.getMode(), "simulado");
});

test("cinco tentativas incorretas bloqueiam as três rotas e a janela expira sem afetar a administração", async t => {
  const api = await start(t);
  const now = Date.now();
  t.mock.timers.enable({ apis: ["Date"], now });
  const paths = ["/api/simular", "/api/modo-simulado", "/api/encerrar-simulacao"];
  for (let index = 0; index < 5; index++) {
    const incorrect = index === 0 ? adminKey : "fixture wrong phrase";
    const result = await api.post(paths[index % paths.length], { cenario: "nublado" }, {
      "x-simulation-password": incorrect,
      "x-forwarded-for": `192.0.2.${index + 1}`,
      Origin: "http://localhost:5500",
    });
    assert.equal(result.status, index === 4 ? 429 : 401);
    assert.ok(!JSON.stringify(result.body).includes(incorrect));
    if (index === 4) {
      assert.equal(result.headers.get("retry-after"), "300");
      assert.match(result.headers.get("access-control-expose-headers"), /retry-after/i);
    }
  }
  t.mock.timers.setTime(now + 240000);
  const blocked = await api.post("/api/modo-simulado", undefined, simulationHeaders);
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get("retry-after"), "60");
  assert.equal(api.getMode(), "real");
  assert.equal(api.events.length, 0);
  const result = await api.post("/api/manutencoes", { description: "Inspeção", performedAt: "2026-12-05" },
    { "x-admin-key": adminKey });
  assert.equal(result.status, 201);
  t.mock.timers.setTime(now + 300000);
  assert.equal((await api.post("/api/modo-simulado", undefined, simulationHeaders)).status, 200);
  assert.equal(api.getMode(), "simulado");
});

test("sem senha configurada a simulação fica indisponível mas a leitura permanece ativa", async t => {
  const api = await start(t, {}, { ...environment, SIMULATION_PASSWORD: "" });
  assert.equal((await api.post("/api/modo-simulado", undefined, { "x-admin-key": adminKey })).status, 503);
  assert.equal((await api.request("/api/dados")).status, 200);
  assert.equal(api.events.length, 0);
});

test("cenário desconhecido ou malformado não altera estado", async t => {
  const api = await start(t);
  const before = (await api.request("/api/dados")).body;
  for (const body of [{}, { cenario: "desconhecido" }, { cenario: "reset", extra: 1 }, []]) {
    assert.equal((await api.post("/api/simular", body, simulationHeaders)).status, 400);
  }
  assert.deepEqual((await api.request("/api/dados")).body, before);
  assert.equal(api.events.length, 0);
});

test("reset da simulação é independente da disponibilidade meteorológica", async t => {
  const api = await start(t, { async getWeather() { throw Object.assign(new Error("segredo upstream"), { statusCode: 502 }); } });
  await api.post("/api/simular", { cenario: "falha_painel", hora: "12:00" }, simulationHeaders);
  const response = await api.post("/api/simular", { cenario: "reset" }, simulationHeaders);
  assert.equal(response.status, 200);
  assert.equal((await api.request("/api/dados")).body.simulacao.cenario, "reset");
  assert.equal(api.calls.length, 0);
});

test("buscas de cidades concorrentes preservam todo o estado e não publicam eventos", async t => {
  const api = await start(t);
  const before = (await api.request("/api/dados")).body;
  const results = await Promise.all([api.request("/api/buscar-cidade/Niteroi"), api.request("/api/buscar-cidade/Petropolis")]);
  assert.equal(results[0].body.clima.cidade, "Niteroi, RJ");
  assert.equal(results[1].body.clima.cidade, "Petropolis, RJ");
  assert.ok(results.every(r => r.status === 200 && Array.isArray(r.body.previsao)));
  assert.deepEqual((await api.request("/api/dados")).body, before);
  assert.deepEqual(api.events, []);
  assert.equal(api.getMode(), "real");
});

test("seleção de cidade preserva coordenadas sem refazer geocoding", async t => {
  const api = await start(t);
  const result = await api.request("/api/buscar-cidade/Santa%20Maria%2C%20RS?lat=-29.68&lon=-53.8");
  assert.equal(result.status, 200);
  assert.equal(result.body.lat, -29.68);
  assert.equal(result.body.lon, -53.8);
  assert.equal(result.body.clima.cidade, "Santa Maria, RS");
  assert.equal(api.calls.filter(([type]) => type === "find").length, 0);
});

test("nomes e coordenadas inválidos são rejeitados antes de chamar fornecedor", async t => {
  const api = await start(t);
  for (const path of ["a", "x".repeat(121), "%3Cscript%3E", "Rio?lat=1", "Rio?lat=91&lon=0", "Rio?lat=0&lon=181",
    "Rio?lat=NaN&lon=0", "Rio?lat=0&lat=1&lon=0", "Rio?lat=&lon=0", "Rio?extra=1"]) {
    assert.equal((await api.request(`/api/buscar-cidade/${path}`)).status, 400, path);
  }
  assert.equal(api.calls.length, 0);
});

test("falhas de geocoding preservam status seguro e não expõem mensagem externa", async t => {
  for (const statusCode of [404, 502, 504, 500]) {
    const api = await start(t, { async findCity() { throw Object.assign(new Error("dados internos privados"), { statusCode }); } });
    const r = await api.request("/api/buscar-cidade/Rio");
    assert.equal(r.status, statusCode);
    assert.ok(!JSON.stringify(r.body).includes("privados"));
  }
});

test("origens autorizadas funcionam e origens externas são barradas no HTTP e Socket.IO", async t => {
  const api = await start(t);
  const allowed = { Origin: "http://localhost:5500" };
  const denied = { Origin: "https://nao-autorizado.example" };
  const response = await api.request("/api/dados", { headers: allowed });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), allowed.Origin);
  assert.equal(response.headers.get("x-powered-by"), null);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal((await api.request("/api/dados", { headers: denied })).status, 403);
  assert.equal((await api.request("/socket.io/?EIO=4&transport=polling", { headers: denied })).status, 403);
  assert.equal((await api.request("/socket.io/?EIO=4&transport=polling", { headers: allowed })).status, 200);
  const preflight = await api.request("/api/simular", { method: "OPTIONS", headers: {
    ...allowed, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type,x-simulation-password",
  } });
  assert.equal(preflight.status, 204);
  assert.match(preflight.headers.get("access-control-allow-headers"), /x-simulation-password/i);
});

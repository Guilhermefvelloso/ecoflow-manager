const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash, randomUUID } = require("node:crypto");
const { createEcoflowServer } = require("../server");
const { readConfig } = require("../config");
const { createMemoryRepository } = require("../src/repositories/memory-repository");
const { DEFAULT_DEMO_DEVICE_ID } = require("../src/repositories/shared");

// Chaves sintéticas limitadas a estes testes; nenhum serviço externo é consultado.
const deviceKey = "api-tests-device-".padEnd(64, "d");
const adminKey = "api-tests-admin-".padEnd(64, "a");
const simulationPassword = "fixture lake blue orchard";
const simulationHeaders = { "x-simulation-password": simulationPassword };
const environment = { DEVICE_API_KEY: deviceKey, ADMIN_API_KEY: adminKey, SIMULATION_PASSWORD: simulationPassword };
const reading = { tensao: 40, corrente: 5, potencia: 200, temperatura: 35 };
const deviceHeaders = { "x-api-key": deviceKey };
const adminHeaders = { "x-admin-key": adminKey };
const stableReading = () => ({ ...reading, medido_em: new Date(Date.now() - 30000).toISOString(), sequencia: 1 });

async function start(t, { repository = createMemoryRepository(), env = {} } = {}) {
  const config = readConfig({ ...environment, ...env });
  const runtime = createEcoflowServer({ config, repository, logger: { log() {}, error() {} }, weatherClient: {
    async getWeather(local) {
      return { clima: { cidade: local.cidade, temperatura: 25, nebulosidade: 10, fator_geracao: 1,
        descricao: "Céu limpo", icone: "01d" }, previsao: [] };
    },
    async findCity(nome) { return { cidade: nome, lat: -22, lon: -43 }; },
  } });
  const events = [];
  const broadcast = runtime.io.to.bind(runtime.io);
  t.mock.method(runtime.io, "to", room => ({ emit(name, data) {
    events.push({ room, name, data: structuredClone(data) });
    broadcast(room).emit(name, data);
  } }));
  t.after(async () => { await runtime.close(); });
  await runtime.initialize();
  await new Promise((resolve, reject) => {
    runtime.server.once("error", reject);
    runtime.server.listen(0, "127.0.0.1", resolve);
  });
  const base = `http://127.0.0.1:${runtime.server.address().port}`;
  async function request(path, options = {}) {
    const response = await fetch(base + path, options);
    return { status: response.status, body: await response.json() };
  }
  const post = (path, body, headers = {}) => request(path, { method: "POST",
    headers: { "Content-Type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { ...runtime, config, repository, events, request, post, base };
}

async function seedSimulation(api, powerW = 50) {
  return api.repository.insertMeasurement({ installationId: api.config.installationId,
    deviceId: DEFAULT_DEMO_DEVICE_ID, source: "simulated", measuredAt: new Date(Date.now() - 60000).toISOString(),
    voltageV: 40, currentA: 1.25, powerW, temperatureC: 30, timeBasis: "server" });
}

test("API inicial não inventa leituras, históricos ou energia acumulada", async t => {
  const api = await start(t);
  const response = await api.request("/api/dados");
  assert.equal(response.status, 200);
  assert.equal(response.body.origem, "real");
  for (const field of ["tensao", "corrente", "potencia", "temperatura_painel", "energia_hoje", "energia_mes"]) {
    assert.equal(response.body[field], null, field);
  }
  for (const path of ["/api/historico", "/api/heatmap", "/api/historico-alertas", "/api/alertas"]) {
    assert.deepEqual((await api.request(path)).body, [], path);
  }
  const measurements = await api.request("/api/medicoes");
  assert.equal(measurements.status, 200);
  assert.deepEqual(measurements.body.data, []);
  assert.equal(measurements.body.installationId, api.config.installationId);
  assert.equal(measurements.body.source, "real");
  assert.equal(measurements.body.limit, 100);
  assert.equal(measurements.body.offset, 0);
});

test("telemetria persistida aparece no snapshot e histórico com identidade e base temporal", async t => {
  const api = await start(t);
  const payload = stableReading();
  const result = await api.post("/api/dados", payload, deviceHeaders);
  assert.equal(result.status, 200);
  assert.equal(result.body.status, "ok");
  assert.equal(result.body.modo, "real");
  assert.equal(result.body.created, true);
  assert.equal(typeof result.body.measurementId, "string");
  const snapshot = (await api.request("/api/dados")).body;
  assert.equal(snapshot.potencia, reading.potencia);
  assert.equal(snapshot.temperatura_painel, reading.temperatura);
  assert.equal(snapshot.origem, "real");
  assert.equal(snapshot.energia_hoje, null);
  const history = (await api.request("/api/medicoes?source=real&limit=10&offset=0")).body;
  assert.equal(history.limit, 10);
  assert.equal(history.data.length, 1);
  assert.equal(history.data[0].id, result.body.measurementId);
  assert.equal(history.data[0].deviceId, api.config.deviceId);
  assert.equal(history.data[0].installationId, api.config.installationId);
  assert.equal(history.data[0].source, "real");
  assert.equal(history.data[0].powerW, 200);
  assert.equal(history.data[0].measuredAt, payload.medido_em);
  assert.equal(history.data[0].timeBasis, "device");
  assert.equal(history.data[0].sequence, 1);
});

test("reenvio estável é idempotente e payload conflitante não sobrescreve nem emite", async t => {
  const api = await start(t);
  const payload = stableReading();
  const first = await api.post("/api/dados", payload, deviceHeaders);
  assert.equal(first.status, 200);
  const eventsAfterInsert = api.events.length;
  assert.ok(eventsAfterInsert > 0);
  const retry = await api.post("/api/dados", payload, deviceHeaders);
  assert.equal(retry.status, 200);
  assert.equal(retry.body.created, false);
  assert.equal(retry.body.measurementId, first.body.measurementId);
  assert.equal(api.events.length, eventsAfterInsert);
  const conflict = await api.post("/api/dados", { ...payload, potencia: 201 }, deviceHeaders);
  assert.equal(conflict.status, 409);
  assert.equal(api.events.length, eventsAfterInsert);
  assert.equal((await api.request("/api/dados")).body.potencia, 200);
  assert.equal((await api.request("/api/medicoes")).body.data.length, 1);
});

test("credencial determina o dispositivo e dispositivos inativos não podem enviar", async t => {
  const api = await start(t);
  const mismatch = await api.post("/api/dados", { ...reading, device_id: DEFAULT_DEMO_DEVICE_ID }, deviceHeaders);
  assert.equal(mismatch.status, 403);
  const inactiveKey = "inactive-api-device-".padEnd(64, "i");
  const inactive = await api.repository.createDevice({ installationId: api.config.installationId,
    name: "Sensor desativado", kind: "sensor", source: "real", active: false,
    credentialHash: createHash("sha256").update(inactiveKey).digest("hex") });
  const result = await api.post("/api/dados", { ...reading, device_id: inactive.id }, { "x-api-key": inactiveKey });
  assert.equal(result.status, 401);
  assert.equal((await api.request("/api/medicoes")).body.data.length, 0);
  assert.equal(api.events.length, 0);
  assert.equal((await api.post("/api/dados", { ...reading, device_id: api.config.deviceId }, deviceHeaders)).status, 200);
});

test("respostas e eventos nunca expõem chaves nem hash de credencial", async t => {
  const api = await start(t);
  const write = await api.post("/api/dados", reading, deviceHeaders);
  assert.equal(write.status, 200);
  const publicBodies = [write.body];
  for (const path of ["/api/dados", "/api/dispositivos", "/api/medicoes", "/api/instalacoes"]) {
    const response = await api.request(path);
    assert.equal(response.status, 200, path);
    publicBodies.push(response.body);
  }
  publicBodies.push(api.events);
  const serialized = JSON.stringify(publicBodies);
  for (const sensitive of [deviceKey, adminKey, createHash("sha256").update(deviceKey).digest("hex"), "credentialHash", "credential_hash"]) {
    assert.ok(!serialized.includes(sensitive), "Campo sensível encontrado na saída pública.");
  }
});

test("falha de gravação retorna 503 sem publicação, troca de origem ou fallback", async t => {
  const api = await start(t, { env: { DEFAULT_SOURCE: "simulated" } });
  await seedSimulation(api);
  const before = (await api.request("/api/dados")).body;
  const count = api.events.length;
  t.mock.method(api.repository, "saveTelemetry", async () => {
    throw Object.assign(new Error("detalhe interno de conexão"), { code: "ECONNREFUSED" });
  });
  const response = await api.post("/api/dados", stableReading(), deviceHeaders);
  assert.equal(response.status, 503);
  assert.ok(!JSON.stringify(response.body).includes("interno"));
  assert.equal(api.events.length, count);
  const after = (await api.request("/api/dados")).body;
  assert.equal(after.origem, before.origem);
  assert.equal(after.potencia, before.potencia);
  assert.equal((await api.request("/api/medicoes?source=real")).body.data.length, 0);
});

test("manutenção exige admin e reaparece ao reabrir API com o mesmo repositório", async t => {
  const repository = createMemoryRepository();
  const api = await start(t, { repository });
  const body = { description: "Limpeza dos módulos", performedAt: "2026-11-22", deviceId: api.config.deviceId };
  for (const headers of [{}, deviceHeaders, { "x-admin-key": deviceKey }]) {
    assert.equal((await api.post("/api/manutencoes", body, headers)).status, 401);
  }
  const result = await api.post("/api/manutencoes", body, adminHeaders);
  assert.equal(result.status, 201);
  const saved = (await api.request("/api/manutencoes")).body;
  assert.equal(saved.data.length, 1);
  assert.equal(saved.data[0].description, body.description);
  assert.equal(saved.data[0].performedAt, body.performedAt);
  assert.equal(saved.data[0].deviceId, body.deviceId);
  await api.close();
  const reopened = await start(t, { repository });
  assert.deepEqual((await reopened.request("/api/manutencoes")).body.data, saved.data);
});

test("histórico valida parâmetros desconhecidos, paginação, origem, dispositivo e intervalo", async t => {
  const api = await start(t);
  for (const query of [
    "unknown=1", "limit=0", "limit=1001", "limit=1.5", "limit=2&limit=3", "offset=-1", "offset=1000001",
    "source=invalid", "source=real&source=simulated", "device_id=invalid", "from=2026-02-30T12:00:00Z",
    "from=2026-11-22T00:00:00Z&to=2026-11-21T00:00:00Z", "from=2026-11-22", "installation_id=invalid",
  ]) {
    assert.equal((await api.request(`/api/medicoes?${query}`)).status, 400, query);
  }
  assert.equal((await api.request("/api/dados?unknown=1")).status, 400);
});

test("origens real e simulada permanecem separadas inclusive após nova ingestão", async t => {
  const api = await start(t);
  await seedSimulation(api);
  assert.equal((await api.request("/api/dados?source=simulated")).body.potencia, 50);
  assert.equal((await api.request("/api/dados?source=real")).body.potencia, null);
  assert.equal((await api.post("/api/dados", stableReading(), deviceHeaders)).status, 200);
  const real = (await api.request("/api/medicoes?source=real")).body;
  const simulated = (await api.request("/api/medicoes?source=simulated")).body;
  assert.equal(real.source, "real");
  assert.equal(simulated.source, "simulated");
  assert.equal(real.data.length, 1);
  assert.equal(simulated.data.length, 1);
  assert.equal(real.data[0].powerW, 200);
  assert.equal(simulated.data[0].powerW, 50);
  assert.equal((await api.request("/api/dados?source=simulated")).body.potencia, 50);
});

test("API pública não permite consultar outra instalação sem modelo de contas", async t => {
  const api = await start(t);
  const foreign = await api.repository.createInstallation({ id: randomUUID(), name: "Instalação isolada",
    latitude: -20, longitude: -42, installedPowerW: 1000 });
  for (const path of ["/api/dados", "/api/medicoes", "/api/dispositivos", "/api/manutencoes"]) {
    assert.equal((await api.request(`${path}?installation_id=${foreign.id}`)).status, 403, path);
  }
  const installations = JSON.stringify((await api.request("/api/instalacoes")).body);
  assert.ok(!installations.includes(foreign.id));
});

test("snapshot estimado preserva origem e zero sem atribuir medição agregada a painéis", async t => {
  const api = await start(t);
  const forecast = await api.repository.createDevice({ installationId: api.config.installationId,
    name: "Modelo de teste", kind: "forecast", source: "estimated" });
  await api.repository.createDevice({ installationId: api.config.installationId,
    name: "Painel sem sensor", kind: "panel", source: "real" });
  await api.repository.insertMeasurement({ installationId: api.config.installationId, deviceId: forecast.id,
    source: "estimated", measuredAt: new Date().toISOString(), voltageV: 0, currentA: 0,
    powerW: 0, temperatureC: 0, timeBasis: "server" });
  const estimated = (await api.request("/api/dados?source=estimated")).body;
  assert.equal(estimated.origem, "estimated");
  assert.equal(estimated.potencia, 0);
  assert.equal(estimated.historico_hoje[0].origem, "estimated");
  assert.equal(estimated.historico_hoje[0].real, 0); // Campo legado, identificado pela origem.
  assert.equal((await api.request("/api/medicoes?source=real")).body.data.length, 0);
  await api.post("/api/dados", reading, deviceHeaders);
  const real = (await api.request("/api/dados")).body;
  assert.equal(real.potencia, 200);
  assert.equal(real.paineis[0].potencia, null);
  assert.equal(real.paineis[0].status, "sem_dados");
});

test("Socket.IO entrega snapshot inicial e eventos persistidos sem instalação estrangeira", { timeout: 10000 }, async t => {
  const api = await start(t);
  const socket = new WebSocket(api.base.replace("http:", "ws:") + "/socket.io/?EIO=4&transport=websocket");
  t.after(() => socket.close());
  const snapshots = [];
  socket.addEventListener("message", event => {
    const packet = String(event.data);
    if (packet.startsWith("0")) socket.send('40{"installation_id":"foreign"}');
    if (packet === "2") socket.send("3");
    if (packet.startsWith("42")) {
      const [name, data] = JSON.parse(packet.slice(2));
      if (name === "atualizacao") snapshots.push(data);
    }
  });
  async function nextSnapshot(count) {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { clearInterval(poll); reject(new Error("Evento Socket.IO ausente")); }, 2000);
      const poll = setInterval(() => {
        if (snapshots.length >= count) { clearTimeout(timeout); clearInterval(poll); resolve(); }
      }, 10);
    });
    return snapshots[count - 1];
  }
  const initial = await nextSnapshot(1);
  assert.equal(initial.installation_id, api.config.installationId);
  assert.equal(initial.origem, "real");
  assert.equal(initial.potencia, null);
  await api.post("/api/dados", stableReading(), deviceHeaders);
  const measured = await nextSnapshot(2);
  assert.equal(measured.potencia, 200);
  assert.equal(measured.origem, "real");
  assert.equal((await api.request("/api/medicoes")).body.data[0].measuredAt, measured.timestamp);
  await api.post("/api/simular", { cenario: "nublado", hora: "12:00" }, simulationHeaders);
  assert.equal((await nextSnapshot(3)).origem, "simulated");
  assert.equal((await api.request("/api/medicoes?source=real")).body.data.length, 1);
  assert.ok(api.events.every(event => event.room === `installation:${api.config.installationId}`));
});

test("horário e falha pertencem ao gerador simulado; encerrar preserva histórico e libera o modo real", async t => {
  const api = await start(t);
  const simulate = (cenario, hora) => api.post("/api/simular", { cenario, hora }, simulationHeaders);
  assert.equal((await simulate("falha_painel", "24:01")).status, 400);
  await simulate("ceu_limpo", "12:00");
  const noon = (await api.request("/api/dados")).body;
  assert.ok(noon.potencia > 0);
  await simulate("falha_painel", "12:00");
  const fault = (await api.request("/api/dados")).body;
  assert.equal(fault.potencia, noon.potencia * 0.1);
  assert.equal(fault.alertas[0].origem, "simulated");
  assert.deepEqual(fault.paineis, []);
  await simulate("reset", "19:00");
  const night = (await api.request("/api/dados")).body;
  assert.equal(night.origem, "simulated");
  assert.equal(night.potencia, 0);
  assert.equal(night.alertas.length, 0);
  assert.equal((await api.post("/api/encerrar-simulacao")).status, 401);
  await simulate("falha_painel", "10:30");
  assert.equal((await api.post("/api/encerrar-simulacao", {}, simulationHeaders)).status, 200);
  const real = (await api.request("/api/dados")).body;
  assert.equal(real.origem, "real");
  assert.equal(real.potencia, null);
  assert.deepEqual(real.alertas, []);
  assert.ok((await api.request("/api/medicoes?source=simulated")).body.data.length >= 4);
  const history = (await api.request("/api/historico-alertas?source=simulated")).body;
  assert.ok(history.length > 0 && history.every(a => a.status === "resolved"));
});

test("editar e excluir manutenção exigem credencial administrativa e escopo válido", async t => {
  const api = await start(t);
  const draft = { description: "Inspeção inicial", performedAt: "2026-11-18" };
  const record = (await api.post("/api/manutencoes", draft, adminHeaders)).body;
  const path = "/api/manutencoes/" + record.id;
  const edit = (fields, headers) => api.request(path, { method: "PUT", body: JSON.stringify(fields), headers: { "Content-Type": "application/json", ...headers } });
  assert.equal((await edit(draft, deviceHeaders)).status, 401);
  assert.equal((await edit({ ...draft, performedAt: "2026-02-30" }, adminHeaders)).status, 400);
  const updated = await edit({ ...draft, description: "Inspeção concluída" }, adminHeaders);
  assert.equal(updated.body.id, record.id);
  assert.equal(updated.body.description, "Inspeção concluída");
  assert.equal((await api.request(path, { method: "DELETE" })).status, 401);
  assert.equal((await api.request(path + "?installation_id=" + randomUUID(), { method: "DELETE", headers: adminHeaders })).status, 403);
  assert.equal((await api.request(path, { method: "DELETE", headers: adminHeaders })).status, 200);
  assert.equal((await api.request(path, { method: "DELETE", headers: adminHeaders })).status, 404);
  assert.equal((await api.request("/api/manutencoes")).body.data.length, 0);
});

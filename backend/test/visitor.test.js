const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { EventEmitter } = require("node:events");
const https = require("node:https");
const { Pool } = require("pg");
const { createEcoflowServer } = require("../server");
const { readConfig } = require("../config");
const { migrate, assertLocalDatabase } = require("../src/database/migrate");
const { createPostgresRepository } = require("../src/repositories/postgres-repository");
const { createMemoryRepository } = require("../src/repositories/memory-repository");
const { createWeatherClient } = require("../src/services/weather-client");
const { HOUR, model, bounds } = require("../src/services/solar");
const { visitorWeatherPayload } = require("./fixtures/visitor-weather");

const admin = "fixture-administrator".padEnd(64, "a"), device = "fixture-device".padEnd(64, "b");
const simulation = "visitor simulation fixture";
const config = readConfig({ ADMIN_API_KEY: admin, DEVICE_API_KEY: device, SIMULATION_PASSWORD: simulation });
const fields = ["name", "timezone", "latitude", "longitude", "panelCount", "panelPowerWp", "tiltDeg", "azimuthDeg",
  "performanceRatio", "tariffPerKwh", "investment"];
const settings = site => Object.fromEntries(fields.map(key => [key, site[key]]));
const iso = time => new Date(time).toISOString();
const local = latitude => ({ lat: latitude, lon: -43, cidade: "Fixture", timezone: "America/Sao_Paulo" });

async function server(t, repository, weatherClient) {
  const runtime = createEcoflowServer({config, repository, weatherClient, logger: {error() {}}});
  t.after(() => runtime.close());
  await runtime.initialize();
  await new Promise(resolve => runtime.server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + runtime.server.address().port;
  const request = (path, {method, body, headers} = {}) => fetch(base + path, {method,
    headers: {...headers, ...(body ? {"Content-Type":"application/json"} : {})}, body: body && JSON.stringify(body)});
  const read = async path => { const result = await request(path); assert.equal(result.status, 200); return result.json(); };
  return {runtime, request, read};
}

test("PostgreSQL isola visitantes e mantém configuração, slots, telemetria e histórico oficiais", {
  skip: !process.env.TEST_DATABASE_URL,
}, async t => {
  const connectionString = process.env.TEST_DATABASE_URL;
  assertLocalDatabase(connectionString, {testOnly:true});
  const schema = "visitor_" + randomUUID().replaceAll("-", "");
  const control = new Pool({connectionString});
  await control.query("CREATE SCHEMA " + schema);
  const pool = new Pool({connectionString, options:"-c search_path=" + schema});
  t.after(async () => { await control.query("DROP SCHEMA " + schema + " CASCADE"); await control.end(); });
  await migrate(pool);
  const repository = createPostgresRepository(pool);
  const calls = [];
  const client = createWeatherClient({repository, requestJson:async url => { calls.push(new URL(url)); return visitorWeatherPayload(url); }});
  const {runtime, read, request} = await server(t, repository, {...client, getSolarHistory: undefined});
  await runtime.refreshMeteorology();
  const official = (await read("/api/instalacoes")).data[0];
  const at = bounds(official.timezone).first(bounds(official.timezone).month) - HOUR;
  await repository.saveSolar(official.id, [{ endAt:iso(at), kind:"historical", generatedAt:iso(Date.now()),
    powerW:1190, irradiance:500, assumptions:model(official) }]);
  assert.equal((await request("/api/dados", {method:"POST", headers:{"X-API-Key":device},
    body:{tensao:26,corrente:8,potencia:208,temperatura:40}})).status, 200);
  const history = await repository.solarHistory(official.id);
  const measured = await read("/api/medicoes?source=real");
  assert.equal(measured.data.length,1);
  const getSlots = async () => (await pool.query("SELECT job, location_key, completed_slot FROM weather_regions ORDER BY job, location_key")).rows
    .filter(row => row.location_key[0] !== "visitor");
  const slots = await getSlots();
  const project = async data => {
    const result = await request("/api/estimativas/personalizadas", {method:"POST",body:data});
    assert.equal(result.status,200);
    return result.json();
  };
  const size = calls.length;
  const preview = async (cenario, hora, installedPowerW) => {
    const result = await request("/api/simulacao/previa", {method:"POST", body:{cenario, hora, installedPowerW}});
    assert.equal(result.status, 200);
    return result.json();
  };
  const snapshots = async () => Promise.all(["measurements", "alerts", "maintenances", "weather_request_counts"]
    .map(async table => (await pool.query("SELECT * FROM " + table + " ORDER BY 1")).rows));
  const beforeDemo = await snapshots();
  const readings = await Promise.all([preview("ceu_limpo","12:00",5600), preview("nublado","15:00",2800),
    preview("falha_painel","12:00",5600)]);
  assert.deepEqual(readings.map(row => row.powerW), [5600,495,560]);
  assert.ok(readings.every(row => row.source === "simulated" && row.temporary === true));
  assert.equal(runtime.getMode(), "real");
  assert.deepEqual(await snapshots(), beforeDemo);
  assert.deepEqual(await repository.solarHistory(official.id),history);
  assert.equal(calls.length, size);
  const localProjection = await project({...settings(official),panelCount:10,panelPowerWp:500,performanceRatio:.8,tariffPerKwh:1.2});
  assert.equal(localProjection.installation.installedPowerW,5000);
  assert.equal(localProjection.solar.monthlyKWh,null);
  assert.ok(localProjection.solar.days.every(day => day.savings === day.energyKWh * 1.2));
  assert.equal(calls.length,size);
  const canoas = {...settings(official), name:"Canoas", latitude:-29.91, longitude:-51.18, panelCount:8, panelPowerWp:550};
  const recife = {...settings(official), name:"Recife", latitude:-8.05, longitude:-34.88, panelCount:6,panelPowerWp:650};
  const [one,two,shared] = await Promise.all([project(canoas),project(recife),project({...canoas,name:"Outro visitante",panelCount:16})]);
  assert.deepEqual([one.clima.cidade,one.clima.temperatura,one.installation.installedPowerW],["Canoas",18,4400]);
  assert.deepEqual([two.clima.cidade,two.clima.temperatura,two.installation.installedPowerW],["Recife",31,3900]);
  assert.equal(shared.clima.cidade,"Outro visitante");
  assert.equal(shared.solar.days[1].energyKWh,2*one.solar.days[1].energyKWh);
  assert.equal(one.previsao.length,7);
  assert.equal(two.solar.projectionBasisDays,7);
  assert.equal(calls.length,size+6);
  await project({...canoas, investment:12000, tariffPerKwh:0.4});
  assert.equal(calls.length,size+6);
  const tilted = await project({...canoas, tiltDeg:12, azimuthDeg:20});
  assert.equal(tilted.solar.assumptions.tilt,12);
  assert.equal(calls.at(-1).searchParams.get("hourly"),"global_tilted_irradiance");
  assert.equal(calls.length,size+7);
  await repository.saveWeatherBackoff("api.open-meteo.com", iso(Date.now()+120000));
  const denied = await project({...recife,name:"Terceira região",latitude:-15});
  assert.equal(denied.meteorologia.status,"rate_limited");
  assert.equal(denied.clima,null);
  assert.ok(Date.parse(denied.meteorologia.retryAt)>Date.now());
  assert.equal(calls.length,size+7);
  assert.deepEqual(await getSlots(), slots);
  assert.deepEqual((await read("/api/instalacoes")).data[0],official);
  assert.deepEqual(await read("/api/medicoes?source=real"),measured);
  assert.deepEqual(await repository.solarHistory(official.id),history);
  assert.equal(runtime.getMode(),"real");
  const visitors = (await pool.query("SELECT payload FROM weather_regions WHERE location_key ->> 0 = 'visitor'")).rows;
  assert.equal(visitors.length,7);
  assert.doesNotMatch(JSON.stringify(visitors), /Outro visitante|investment|panelPowerWp/);
  const budget = await Promise.all(Array.from({length:12}, () => repository.reservePublicWeatherRequest(iso(0),5)));
  assert.equal(budget.filter(Boolean).length,5);
});

test("projeção pública rejeita campos e valores indevidos e limita solicitações por origem do socket", async t => {
  const repository = createMemoryRepository();
  const {read, request} = await server(t, repository, {});
  const official = (await read("/api/instalacoes")).data[0];
  const path = "/api/estimativas/personalizadas";
  for (const input of [{id:official.id},{settingsRevision:0},{installedPowerW:10000},{latitude:91},{tiltDeg:40}]) {
    assert.equal((await request(path,{method:"POST",body:{...settings(official),...input}})).status,400);
  }
  let response;
  for (let attempt=0;attempt<41;attempt++) response=await request(path,{method:"POST",body:{},headers:{"X-Forwarded-For":`192.0.2.${attempt+1}`}});
  assert.equal(response.status,429);
  assert.ok(Number(response.headers.get("Retry-After"))>0);
  assert.deepEqual((await read("/api/instalacoes")).data[0],official);
});

test("sessão administrativa expira, encerra e autoriza apenas a gravação oficial da instalação", async t => {
  t.mock.timers.enable({apis:["Date"],now:new Date()});
  const {read, request} = await server(t, createMemoryRepository(), {});
  const official = (await read("/api/instalacoes")).data[0];
  const authPath = "/api/admin/instalacao/sessao";
  const open = headers => request(authPath,{method:"POST",headers});
  assert.equal((await open({"X-Admin-Key":"incorrect fixture"})).status,401);
  assert.equal((await open({"X-Admin-Key":simulation})).status,401);
  assert.equal((await open({"X-Simulation-Password":simulation})).status,401);
  const response = await open({"X-Admin-Key":admin});
  assert.equal(response.status,200);
  assert.equal(response.headers.get("Cache-Control"),"no-store");
  const {token, expiresInSeconds} = await response.json();
  assert.equal(expiresInSeconds,300);
  const headers = {"X-Installation-Session":token};
  assert.equal((await request("/api/admin/meteorologia",{headers})).status,401);
  assert.equal((await request("/api/simular",{method:"POST",headers})).status,401);
  const body = {...settings(official),panelCount:8,panelPowerWp:500,settingsRevision:official.settingsRevision};
  assert.equal((await request("/api/instalacoes",{method:"PUT",headers,body})).status,200);
  const saved = (await read("/api/instalacoes")).data[0];
  assert.equal(saved.installedPowerW,4000);
  assert.equal((await request(authPath,{method:"DELETE",headers})).status,204);
  assert.equal((await request("/api/instalacoes",{method:"PUT",headers,body})).status,401);
  const expiring = (await (await open({"X-Admin-Key":admin})).json()).token;
  t.mock.timers.tick(300000);
  assert.equal((await request("/api/instalacoes",{method:"PUT",headers:{"X-Installation-Session":expiring},body})).status,401);
  assert.deepEqual((await read("/api/instalacoes")).data[0],saved);
});

test("fila atende o lote oficial antes das consultas públicas pendentes e mantém orçamento após recriação do cliente", async () => {
  const repository = createMemoryRepository(), calls = [];
  let allowFirst, started;
  const first = new Promise(resolve => { started = resolve; });
  const held = new Promise(resolve => { allowFirst = resolve; });
  const requestJson = async url => {
    const lat = new URL(url).searchParams.get("latitude");
    calls.push(lat);
    if (lat === "-29") { started(); await held; }
    return visitorWeatherPayload(url);
  };
  const options = {repository, requestJson, publicDailyLimit:2};
  const client = createWeatherClient(options), pub = {reason:"public_visit"};
  const active = client.getCurrent(local(-29),pub);
  await first;
  const behind = client.getCurrent(local(-28),pub);
  const official = client.withOfficialPriority(async () => {
    await client.getCurrent(local(-22),{reason:"startup"});
    await client.getCurrent(local(-23),{reason:"startup"});
  });
  allowFirst();
  await Promise.all([active,behind,official]);
  assert.deepEqual(calls,["-29","-22","-23","-28"]);
  const recreated = createWeatherClient(options);
  await assert.rejects(recreated.findCities("Recife",5,{reason:"public_search"}), {category:"public_budget"});
  await assert.rejects(recreated.getCurrent(local(-27),pub), {category:"public_budget"});
  await recreated.getCurrent(local(-24),{reason:"scheduled"});
  assert.equal(calls.at(-1),"-24");
  assert.equal(calls.length,5);
});

test("429 da previsão bloqueia só a previsão: a busca de cidades continua chamando o provedor", async t => {
  const repository = createMemoryRepository();
  const start = Date.now();
  t.mock.timers.enable({apis:["Date"],now:start});
  let sent = 0;
  t.mock.method(https,"get", (_, respond) => {
    sent++;
    const request = Object.assign(new EventEmitter(),{destroy(){}});
    queueMicrotask(() => respond(Object.assign(new EventEmitter(),{
      statusCode:429, headers:{"retry-after":"75"}, resume(){},
    })));
    return request;
  });
  const client = createWeatherClient({repository});
  const reason = {reason:"public_visit"};
  await assert.rejects(client.getCurrent(local(-29),reason), {upstreamStatus:429,retryAfter:75});
  assert.ok((await repository.loadWeatherBackoff("api.open-meteo.com")).retryAt);
  assert.equal(await repository.loadWeatherBackoff("geocoding-api.open-meteo.com"), null);
  const restarted = createWeatherClient({repository, requestJson:async url => {sent++;return visitorWeatherPayload(url);}});
  // Com a previsão em espera, a busca consulta o provedor normalmente.
  assert.equal((await restarted.findCities("Canoas",5,{reason:"public_search"})).length,1);
  assert.equal(sent,2);
  // A previsão continua respeitando a própria espera.
  await assert.rejects(restarted.getCurrent(local(-28),reason), {category:"backoff",retryAfter:75});
  assert.equal(sent,2);
  t.mock.timers.tick(75001);
  await restarted.getCurrent(local(-28),reason);
  assert.equal(sent,3);
});

test("429 da busca de cidades grava só a espera do geocoding e deixa a previsão livre", async t => {
  const repository = createMemoryRepository();
  t.mock.timers.enable({apis:["Date"],now:Date.now()});
  let sent = 0;
  t.mock.method(https,"get", (_, respond) => {
    sent++;
    const request = Object.assign(new EventEmitter(),{destroy(){}});
    queueMicrotask(() => respond(Object.assign(new EventEmitter(),{
      statusCode:429, headers:{"retry-after":"60"}, resume(){},
    })));
    return request;
  });
  const client = createWeatherClient({repository});
  await assert.rejects(client.findCities("Canoas",5,{reason:"public_search"}), {upstreamStatus:429,retryAfter:60});
  assert.ok((await repository.loadWeatherBackoff("geocoding-api.open-meteo.com")).retryAt);
  assert.equal(await repository.loadWeatherBackoff("api.open-meteo.com"), null);
  const restarted = createWeatherClient({repository, requestJson:async url => {sent++;return visitorWeatherPayload(url);}});
  await restarted.getCurrent(local(-28),{reason:"public_visit"});
  assert.equal(sent,2);
  await assert.rejects(restarted.findCities("Canoas",5,{reason:"public_search"}), {category:"backoff",retryAfter:60});
  assert.equal(sent,2);
});

test("prévia pública valida cenário, hora e potência e não autoriza comandos permanentes", async t => {
  const {read, request, runtime} = await server(t, createMemoryRepository(), {});
  const base = {cenario:"ceu_limpo", hora:"12:00", installedPowerW:2800};
  const path = "/api/simulacao/previa";
  const post = (body, suffix="") => request(path+suffix, { method:"POST", body });
  for (const invalid of [{hora:"24:00"}, {hora:null}, {hora:"08:60"}, {cenario:"reset"}, {cenario:"__proto__"},
    {installedPowerW:0}, {installedPowerW:"2800"}, {installedPowerW:1e10}, {source:"real"}, {deviceId:"xyz"}]) {
    assert.equal((await post({...base,...invalid})).status, 400);
  }
  assert.equal((await post(base,"?source=real")).status,400);
  for (const [method, route] of [["POST","simular"],["POST","modo-simulado"],["POST","encerrar-simulacao"],
    ["POST","dados"],["POST","admin/instalacao/sessao"],["PUT","instalacoes"],["POST","manutencoes"],
    ["PUT","manutencoes/"+randomUUID()],["DELETE","manutencoes/"+randomUUID()],["GET","admin/meteorologia"]]) {
    assert.equal((await request("/api/"+route,{method})).status,401,route);
  }
  assert.equal((await (await post({...base,hora:"23:59"})).json()).powerW,0);
  assert.equal((await (await post({...base,hora:"09:30"})).json()).powerW,2221);
  assert.equal((await read("/api/medicoes?source=simulated")).data.length,0);
  assert.equal(runtime.getMode(),"real");
});

test("limite das prévias é independente da cota pública meteorológica", async t => {
  const {request} = await server(t, createMemoryRepository(), {});
  const body = {cenario:"nublado", hora:"09:00", installedPowerW:2800};
  const calculate = () => request("/api/simulacao/previa", {method:"POST", body});
  for (let i=0;i<90;i++) assert.equal((await calculate()).status,200);
  const limited = await calculate();
  assert.equal(limited.status,429);
  assert.ok(Number(limited.headers.get("Retry-After"))>0);
  assert.equal((await request("/api/estimativas/personalizadas",{method:"POST",body:{}})).status,400);
});

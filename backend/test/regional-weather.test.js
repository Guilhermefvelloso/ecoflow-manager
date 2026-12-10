const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { Pool } = require("pg");
const { migrate, assertLocalDatabase } = require("../src/database/migrate");
const { createPostgresRepository } = require("../src/repositories/postgres-repository");
const { createEcoflowServer } = require("../server");
const { readConfig } = require("../config");
const { createWeatherClient } = require("../src/services/weather-client");
const { createInstallationWeather, keysFor } = require("../src/services/installation-weather");
const { bounds, HOUR, model } = require("../src/services/solar");

const iso = time => new Date(time).toISOString();
const forecastHost = "api.open-meteo.com";
const admin = "fixture-weather-admin".padEnd(64, "x");
const simulation = "fixture weather simulation";
const config = readConfig({ ADMIN_API_KEY: admin, DEVICE_API_KEY: "fixture-device".padEnd(64, "y"), SIMULATION_PASSWORD: simulation });

test("PostgreSQL preserva regiões, revisões e limites durante atualizações extraordinárias", {
  skip: !process.env.TEST_DATABASE_URL,
}, async t => {
  const url = process.env.TEST_DATABASE_URL;
  assertLocalDatabase(url, { testOnly: true });
  const schema = "weather_" + randomUUID().replaceAll("-", "");
  const control = new Pool({ connectionString: url, max: 1 });
  const newRepo = () => createPostgresRepository(new Pool({ connectionString: url, options: "-c search_path=" + schema }));
  await control.query("CREATE SCHEMA " + schema);
  const migration = new Pool({ connectionString: url, options: "-c search_path=" + schema });
  await migrate(migration);
  await migration.end();
  let repository = newRepo(), runtime;
  t.after(async () => {
    if (runtime) await runtime.close();
    else await repository.close();
    await control.query("DROP SCHEMA " + schema + " CASCADE");
    await control.end();
  });

  const realTime = Date.now();
  const calendar = bounds("America/Sao_Paulo", realTime + 24 * HOUR);
  const start = calendar.first(calendar.today) + 13 * HOUR + 60000;
  t.mock.timers.enable({ apis: ["Date"], now: start });
  const go = minutes => t.mock.timers.setTime(start + minutes * 60000);
  const calls = [];
  let delayed, onDelay, failing = false;
  const logger = { info() {}, error() {} };
  const requestJson = async raw => {
    const params = new URL(raw).searchParams;
    const kind = params.has("current") ? "climate" : params.has("daily") ? "forecast" : "solar";
    const lat = Number(params.get("latitude"));
    calls.push({ kind, lat });
    if (delayed && lat === -27 && kind === "climate") {
      onDelay();
      await delayed;
    }
    if (failing && kind === "solar") throw new Error("fixture offline");
    const { today, first } = bounds("America/Sao_Paulo");
    const day = first(today);
    if (kind === "climate") return {
      current: { temperature_2m: lat < -28 ? 18 : 25, relative_humidity_2m: 65, wind_speed_10m: 8,
        cloud_cover: 0, weather_code: 0, time: new Date(Date.now() - 3 * HOUR).toISOString().slice(0, 16) },
      utc_offset_seconds: -10800,
    };
    if (kind === "forecast") return { daily: {
      time: Array.from({ length: 8 }, (_, i) => iso(day + (i + 1) * 24 * HOUR - 4 * HOUR).slice(0, 10)),
      temperature_2m_max: Array(8).fill(25), temperature_2m_min: Array(8).fill(17), weather_code: Array(8).fill(0),
      cloud_cover_mean: Array(8).fill(0), precipitation_sum: Array(8).fill(0),
    } };
    const variable = params.get("hourly");
    return { hourly: { time: Array.from({ length: 192 }, (_, i) => (day + (i + 1) * HOUR) / 1000),
      [variable]: Array(192).fill(lat < -28 ? 250 : 500) }, hourly_units: { [variable]: "W/m²" } };
  };
  function provider() {
    const client = createWeatherClient({ repository, requestJson, retries: 0, logger });
    return { ...client, getSolarHistory: undefined };
  }
  async function startRuntime() {
    const weatherClient = provider();
    runtime = createEcoflowServer({ config, repository, weatherClient, logger });
    await runtime.initialize();
    await new Promise(resolve => runtime.server.listen(0, "127.0.0.1", resolve));
    const base = "http://127.0.0.1:" + runtime.server.address().port;
    const read = async path => (await fetch(base + path)).json();
    const save = async (patch, headers = { "X-Admin-Key": admin }) => {
      const { data: [site] } = await read("/api/instalacoes");
      const names = ["name", "timezone", "latitude", "longitude", "panelCount", "panelPowerWp",
        "tiltDeg", "azimuthDeg", "performanceRatio", "tariffPerKwh", "investment", "settingsRevision"];
      return fetch(base + "/api/instalacoes", { method: "PUT", headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ ...Object.fromEntries(names.map(key => [key, site[key]])), ...patch }) });
    };
    return { base, read, save, job: createInstallationWeather({ repository, weatherClient, logger }) };
  }
  let api = await startRuntime();
  const site = () => repository.getInstallation(config.installationId);
  const paracambi = await site();
  const canoe = { name: "Canoas", latitude: -29.91, longitude: -51.18 };
  const estimates = () => api.read("/api/estimativas");
  const climate = () => api.read("/api/clima");
  const change = async patch => assert.equal((await api.save(patch)).status, 200);
  const cycle = async () => api.job.refresh(await site());

  await cycle();
  assert.deepEqual(calls.map(call => call.kind), ["climate", "forecast", "solar"]);
  const first = await estimates();
  assert.ok(first.days.every(day => day.energyKWh > 0));
  const { first: startCivil, month, day } = bounds(paracambi.timezone);
  const lastMonth = startCivil(day(startCivil(month) - 1).slice(0, 7) + "-01");
  const span = (startCivil(month) - lastMonth) / HOUR;
  const historical = Array.from({ length: span }, (_, idx) => ({
    endAt: iso(lastMonth + (idx + 1) * HOUR), kind: "historical", generatedAt: iso(start),
    powerW: 500, irradiance: 200, assumptions: model(paracambi),
  }));
  await repository.saveSolar(paracambi.id, historical);

  go(1);
  for (const headers of [{ "X-Admin-Key": "incorrect" }, { "X-Simulation-Password": simulation }]) {
    assert.equal((await api.save(canoe, headers)).status, 401);
    assert.deepEqual(await site(), paracambi);
  }
  await change(canoe);
  assert.equal(await climate(), null);
  assert.equal((await estimates()).meteorologia.status, "awaiting_compatible");
  await Promise.all([estimates(), estimates(), climate()]);
  assert.equal(calls.length, 3);
  await cycle();
  assert.equal((await climate()).temperatura, 18);
  assert.ok(Math.abs((await estimates()).days[0].energyKWh - first.days[0].energyKWh / 2) < 1e-8);
  assert.equal((await estimates()).historyUsesPreviousSettings, true);

  go(1 + 2 / 60);
  await change({ name: paracambi.name, latitude: paracambi.latitude, longitude: paracambi.longitude });
  await cycle();
  assert.equal((await climate()).temperatura, 25);
  assert.equal(calls.length, 6);
  await change({ panelCount: 10, panelPowerWp: 560 });
  await cycle();
  assert.equal(calls.length, 6);
  await change({ tariffPerKwh: 1.5 });
  await cycle();
  const recalculated = await estimates();
  assert.equal(calls.length, 6);
  assert.ok(Math.abs(recalculated.days[0].energyKWh - first.days[0].energyKWh * 2) < 1e-8);
  assert.ok(Math.abs(recalculated.days[0].savings - first.days[0].energyKWh * 3) < 1e-8);
  await change({ performanceRatio: 0.8, investment: 12000, name: "Paracambi solar" });
  await cycle();
  assert.equal(calls.length, 6);
  assert.equal((await climate()).cidade, "Paracambi solar");

  await change({ tiltDeg: 20, azimuthDeg: 0 });
  await cycle();
  assert.equal(calls.length, 6);
  go(1 + 14 / 60);
  await cycle();
  assert.equal(calls.length, 6);
  assert.equal((await estimates()).meteorologia.retryAt, iso(start + 75000));
  go(1 + 15 / 60);
  await cycle();
  assert.deepEqual(calls.slice(6).map(x => x.kind), ["solar"]);
  go(7);
  await change({ azimuthDeg: -45 });
  go(11);
  await change({ tiltDeg: 25 });
  await cycle();
  assert.deepEqual(calls.slice(6).map(x => x.kind), ["solar", "solar"]);

  go(12);
  await change({ name: "Local atrasado", latitude: -27 });
  const began = new Promise(resolve => { onDelay = resolve; });
  let release;
  delayed = new Promise(resolve => { release = resolve; });
  go(16);
  const obsolete = cycle();
  await began;
  await change(canoe);
  release();
  await obsolete;
  await cycle();
  assert.equal((await climate()).cidade, "Canoas");
  assert.equal(calls.filter(x => x.lat === -27).length, 1);

  go(17);
  await repository.saveWeatherBackoff(forecastHost, iso(start + 22 * 60000));
  await change({ name: "Local com bloqueio", latitude: -30 });
  const blockedCalls = calls.length;
  await cycle();
  const blocked = await estimates();
  assert.equal(blocked.meteorologia.status, "rate_limited");
  assert.ok(blocked.meteorologia.retryAt >= iso(start + 22 * 60000));
  assert.equal(calls.length, blockedCalls);

  // A claim aberta sobreviveria ao encerramento abrupto do processo após o cooldown.
  go(22);
  const pending = await site(), key = keysFor(pending).solar;
  await repository.claimWeatherJob(pending.id, "solar", key, iso(start), iso(start + 22 * 60000));
  await runtime.close();
  runtime = null;
  repository = newRepo();
  api = await startRuntime();
  assert.equal((await site()).name, pending.name);
  await cycle();
  assert.equal((await estimates()).days[0].energyKWh, null);
  go(27);
  failing = true;
  await cycle();
  assert.equal((await estimates()).meteorologia.status, "failed");
  go(32);
  failing = false;
  await cycle();
  assert.ok((await estimates()).days[0].energyKWh > 0);
  assert.deepEqual(await repository.solarHistory(pending.id, null, iso(lastMonth)), historical);
  assert.equal((await fetch(api.base + "/api/admin/meteorologia")).status, 401);
  const stats = await (await fetch(api.base + "/api/admin/meteorologia", { headers: { "X-Admin-Key": admin } })).json();
  assert.equal(stats.totals.requests, calls.length);
  assert.equal(stats.totals.errors, 1);
  assert.equal(stats.totals.estimatedUnits, calls.length - 1);
  assert.ok(stats.totals.deferred >= 1);

  // Uma reserva emitida pelo backend anterior usa o novo intervalo após reinício.
  go(33);
  assert.ok(await repository.reserveExtraWeather(pending.id, iso(Date.now()), iso(Date.now() + 300000)));
  go(33 + 14 / 60);
  assert.equal(await repository.reserveExtraWeather(pending.id, iso(Date.now()), iso(Date.now() + 15000)), null);
  go(33 + 15 / 60);
  runtime.startBackgroundTasks();
  await runtime.refreshMeteorology();
  delayed = new Promise(resolve => { release = resolve; });
  const immediate = new Promise(resolve => { onDelay = resolve; });
  await change({ name: "Atualização imediata", latitude: -27 });
  let timeout;
  try {
    await Promise.race([immediate, new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error("O salvamento esperou pelo ciclo periódico.")), 2500);
    })]);
  } finally {
    clearTimeout(timeout);
    release();
  }
  await runtime.refreshMeteorology();
  assert.equal((await climate()).cidade, "Atualização imediata");
});

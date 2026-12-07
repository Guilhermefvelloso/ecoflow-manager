const { test } = require("node:test");
const assert = require("node:assert/strict");
const { weatherSchedule } = require("../src/services/weather-schedule");
const { createInstallationWeather } = require("../src/services/installation-weather");
const { createMemoryRepository } = require("../src/repositories/memory-repository");
const { createWeatherClient } = require("../src/services/weather-client");
const { HOUR, model } = require("../src/services/solar");

const iso = time => new Date(time).toISOString();
const zone = "America/Sao_Paulo";

test("janelas usam o calendário da instalação, inclusive na virada do dia e em outros offsets", () => {
  const at = (time, timezone = zone) => weatherSchedule(timezone, Date.parse(time));
  const before = at("2026-12-07T02:59:59Z");
  const after = at("2026-12-07T03:00:00Z");
  assert.equal(before.today, "2026-12-06");
  assert.equal(after.today, "2026-12-07");
  assert.equal(iso(before.jobs.climate.slot), "2026-12-07T02:45:00.000Z");
  assert.equal(iso(after.jobs.climate.next), "2026-12-07T03:15:00.000Z");
  assert.equal(iso(before.jobs.history.next), iso(after.jobs.history.slot));
  assert.equal(iso(after.jobs.solar.next), "2026-12-07T09:00:00.000Z");
  assert.deepEqual(after.jobs.solar, after.jobs.forecast);
  const kathmandu = at("2026-12-07T00:12:00Z", "Asia/Kathmandu");
  assert.equal(iso(kathmandu.jobs.solar.next), "2026-12-07T00:15:00.000Z");
  const saoPauloDst = at("2018-11-04T03:15:00Z");
  assert.equal(iso(saoPauloDst.jobs.history.slot), "2018-11-04T03:00:00.000Z");
  assert.equal(saoPauloDst.jobs.solar.slot, saoPauloDst.jobs.history.slot);
  const nyFallback = at("2026-11-01T05:59:00Z", "America/New_York");
  assert.equal(iso(nyFallback.jobs.climate.next), "2026-11-01T06:00:00.000Z");
  assert.equal(iso(nyFallback.jobs.solar.next), "2026-11-01T11:00:00.000Z");
});

test("clima consulta somente condições e uma hora de UV; previsão consulta somente dados diários", async () => {
  const requests = [];
  const client = createWeatherClient({ requestJson: async raw => {
    const params = new URL(raw).searchParams;
    requests.push(params);
    if (params.has("current")) return {
      utc_offset_seconds: -10800,
      current: { time: "2026-12-07T12:15", temperature_2m: 25, relative_humidity_2m: 67,
        wind_speed_10m: 8, cloud_cover: 15, weather_code: 1 },
      hourly: { time: ["2026-12-07T12:00"], uv_index: [0] },
    };
    const values = v => Array(8).fill(v);
    return { daily: { time: Array.from({ length: 8 }, (_, i) => "2026-12-" + String(7 + i).padStart(2, "0")),
      temperature_2m_max: values(27), temperature_2m_min: values(21), weather_code: values(1),
      cloud_cover_mean: values(15), precipitation_sum: values(0) } };
  } });
  const location = { lat: -22, lon: -43, cidade: "Instalação", timezone: zone };
  const [climate, forecast] = await Promise.all([client.getCurrent(location), client.getForecast(location)]);
  assert.equal(climate.indice_uv, 0);
  assert.equal(climate.observedAt, "2026-12-07T15:15:00.000Z");
  assert.equal(forecast.length, 7);
  assert.equal(requests[0].get("forecast_hours"), "1");
  assert.equal(requests[0].get("hourly"), "uv_index");
  assert.equal(requests[0].has("daily"), false);
  assert.equal(requests[1].get("forecast_days"), "8");
  assert.equal(requests[1].has("current") || requests[1].has("hourly"), false);
});

test("reinício recupera só as janelas mais recentes, com cache independente e leituras sem requisições", async () => {
  const repository = createMemoryRepository();
  const site = await repository.createInstallation({ name: "Teste", timezone: zone, latitude: -22, longitude: -43, installedPowerW: 2400 });
  let now = Date.parse("2026-12-07T14:47:00Z");
  const calls = { climate: 0, forecast: 0, solar: 0, history: 0 };
  const provider = {
    async getCurrent() { calls.climate++; return { temperatura: 24, observedAt: iso(now) }; },
    async getForecast() { calls.forecast++; return Array.from({ length: 7 }, () => ({})); },
    async getSolar() { calls.solar++; return [{ kind: "forecast", endAt: iso(now + HOUR), irradiance: 0,
      generatedAt: iso(now), assumptions: model(site), powerW: 0 }]; },
    async getSolarHistory() { calls.history++; return []; },
  };
  const start = () => createInstallationWeather({ repository, weatherClient: provider, logger: {}, clock: () => now });
  const first = start();
  await Promise.all([first.refresh(site), first.refresh(site)]);
  const initial = { ...calls };
  const restored = start();
  await Promise.all(Array.from({ length: 20 }, () => restored.read(site)));
  assert.deepEqual(calls, initial);
  assert.equal((await restored.read(site)).previsao.length, 7);
  await restored.refresh(site);
  assert.deepEqual(calls, initial);
  now += 15 * 60000; // Meio-dia: novo quarto de hora e novo ciclo de seis horas.
  await restored.refresh(site);
  assert.deepEqual(calls, { climate: 2, forecast: 2, solar: 2, history: initial.history });
  now += 16 * 60000;
  await restored.refresh(site);
  assert.deepEqual(calls, { climate: 3, forecast: 2, solar: 2, history: initial.history });
  now += 38 * HOUR;
  await start().refresh(site);
  assert.deepEqual(calls, { climate: 4, forecast: 3, solar: 3, history: initial.history + 2 });
});

test("falha HTTP 429 mantém o snapshot e o horário da tentativa mesmo depois de reiniciar", async () => {
  const repository = createMemoryRepository();
  const site = await repository.createInstallation({ name: "Teste", timezone: zone, latitude: -22, longitude: -43, installedPowerW: 2400 });
  let now = Date.parse("2026-12-07T14:45:00Z");
  let fail = false, calls = 0;
  const provider = {
    async getCurrent() {
      calls++;
      if (fail) throw Object.assign(new Error("não registrar mensagem externa"), { upstreamStatus: 429, retryAfter: 180 });
      return { temperatura: 20 + calls, observedAt: iso(now) };
    },
    async getForecast() { return Array.from({ length: 7 }, () => ({})); },
  };
  const start = () => createInstallationWeather({ repository, weatherClient: provider, logger: {}, clock: () => now });
  await start().refresh(site);
  fail = true;
  now += 15 * 60000;
  await start().refresh(site);
  fail = false;
  now += 179000;
  const restarted = start();
  await restarted.refresh(site);
  const data = await restarted.read(site);
  assert.equal(calls, 2);
  assert.equal(data.clima.temperatura, 21);
  assert.equal(data.meteorologia.status, "rate_limited");
  assert.equal(data.meteorologia.stale, true);
  assert.equal(data.meteorologia.retryAt, iso(now + 1000));
  now += 1000;
  await restarted.refresh(site);
  assert.equal(calls, 3);
  assert.equal((await restarted.read(site)).meteorologia.status, "ready");
});

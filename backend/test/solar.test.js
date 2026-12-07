const test = require("node:test");
const assert = require("node:assert/strict");
const { HOUR, model, calculate, summarize, integrate, bounds } = require("../src/services/solar");
const { createWeatherClient } = require("../src/services/weather-client");

const site = { latitude: -22, longitude: -43, installedPowerW: 2000, tariffPerKwh: 0.75, timezone: "America/Sao_Paulo" };
const setup = model(site);
function payload(times, values, radiation = "shortwave_radiation") {
  return { hourly_units: { [radiation]: "W/m²" }, hourly: { time: times, [radiation]: values } };
}

test("irradiância média horária conserva zero, lacunas, origem e instante final", () => {
  const rows = calculate(payload([3600, 7200, 10800, 14400], [0, 1000, null, 500]), setup, 7200000);
  assert.deepEqual(rows.map(r => r.powerW), [0, 1700, 850]);
  assert.deepEqual(rows.map(r => r.kind), ["historical", "historical", "forecast"]);
  assert.ok(rows.every(r => r.assumptions.source === "estimated"));
  assert.throws(() => calculate(payload([0, 3601], [100, 200]), setup));
  assert.deepEqual(calculate(payload([3600], [-1]), setup), []);
  assert.throws(() => calculate(payload([3600, 3600], [1, 2]), setup));
  assert.throws(() => calculate(payload([7200, 3600], [1, 2]), setup));
  assert.throws(() => calculate({ ...payload([3600], [1]), hourly_units: {} }, setup));
});

test("ignora amostras negativas, ausentes ou inválidas e recupera a cobertura quando chegam valores válidos", () => {
  const installation = { ...site, timezone: "UTC", performanceRatio: 1 };
  const assumptions = model(installation);
  const start = Date.parse("2026-12-05T00:00:00Z");
  const now = start + 10 * HOUR + HOUR / 2;
  const times = Array.from({ length: 24 }, (_, index) => (start + (index + 1) * HOUR) / 1000);
  const values = Array(24).fill(500);
  values[0] = 0;
  const broken = values.slice();
  broken[1] = -1;
  broken[3] = null;
  broken[10] = undefined;
  broken[15] = "500";
  const withoutHour = times.filter((_, index) => index !== 4);
  const rows = calculate(payload(withoutHour, broken.filter((_, index) => index !== 4)), assumptions, now);
  assert.equal(rows.length, 19);
  assert.equal(rows[0].irradiance, 0);
  const missing = summarize(rows, installation, now);
  assert.equal(missing.current, null);
  assert.equal(missing.days[0].energyKWh, null);
  assert.equal(missing.days[0].savings, null);
  const restored = summarize(calculate(payload(times, values), assumptions, now + 1000), installation, now);
  assert.equal(restored.days[0].energyKWh, 23);
  assert.equal(restored.current.irradiance, 500);
});

test("dias distintos, mês civil completo e horário de verão respeitam a cobertura", () => {
  const installation = { ...site, timezone: "America/New_York", performanceRatio: 1 };
  const now = Date.parse("2026-03-08T16:15:00Z");
  const { first } = bounds(installation.timezone, now);
  const start = first("2026-02-01"), end = first("2026-03-16");
  const times = Array.from({ length: (end - start) / HOUR }, (_, i) => (start + (i+1) * HOUR) / 1000);
  const rows = calculate(payload(times, times.map(t => t * 1000 > first("2026-03-09") ? 500 : 1000)), model(installation), now);
  const result = summarize(rows, installation, now);
  assert.equal(result.hours.length, 23);
  assert.equal(result.days.length, 8);
  assert.equal(result.current.powerW, 2000);
  assert.equal(result.days[0].energyKWh, 46);
  assert.equal(result.days[1].energyKWh, 24);
  assert.equal(result.days[1].savings, 18);
  assert.equal(result.monthlyKWh, 28 * 24 * 2);
  assert.ok(result.hours.every(hour => hour.energyKWh === 2));
  const partial = summarize(rows.slice(1, -1), installation, now);
  assert.equal(partial.monthlyKWh, null);
  assert.equal(partial.days.at(-1).energyKWh, null);
  assert.equal(summarize([], site, now).current, null);
});

test("telemetria integra só segmentos cobertos, inclusive potência zero e recorte parcial", () => {
  const series = [[0, 0], [120000, 2000], [900000, 0], [960000, 0]].map(([time, powerW]) =>
    ({ measuredAt: new Date(time).toISOString(), powerW }));
  assert.deepEqual(integrate(series, 60000, 960000), { kWh: 0.025, seconds: 120 });
  assert.deepEqual(integrate(series.slice(-2), 0, 960000), { kWh: 0, seconds: 60 });
  assert.deepEqual(integrate(series.slice(1,3), 0, 960000), { kWh: null, seconds: 0 });
});

test("Open-Meteo usa GTI com orientação cadastrada e compartilha consultas da mesma cidade", async () => {
  let calls = 0;
  const client = createWeatherClient({ requestJson: async url => {
    const q = new URL(url).searchParams;
    calls++;
    assert.equal(q.get("hourly"), "global_tilted_irradiance");
    assert.equal(q.get("tilt"), "20");
    assert.equal(q.get("azimuth"), "180");
    return payload([3600], [600], q.get("hourly"));
  } });
  const oriented = { ...site, tiltDeg: 20, azimuthDeg: 180 };
  const [a,b] = await Promise.all([client.getSolar(oriented, 1), client.getSolar(oriented, 1)]);
  assert.equal(calls, 1);
  assert.equal(a[0].powerW, b[0].powerW);
});

test("consulta simultânea, reinício e falha externa preservam a série meteorológica separada", async t => {
  const { createMonitoring } = require("../src/services/monitoring");
  const { createMemoryRepository } = require("../src/repositories/memory-repository");
  const { readConfig } = require("../config");
  const config = readConfig({ DEVICE_API_KEY: "test-only-device".padEnd(64,"a"), ADMIN_API_KEY: "test-only-admin".padEnd(64,"b") });
  const repository = createMemoryRepository();
  await repository.initializeDefaults(config);
  const settings = await repository.getInstallation(config.installationId);
  const now = Date.parse("2026-12-05T12:15:00Z");
  t.mock.timers.enable({ apis: ["Date"], now });
  let calls = 0;
  const provider = { async getSolar() {
    calls++;
    return calculate(payload([Math.ceil(Date.now()/HOUR)*3600], [0]), model(settings));
  } };
  const monitoring = client => createMonitoring({ config, repository, weatherClient: {
    async getCurrent() { return { observedAt: new Date().toISOString() }; },
    async getForecast() { return Array.from({ length: 7 }, () => ({})); },
    ...client,
  }, publish() {} });
  const first = monitoring(provider);
  const query = service => service.solar(config.installationId);
  const [empty] = await Promise.all([query(first), query(first)]);
  assert.equal(empty.generatedAt, null);
  assert.equal(calls, 0);
  await Promise.all([first.refreshWeather(), first.refreshWeather()]);
  const [a,b] = await Promise.all([query(first), query(first)]);
  assert.equal(calls, 1);
  assert.equal(a.generatedAt, b.generatedAt);
  assert.equal((await query(monitoring(provider))).current.powerW, 0);
  assert.equal(calls, 1);
  const stored = await repository.latestSolar(config.installationId);
  t.mock.timers.setTime(now + 2 * HOUR);
  assert.equal((await query(monitoring(provider))).stale, false);
  t.mock.timers.setTime(Date.parse("2026-12-05T15:00:00Z"));
  const down = monitoring({ getSolar() { throw Error("offline"); } });
  await down.refreshWeather();
  const stale = await query(down);
  assert.equal(stale.stale, true);
  assert.equal(stale.generatedAt, stored[0].generatedAt);
  assert.deepEqual(await repository.listMeasurements(config.installationId,{source:"real"}), []);
  assert.deepEqual(await repository.listMeasurements(config.installationId,{source:"simulated"}), []);
  repository.latestSolar = async () => { throw Object.assign(new Error("Persistência indisponível"), { statusCode:503 }); };
  await assert.rejects(query(monitoring(provider)), {statusCode:503});
});

test("renovação solar usa janela curta e corrige apenas lacunas no mês anterior", async t => {
  const { createMonitoring } = require("../src/services/monitoring");
  const { createMemoryRepository } = require("../src/repositories/memory-repository");
  const { readConfig } = require("../config");
  const { DEFAULT_DEMO_DEVICE_ID } = require("../src/repositories/shared");
  const config = readConfig({ DEVICE_API_KEY: "device".padEnd(64,"a"), ADMIN_API_KEY: "admin".padEnd(64,"b") });
  const repository = createMemoryRepository();
  await repository.initializeDefaults(config);
  const installation = await repository.getInstallation(config.installationId);
  const now = Date.parse("2026-12-05T15:30:00Z");
  t.mock.timers.enable({ apis: ["Date"], now });
  const { first } = bounds(installation.timezone, now);
  const november = first("2026-11-01"), december = first("2026-12-01");
  const gap = november + 24 * HOUR;
  const rows = Array.from({ length: 720 }, (_, i) => ({
    endAt: new Date(november + (i + 1) * HOUR).toISOString(), kind: "historical",
    generatedAt: new Date(now - 2 * HOUR).toISOString(), powerW: 850, irradiance: 1000, assumptions: model(installation),
  }));
  const oldForecast = { ...rows.at(-1), kind: "forecast", endAt: new Date(now + HOUR / 2).toISOString() };
  await repository.saveSolar(config.installationId, [...rows.filter(row => Date.parse(row.endAt) !== gap), oldForecast]);
  const calls = [];
  const weatherClient = {
    async getCurrent() { return { observedAt: new Date().toISOString() }; },
    async getForecast() { return Array.from({ length: 7 }, () => ({})); },
    async getSolar(_, days) {
      calls.push(["recent", days]);
      return [{ ...oldForecast, endAt: new Date(Date.now() + HOUR / 2).toISOString(), generatedAt: new Date().toISOString() }];
    },
    async getSolarHistory(_, from, to) {
      calls.push(["history", from, to]);
      return gap >= from && gap <= to ? [{ ...rows[23], generatedAt: new Date(Date.now() + 1).toISOString() }] : [];
    },
  };
  const start = () => createMonitoring({ repository, config, weatherClient, publish() {}, logger: { error() {} } });
  const service = start();
  await service.refreshWeather();
  const firstRead = await service.solar(config.installationId);
  assert.deepEqual(calls.map(call => call[0]), ["recent", "history", "history"]);
  assert.equal(calls[0][1], 1);
  assert.equal(calls[2][1], gap);
  assert.ok(calls[2][2] - gap <= 7 * 24 * HOUR);
  assert.ok(Math.abs(firstRead.monthlyKWh - 612) < 1e-8);
  assert.equal(firstRead.generatedAt, new Date(now).toISOString());
  assert.equal((await repository.latestSolar(config.installationId))[0].kind, "forecast");
  t.mock.timers.setTime(now + 2 * HOUR);
  const later = start();
  await later.refreshWeather();
  const second = await later.solar(config.installationId);
  assert.equal(calls.length, 3);
  assert.ok(Math.abs(second.monthlyKWh - 612) < 1e-8);
  const history = await repository.solarHistory(config.installationId, model(installation), new Date(november).toISOString());
  assert.equal(history.filter(row => Date.parse(row.endAt) <= december).length, 720);
  assert.deepEqual(await repository.listMeasurements(config.installationId, { deviceId: DEFAULT_DEMO_DEVICE_ID }), []);
});

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { installationSettings } = require("../src/validation/requests");
const { createMemoryRepository } = require("../src/repositories/memory-repository");
const { createInstallationWeather } = require("../src/services/installation-weather");
const { bounds, model, HOUR } = require("../src/services/solar");

const initial = {
  name: "Instalação solar", timezone: "America/Sao_Paulo", latitude: -22, longitude: -43,
  panelCount: null, panelPowerWp: null, tiltDeg: null, azimuthDeg: null,
  performanceRatio: .85, tariffPerKwh: .95, investment: 0, settingsRevision: 0,
};
const iso = time => new Date(time).toISOString();

test("configuração valida todos os campos e mantém pares desconhecidos", () => {
  assert.deepEqual(installationSettings(initial), initial);
  for (const invalid of [
    { name: " " }, { name: "Local\n01" }, { timezone: "UTC+3" }, { timezone: "America/Invalida" },
    { latitude: -91 }, { longitude: Infinity }, { latitude: "-20" }, { panelCount: 2 },
    { panelCount: 2.2, panelPowerWp: 400 }, { panelCount: 2, panelPowerWp: 0 },
    { panelCount: 100001, panelPowerWp: 560 }, { panelCount: 1, panelPowerWp: 10001 },
    { tiltDeg: 20 }, { tiltDeg: 100, azimuthDeg: 0 }, { tiltDeg: 0, azimuthDeg: 181 },
    { performanceRatio: 0 }, { performanceRatio: 1.01 }, { tariffPerKwh: -1 }, { investment: -1 },
    { settingsRevision: -1 }, { installedPowerW: 9000 }, { id: "campo indevido" },
  ]) assert.throws(() => installationSettings({ ...initial, ...invalid }), { statusCode: 400 });
});

test("edição reprojeta a irradiância local, conserva histórico e atualiza a nova localização", async t => {
  const repo = createMemoryRepository();
  const now = Date.parse("2026-12-09T16:05:00Z");
  t.mock.timers.enable({ apis: ["Date"], now });
  const site = await repo.createInstallation({ ...initial, installedPowerW: 2800 });
  const { first, today } = bounds(site.timezone, now);
  const nextDay = "2026-12-10";
  const samples = (start, count, kind) => Array.from({ length: count }, (_, i) => ({
    endAt: iso(start + (i + 1) * HOUR), kind, generatedAt: iso(now - 60000),
    powerW: 2800 * .85, irradiance: 1000, assumptions: model(site),
  }));
  await repo.saveSolar(site.id, [...samples(first("2026-11-01"), 720, "historical"), ...samples(first(today), 48, "forecast")]);
  const key = JSON.stringify([site.latitude, site.longitude, site.timezone, site.name]);
  await repo.saveWeather(site.id, key, { fetchedAt: iso(now - 60000), climate: { observedAt: iso(now - 900000), temperatura: 25 },
    forecast: [{ date_iso: nextDay, geracao_est: null }] });
  const calls = [];
  const service = createInstallationWeather({ repository: repo, logger: {}, weatherClient: {
    async getCurrent() { calls.push("climate"); return { observedAt: iso(Date.now()) }; },
    async getForecast() { calls.push("forecast"); return Array(7).fill({}); },
    async getSolar() { calls.push("solar"); return samples(first(today), 48, "forecast"); },
    async getSolarHistory() { calls.push("history"); return []; },
  } });
  const draft = { ...initial, name: "Novo nome", panelCount: 10, panelPowerWp: 500, performanceRatio: .8, tariffPerKwh: 1.1, investment: 12000 };
  const updated = await repo.updateInstallation(site.id, installationSettings(draft));
  assert.equal(updated.installedPowerW, 5000);
  assert.equal(await repo.updateInstallation(site.id, draft), null);
  assert.equal((await service.read(updated, true)).previsao[0].geracao_est, 96);
  assert.equal((await service.read(updated)).clima.cidade, "Novo nome");
  const solar = await service.solar(updated);
  assert.equal(solar.days[0].energyKWh, 96);
  assert.ok(Math.abs(solar.days[0].savings - 105.6) < 1e-8);
  assert.equal(solar.investment, 12000);
  assert.ok(Math.abs(solar.monthlyKWh - 1713.6) < 1e-8);
  assert.equal(solar.monthlyProjectionKWh, 2880);
  assert.deepEqual(solar.historyAssumptions, [model(site)]);
  assert.equal((await repo.latestSolar(site.id))[0].assumptions.installedPowerW, 2800);
  assert.deepEqual(calls, []);

  const moved = await repo.updateInstallation(site.id, installationSettings({
    ...draft, latitude: -23, tiltDeg: 25, azimuthDeg: 180, settingsRevision: 1,
  }));
  assert.equal((await service.read(moved)).clima, null);
  const awaiting = await service.solar(moved);
  assert.equal(awaiting.days[0].energyKWh, null);
  assert.equal(awaiting.meteorologia.status, "awaiting_compatible");
  assert.equal((await service.solar(moved)).monthlyProjectionKWh, null);
  await service.refresh(moved);
  assert.deepEqual(calls, ["climate", "forecast", "solar"]);
  t.mock.timers.setTime(Date.parse("2026-12-09T16:15:00Z"));
  await service.refresh(moved);
  assert.deepEqual(calls, ["climate", "forecast", "solar", "climate"]);
  t.mock.timers.setTime(Date.parse("2026-12-09T21:00:00Z"));
  await service.refresh(moved);
  assert.deepEqual(calls, ["climate", "forecast", "solar", "climate", "climate", "forecast", "solar"]);
  assert.ok(Math.abs((await service.solar(moved)).monthlyKWh - 1713.6) < 1e-8);
});

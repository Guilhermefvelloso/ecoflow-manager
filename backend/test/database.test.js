const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID, createHash } = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createMemoryRepository } = require("../src/repositories/memory-repository");
const { createPostgresRepository } = require("../src/repositories/postgres-repository");
const { assertLocalDatabase, migrate } = require("../src/database/migrate");
const { createDatabasePool } = require("../src/database/pool");
const { DEFAULT_DEMO_DEVICE_ID } = require("../src/repositories/shared");
const { createEcoflowServer } = require("../server");
const { readConfig } = require("../config");

const defaults = {
  installationId: "00000000-0000-4000-8000-000000000001",
  deviceId: "00000000-0000-4000-8000-000000000002",
  deviceApiKey: "synthetic-device-key-for-database-tests-only",
};
const sample = (extra = {}) => ({ installationId: defaults.installationId, deviceId: defaults.deviceId, source: "real",
  measuredAt: "2026-11-16T12:00:00.000Z", receivedAt: "2026-11-16T12:00:01.000Z", voltageV: 40, currentA: 5,
  powerW: 200, temperatureC: 35, timeBasis: "device", sequence: 1, ...extra });

async function repositoryContract(t, repository) {
  await repository.initializeDefaults(defaults);
  await t.test("bootstrap idempotente cria metadados sem inventar medições", async () => {
    await repository.initializeDefaults(defaults);
    assert.equal((await repository.listInstallations()).length, 1);
    assert.equal((await repository.listDevices(defaults.installationId)).length, 2);
    assert.deepEqual(await repository.latestMeasurements(defaults.installationId, "real"), []);
    assert.deepEqual(await repository.latestMeasurements(defaults.installationId, "simulated"), []);
    const hash = createHash("sha256").update(defaults.deviceApiKey).digest("hex");
    const device = await repository.findDeviceByCredentialHash(hash);
    assert.equal(device.id, defaults.deviceId);
    assert.equal(device.deviceApiKey, undefined);
    assert.equal(device.source, "real");
  });
  await t.test("reenvio é idempotente e mesmo instante com outro conteúdo retorna conflito", async () => {
    const first = await repository.insertMeasurement(sample());
    const retry = await repository.insertMeasurement(sample({ receivedAt: "2026-11-16T12:01:00.000Z" }));
    assert.equal(first.created, true);
    assert.equal(retry.created, false);
    assert.equal(first.measurement.id, retry.measurement.id);
    assert.equal(retry.measurement.receivedAt, "2026-11-16T12:00:01.000Z");
    await assert.rejects(repository.insertMeasurement(sample({ powerW: 201 })), { statusCode: 409 });
    assert.equal((await repository.listMeasurements(defaults.installationId, { source: "real" })).length, 1);
  });
  await t.test("origem simulada não pode ser atribuída a dispositivo real e não aparece na consulta real", async () => {
    await assert.rejects(repository.insertMeasurement(sample({ source: "simulated" })), { statusCode: 400 });
    await repository.insertMeasurement(sample({ deviceId: DEFAULT_DEMO_DEVICE_ID, source: "simulated", powerW: 50 }));
    const real = await repository.listMeasurements(defaults.installationId, { source: "real" });
    const simulated = await repository.listMeasurements(defaults.installationId, { source: "simulated" });
    assert.equal(real.length, 1);
    assert.equal(real[0].powerW, 200);
    assert.equal(simulated.length, 1);
    assert.equal(simulated[0].powerW, 50);
  });
  await t.test("origem estimada tem dispositivo separado e não contamina histórico medido", async () => {
    const device = await repository.createDevice({ installationId: defaults.installationId, name: "Previsor", kind: "forecast", source: "estimated" });
    await repository.insertMeasurement(sample({ deviceId: device.id, source: "estimated", powerW: 250 }));
    assert.equal((await repository.listMeasurements(defaults.installationId)).length, 1);
    assert.equal((await repository.latestMeasurements(defaults.installationId, "estimated"))[0].powerW, 250);
  });
  await t.test("instalações isolam dispositivos, medições, alertas e manutenções", async () => {
    const other = await repository.createInstallation({ name: "Outra instalação", latitude: -20, longitude: -40, installedPowerW: 5000 });
    const device = await repository.createDevice({ installationId: other.id, name: "Outro sensor", kind: "sensor", source: "real" });
    await assert.rejects(repository.insertMeasurement(sample({ installationId: other.id })), { statusCode: 400 });
    await repository.insertMeasurement(sample({ installationId: other.id, deviceId: device.id, powerW: 100 }));
    assert.equal((await repository.listMeasurements(other.id))[0].powerW, 100);
    assert.equal((await repository.listMeasurements(defaults.installationId))[0].powerW, 200);
    await assert.rejects(repository.insertAlert({ installationId: other.id, deviceId: defaults.deviceId, source: "real", severity: "warn", message: "Aviso" }), { statusCode: 400 });
    await assert.rejects(repository.createMaintenance({ installationId: other.id, deviceId: defaults.deviceId, description: "Limpeza", performedAt: "2026-11-16" }), { statusCode: 400 });
    await repository.insertAlert({ installationId: other.id, deviceId: device.id, source: "real", severity: "warn", message: "Aviso" });
    await repository.createMaintenance({ installationId: other.id, deviceId: device.id, description: "Limpeza", performedAt: "2026-11-16" });
    assert.deepEqual(await repository.listAlerts(defaults.installationId, { source: "real" }), []);
    assert.deepEqual(await repository.listMaintenances(defaults.installationId), []);
    assert.equal((await repository.listAlerts(other.id, { source: "real" })).length, 1);
    assert.equal((await repository.listMaintenances(other.id))[0].performedAt, "2026-11-16");
  });
  await t.test("consultas históricas usam intervalo, ordenação e paginação", async () => {
    await repository.insertMeasurement(sample({ measuredAt: "2026-11-16T12:03:00.000Z", powerW: 203 }));
    await repository.insertMeasurement(sample({ measuredAt: "2026-11-16T12:02:00.000Z", powerW: 202 }));
    const page = await repository.listMeasurements(defaults.installationId, { source: "real", from: "2026-11-16T12:01:00Z", to: "2026-11-16T12:04:00Z", limit: 1, offset: 1 });
    assert.equal(page[0].powerW, 202);
    assert.equal((await repository.latestMeasurements(defaults.installationId, "real"))[0].powerW, 203);
    await assert.rejects(async () => repository.listMeasurements(defaults.installationId, { limit: 1001 }), { statusCode: 400 });
  });
  await t.test("valores inválidos e credencial em dispositivo sintético são rejeitados", async () => {
    for (const powerW of [-1, NaN, Infinity, 150001]) await assert.rejects(repository.insertMeasurement(sample({ powerW })), { statusCode: 400 });
    await assert.rejects(repository.createDevice({ installationId: defaults.installationId, name: "Sim", kind: "virtual", source: "simulated", credentialHash: "a".repeat(64) }), { statusCode: 400 });
    await assert.rejects(repository.createMaintenance({ installationId: defaults.installationId, description: "x".repeat(501), performedAt: "2026-11-16" }), { statusCode: 400 });
  });
  await t.test("telemetria e alertas são atômicos e reenvios não duplicam alertas", async () => {
    const installation = await repository.createInstallation({ name: "Atomicidade", latitude: -22, longitude: -43, installedPowerW: 2800 });
    const device = await repository.createDevice({ installationId: installation.id, name: "Sensor atômico", source: "real", kind: "sensor" });
    const reading = sample({ installationId: installation.id, deviceId: device.id });
    const alert = { installationId: installation.id, deviceId: device.id, source: "real", severity: "warn", message: "Temperatura alta" };
    await assert.rejects(repository.saveTelemetry(reading, [alert, { ...alert, severity: "invalid" }]), { statusCode: 400 });
    assert.deepEqual(await repository.listMeasurements(installation.id), []);
    assert.deepEqual(await repository.listAlerts(installation.id), []);
    await assert.rejects(repository.saveTelemetry(reading, [{ ...alert, source: "simulated" }]), { statusCode: 400 });
    assert.deepEqual(await repository.listMeasurements(installation.id), []);
    const first = await repository.saveTelemetry(reading, [alert]);
    const retry = await repository.saveTelemetry({ ...reading, receivedAt: "2026-11-16T12:02:00.000Z" }, [alert]);
    assert.equal(first.created, true);
    assert.equal(retry.created, false);
    assert.equal(first.measurement.id, retry.measurement.id);
    assert.equal((await repository.listMeasurements(installation.id)).length, 1);
    assert.equal((await repository.listAlerts(installation.id)).length, 1);
  });
  await t.test("reenvios concorrentes persistem uma medição e um alerta", async () => {
    const installation = await repository.createInstallation({ name: "Concorrência", latitude: -22, longitude: -43, installedPowerW: 2800 });
    const device = await repository.createDevice({ installationId: installation.id, name: "Sensor", source: "real" });
    const reading = sample({ installationId: installation.id, deviceId: device.id });
    const alert = { installationId: installation.id, deviceId: device.id, source: "real", severity: "warn", message: "Temperatura alta" };
    const results = await Promise.all(Array.from({ length: 6 }, () => repository.saveTelemetry(reading, [alert])));
    assert.equal(results.filter(result => result.created).length, 1);
    assert.equal(new Set(results.map(result => result.measurement.id)).size, 1);
    assert.equal((await repository.listMeasurements(installation.id)).length, 1);
    assert.equal((await repository.listAlerts(installation.id)).length, 1);
  });
  await t.test("rotação de credencial invalida a chave anterior e conserva medições", async () => {
    const hash = value => createHash("sha256").update(value).digest("hex");
    const nextKey = "synthetic-rotated-device-key-for-database-tests-only";
    const before = await repository.listMeasurements(defaults.installationId);
    await repository.initializeDefaults({ ...defaults, deviceApiKey: nextKey });
    assert.equal(await repository.findDeviceByCredentialHash(hash(defaults.deviceApiKey)), null);
    assert.equal((await repository.findDeviceByCredentialHash(hash(nextKey))).id, defaults.deviceId);
    assert.deepEqual(await repository.listMeasurements(defaults.installationId), before);
    await repository.initializeDefaults(defaults);
  });
  await t.test("bootstrap conflitante não deixa instalação parcial", async () => {
    const installationId = randomUUID();
    await assert.rejects(repository.initializeDefaults({ ...defaults, installationId }), { statusCode: 409 });
    assert.equal(await repository.getInstallation(installationId), null);
  });
  await t.test("manutenções preservam a data civil e rejeitam dias inexistentes", async () => {
    const installation = await repository.createInstallation({ name: "Datas", latitude: -22, longitude: -43, installedPowerW: 2800 });
    // Esta data não existiu em Pacific/Apia, mas continua válida como data civil no cadastro.
    const record = await repository.createMaintenance({ installationId: installation.id, description: "Inspeção", performedAt: "2011-12-30" });
    assert.equal(record.performedAt, "2011-12-30");
    assert.equal((await repository.listMaintenances(installation.id))[0].performedAt, "2011-12-30");
    await assert.rejects(repository.createMaintenance({ installationId: installation.id, description: "Inspeção", performedAt: "2026-02-30" }), { statusCode: 400 });
  });
}

test("adapter de memória explícito segue contrato de persistência", async t => {
  await repositoryContract(t, createMemoryRepository());
});

test("migrations e testes recusam URLs remotas, produção e banco de teste não isolado", () => {
  for (const url of ["postgres://u:p@example.com/ecoflow_test", "postgres://u:p@127.0.0.1/ecoflow_test?host=external.example", "postgres://u:p@localhost/ecoflow_test?database=production", "postgres://u:p@localhost/ecoflow_test?options=-csearch_path=public", "https://localhost/ecoflow_test", "postgres://u:p@127.0.0.1/ecoflow_dev"]) {
    assert.throws(() => assertLocalDatabase(url, { testOnly: true, nodeEnv: "test" }));
  }
  assert.throws(() => assertLocalDatabase("postgres://u:p@localhost/ecoflow_test", { nodeEnv: "production" }));
  for (const host of ["localhost", "127.0.0.1", "[::1]"]) assert.doesNotThrow(() => assertLocalDatabase(`postgres://u:p@${host}/ecoflow_test`, { testOnly: true, nodeEnv: "test" }));
});

test("pool preserva verificação TLS e CA e rejeita opções SSL na URL", async () => {
  const { Client } = require("pg");
  const databaseUrl = "postgres://synthetic:synthetic@localhost/ecoflow_test";
  const pool = createDatabasePool({ databaseUrl, databaseSsl: true, databaseCa: "synthetic-CA", databasePoolMax: 2 });
  try {
    const client = new Client(pool.options);
    assert.deepEqual(client.connectionParameters.ssl, { rejectUnauthorized: true, ca: "synthetic-CA" });
    assert.equal(pool.options.max, 2);
    assert.equal(pool.options.connectionTimeoutMillis, 5000);
    for (const option of ["ssl=false", "sslmode=no-verify", "sslcert=secret.pem", "sslkey=secret.pem", "sslrootcert=secret.pem", "sslnegotiation=direct", "uselibpqcompat=true"]) {
      assert.throws(() => createDatabasePool({ databaseUrl: databaseUrl + "?" + option, databaseSsl: true }), /Configure TLS/);
    }
    assert.throws(() => createDatabasePool({ databaseUrl: "not-a-url-with-secret" }), error => {
      assert.equal(error.message, "DATABASE_URL inválida.");
      assert.equal(error.input, undefined);
      return true;
    });
  } finally { await pool.end(); }
});

test("PostgreSQL real: constraints, migrations e persistência após reabrir conexões", {
  skip: !process.env.TEST_DATABASE_URL ? "Defina TEST_DATABASE_URL para um PostgreSQL local com nome terminado em _test." : false,
}, async t => {
  const url = process.env.TEST_DATABASE_URL;
  assertLocalDatabase(url, { testOnly: true });
  const { Pool } = require("pg");
  const schema = "ecoflow_test_" + randomUUID().replaceAll("-", "");
  const control = new Pool({ connectionString: url, connectionTimeoutMillis: 5000, max: 1 });
  let pool;
  let repository;
  try {
    await control.query('CREATE SCHEMA "' + schema + '"');
    pool = new Pool({ connectionString: url, options: "-c search_path=" + schema, connectionTimeoutMillis: 5000, max: 2 });
    const previousMigrations = await fs.mkdtemp(path.join(os.tmpdir(), "ecoflow-weather-migration-"));
    t.after(() => fs.rm(previousMigrations, { recursive: true, force: true }));
    const existingMigrations = ["001_initial_schema.sql", "002_solar_estimates.sql"];
    await Promise.all(existingMigrations.map(name => fs.copyFile(path.join(__dirname, "../migrations", name),
      path.join(previousMigrations, name))));
    assert.deepEqual(await migrate(pool, { directory: previousMigrations }), existingMigrations);
    repository = createPostgresRepository(pool);
    await repositoryContract(t, repository);
    const solar = { endAt: "2026-11-16T12:00:00.000Z", kind: "forecast", generatedAt: "2026-11-16T08:00:00.000Z",
      powerW: 850, irradiance: 1000, assumptions: { source: "estimated", version: 1 } };
    await repository.saveSolar(defaults.installationId, [solar]);
    await fs.copyFile(path.join(__dirname, "../migrations/003_weather_cache.sql"),
      path.join(previousMigrations, "003_weather_cache.sql"));
    assert.deepEqual(await migrate(pool, { directory: previousMigrations }), ["003_weather_cache.sql"]);
    const legacySite = await repository.createInstallation({ name: "Clima legado", latitude: -22, longitude: -43, installedPowerW: 2400 });
    const legacyKey = JSON.stringify([legacySite.latitude, legacySite.longitude, legacySite.timezone, legacySite.name]);
    const legacyWeather = { climate: { temperatura: 21 }, forecast: Array.from({ length: 7 }, () => ({})),
      fetchedAt: "2026-12-07T12:03:00.000Z" };
    await repository.saveWeather(legacySite.id, legacyKey, legacyWeather);
    for (const name of ["004_weather_schedule.sql", "005_installation_settings.sql"]) {
      await fs.copyFile(path.join(__dirname, "../migrations", name), path.join(previousMigrations, name));
    }
    assert.deepEqual(await migrate(pool, { directory: previousMigrations }), ["004_weather_schedule.sql", "005_installation_settings.sql"]);
    await pool.query(`INSERT INTO weather_jobs (installation_id, job, location_key, completed_slot, fetched_at, payload)
      VALUES ($1, 'forecast', $2, $3, $3, $4)`, [legacySite.id, legacyKey, legacyWeather.fetchedAt, JSON.stringify(legacyWeather.forecast)]);
    assert.deepEqual(await migrate(pool), ["006_regional_weather.sql"]);
    const canonical = JSON.stringify([legacySite.latitude, legacySite.longitude, legacySite.timezone]);
    const [copiedJob] = await repository.loadWeatherJobs(legacySite.id, canonical);
    assert.deepEqual(copiedJob.payload, legacyWeather.forecast);
    assert.equal(copiedJob.fetchedAt, legacyWeather.fetchedAt);
    assert.equal((await pool.query("SELECT count(*)::int AS total FROM weather_jobs")).rows[0].total, 1);
    assert.deepEqual(await repository.loadWeather(legacySite.id, legacyKey), legacyWeather);
    assert.deepEqual(await migrate(pool), []);
    assert.deepEqual(await repository.latestSolar(defaults.installationId), [solar]);
    await t.test("configuração mantém nominal legado e grava revisão em PostgreSQL", async () => {
      const before = await repository.getInstallation(defaults.installationId);
      assert.equal(before.installedPowerW, 2800);
      assert.equal(before.performanceRatio, .85);
      assert.equal(before.panelCount, null);
      assert.equal(before.panelPowerWp, null);
      const { installationSettings } = require("../src/validation/requests");
      const select = ({ name, timezone, latitude, longitude, tiltDeg, azimuthDeg, performanceRatio, tariffPerKwh, investment, settingsRevision }) =>
        ({ name, timezone, latitude, longitude, tiltDeg, azimuthDeg, performanceRatio, tariffPerKwh, investment, settingsRevision });
      const draft = installationSettings({ ...select(before), panelCount: 8, panelPowerWp: 412.5 });
      const results = await Promise.all([repository.updateInstallation(before.id, draft), repository.updateInstallation(before.id, draft)]);
      assert.equal(results.filter(Boolean).length, 1);
      const otherPool = new Pool({ connectionString: url, options: "-c search_path=" + schema, max: 1 });
      const other = createPostgresRepository(otherPool);
      try {
        const reopened = await other.getInstallation(before.id);
        assert.equal(reopened.installedPowerW, 3300);
        assert.equal(reopened.panelPowerWp, 412.5);
        assert.equal(reopened.settingsRevision, 1);
        assert.ok(reopened.modelChangedAt);
        assert.equal(reopened.weatherChangedAt, null);
        assert.equal(reopened.geometryChangedAt, null);
        const cleared = await other.updateInstallation(before.id, installationSettings({
          ...select(reopened), panelCount: null, panelPowerWp: null, tariffPerKwh: 1.15,
        }));
        assert.equal(cleared.installedPowerW, 3300);
        assert.equal(cleared.modelChangedAt, reopened.modelChangedAt);
      } finally { await other.close(); }
      assert.deepEqual(await repository.latestSolar(defaults.installationId), [solar]);
    });
    await t.test("lease PostgreSQL impede duplicação e persiste Retry-After entre conexões", async () => {
      const date = time => new Date(time).toISOString();
      const now = Date.parse("2026-12-07T12:15:00Z");
      const base = [legacySite.id, "climate", legacyKey, date(now)];
      const contenders = await Promise.all([
        repository.claimWeatherJob(...base, date(now)),
        repository.claimWeatherJob(...base, date(now)),
      ]);
      const winner = contenders.filter(Boolean);
      assert.equal(winner.length, 1);
      assert.equal(await repository.finishWeatherJob(legacySite.id, "climate", randomUUID(), { completedSlot: date(now) }), false);
      assert.equal(await repository.finishWeatherJob(legacySite.id, "climate", winner[0].leaseToken, {
        retryAt: date(now + 180000), failure: "rate_limited", failures: 1,
      }), true);
      const renewedPool = new Pool({ connectionString: url, options: "-c search_path=" + schema, max: 1 });
      const reopened = createPostgresRepository(renewedPool);
      try {
        assert.equal(await reopened.claimWeatherJob(...base, date(now + 179999)), null);
        const resumed = await reopened.claimWeatherJob(...base, date(now + 180000));
        assert.equal(resumed.failures, 1);
        assert.equal(await reopened.finishWeatherJob(legacySite.id, "climate", resumed.leaseToken, {
          completedSlot: date(now), fetchedAt: date(now + 180000), payload: { temperatura: 23 },
        }), true);
        assert.equal(await repository.claimWeatherJob(...base, date(now + 181000)), null);
        const [snapshot] = await repository.loadWeatherJobs(legacySite.id, legacyKey);
        assert.deepEqual(snapshot.payload, { temperatura: 23 });
        assert.equal(snapshot.retryAt, null);
      } finally {
        await reopened.close();
      }
    });
    await t.test("lote parcial preserva histórico válido e atualização posterior preenche a lacuna", async () => {
      const { calculate, model } = require("../src/services/solar");
      const site = await repository.createInstallation({
        name: "Cobertura solar de teste", latitude: -22, longitude: -43, installedPowerW: 2800,
      });
      const assumptions = model(site);
      const times = [3600, 7200, 10800];
      const sample = (radiation, now) => calculate({
        hourly_units: { shortwave_radiation: "W/m²" },
        hourly: { time: times, shortwave_radiation: radiation },
      }, assumptions, now);
      await repository.saveSolar(site.id, sample([600, null, null], 14400000));
      await repository.saveSolar(site.id, sample([-1, null, 500], 18000000));
      const history = () => repository.solarHistory(site.id, assumptions, new Date(0).toISOString());
      assert.deepEqual((await history()).map(row => row.irradiance), [600, 500]);
      await repository.saveSolar(site.id, sample([-1, 700, null], 21600000));
      assert.deepEqual((await history()).map(row => row.irradiance), [600, 700, 500]);
    });
    const retryAt = new Date(Date.now() + 3600000).toISOString();
    await repository.saveWeatherBackoff("geocoding-api.open-meteo.com", retryAt);
    await repository.saveWeatherBackoff("geocoding-api.open-meteo.com", new Date().toISOString());
    await Promise.all([repository.saveSolar(defaults.installationId, [solar]), repository.saveSolar(defaults.installationId,
      [{ ...solar, generatedAt:"2026-11-16T07:30:00.000Z", powerW: 0 }])]);
    await assert.rejects(pool.query("DELETE FROM installations WHERE id = $1", [defaults.installationId]), { code: "23503" });
    await assert.rejects(pool.query(`INSERT INTO measurements(installation_id,device_id,source,measured_at,voltage_v,current_a,power_w,temperature_c)
      VALUES ($1,$2,'simulated',now(),40,5,200,35)`, [defaults.installationId, defaults.deviceId]), { code: "23503" });
    await repository.close();
    pool = new Pool({ connectionString: url, options: "-c search_path=" + schema, connectionTimeoutMillis: 5000, max: 1 });
    repository = createPostgresRepository(pool);
    assert.equal((await repository.loadWeatherBackoff("geocoding-api.open-meteo.com")).retryAt, retryAt);
    assert.equal((await repository.listMeasurements(defaults.installationId, { source: "real" })).length, 3);
    assert.equal((await repository.latestMeasurements(defaults.installationId, "real"))[0].powerW, 203);
    assert.equal((await repository.listDevices(defaults.installationId)).length, 3);
    assert.deepEqual(await repository.latestSolar(defaults.installationId), [solar]);
    const energy = await repository.integratedEnergy(defaults.installationId, defaults.deviceId, "real",
      Date.parse("2026-11-16T12:01:00Z"), Date.parse("2026-11-16T12:04:00Z"));
    const clipped = await repository.integratedEnergy(defaults.installationId, defaults.deviceId, "real",
      Date.parse("2026-11-16T12:00:30Z"), Date.parse("2026-11-16T12:01:30Z"));
    assert.equal(clipped.seconds, 60);
    assert.ok(Math.abs(clipped.kWh - 201 / 60000) < 1e-10);
    assert.equal(energy.seconds, 120);
    assert.ok(Math.abs(energy.kWh - (201.5 + 202.5) / 60000) < 1e-10);
    await t.test("API HTTP grava telemetria e manutenção e recupera após reinício", async apiTest => {
      const config = readConfig({ DEVICE_API_KEY: defaults.deviceApiKey,
        ADMIN_API_KEY: "postgres-http-admin-tests-only".padEnd(64, "a"),
        SIMULATION_PASSWORD: "fixture lake blue orchard" });
      const simulationHeaders = { "Content-Type": "application/json", "X-Simulation-Password": "fixture lake blue orchard" };
      let unavailable = false;
      let temperature = 24;
      let weatherCalls = 0;
      const createRuntime = async () => {
        const runtime = createEcoflowServer({ config, repository, logger: { error() {} }, weatherClient: {
          async getCurrent() {
            weatherCalls++;
            if (unavailable) throw new Error("Open-Meteo indisponível.");
            return { temperatura: temperature, observedAt: new Date().toISOString() };
          },
          async getForecast() {
            if (unavailable) throw new Error("Previsão indisponível.");
            return Array.from({ length: 7 }, (_, day) => ({ data: `${day + 1}/12` }));
          },
        } });
        await runtime.initialize();
        await new Promise(resolve => runtime.server.listen(0, "127.0.0.1", resolve));
        return { runtime, base: `http://127.0.0.1:${runtime.server.address().port}` };
      };
      let service = await createRuntime();
      try {
        assert.equal((await fetch(service.base + "/api/health")).status, 200);
        assert.equal(await (await fetch(service.base + "/api/clima")).json(), null);
        assert.equal(weatherCalls, 0);
        await service.runtime.refreshMeteorology();
        const initialClimate = await (await fetch(service.base + "/api/clima")).json();
        assert.equal(initialClimate.temperatura, 24);
        assert.equal(initialClimate.meteorologia.stale, false);
        const forecast = await fetch(service.base + "/api/previsao");
        assert.equal(forecast.headers.get("X-Weather-Stale"), "false");
        assert.equal((await forecast.json()).length, 7);
        assert.equal(weatherCalls, 1);
        await apiTest.test("chaves incorretas preservam a linha e apenas a chave administrativa grava", async () => {
          const id = defaults.installationId;
          const before = await repository.getInstallation(id);
          const { name, timezone, latitude, longitude, tiltDeg, azimuthDeg, performanceRatio,
            tariffPerKwh, investment, settingsRevision } = before;
          const body = JSON.stringify({ name, timezone, latitude, longitude, tiltDeg, azimuthDeg, performanceRatio,
            tariffPerKwh, investment, settingsRevision, panelCount: 10, panelPowerWp: 560 });
          const put = headers => fetch(service.base + "/api/instalacoes", {
            method: "PUT", headers: { "Content-Type": "application/json", ...headers }, body,
          });
          for (const headers of [{ "x-admin-key": "fixture incorrect" }, simulationHeaders,
            { "x-admin-key": simulationHeaders["X-Simulation-Password"] }]) {
            assert.equal((await put(headers)).status, 401);
            assert.deepEqual(await repository.getInstallation(id), before);
          }
          const response = await put({ "x-admin-key": config.adminApiKey });
          assert.equal(response.status, 200);
          const { data: [saved] } = await response.json();
          assert.equal(saved.installedPowerW, 5600);
          assert.equal(saved.settingsRevision, settingsRevision + 1);
          assert.deepEqual(await repository.getInstallation(id), saved);
        });
        const response = await fetch(service.base + "/api/dados", { method: "POST",
          headers: { "Content-Type": "application/json", "x-api-key": defaults.deviceApiKey },
          body: JSON.stringify({ tensao: 40, corrente: 5, potencia: 200, temperatura: 35 }) });
        assert.equal(response.status, 200);
        const saved = await response.json();
        const maintenance = await fetch(service.base + "/api/manutencoes", { method: "POST",
          headers: { "Content-Type": "application/json", "x-admin-key": config.adminApiKey },
          body: JSON.stringify({ description: "Inspeção HTTP de teste", performedAt: "2026-11-22", deviceId: defaults.deviceId }) });
        assert.equal(maintenance.status, 201);
        const record = await maintenance.json();
        const headers = { "Content-Type": "application/json", "x-admin-key": config.adminApiKey };
        const edited = await fetch(service.base + "/api/manutencoes/" + record.id, { method: "PUT", headers,
          body: JSON.stringify({ description:"Inspeção revisada", performedAt:"2026-11-21", deviceId: defaults.deviceId }) });
        assert.equal(edited.status, 200);
        const simulatedHistory = () => repository.listMeasurements(defaults.installationId, { source: "simulated" });
        await apiTest.test("encerrar interrompe as gravações periódicas e recupera a leitura real anterior", async () => {
          const before = await simulatedHistory();
          const start = await fetch(service.base + "/api/simular", { method: "POST", headers: simulationHeaders,
            body: JSON.stringify({ cenario: "ceu_limpo", hora: "12:00" }) });
          assert.equal(start.status, 200);
          service.runtime.startBackgroundTasks();
          const deadline = Date.now() + 10000;
          while ((await simulatedHistory()).length < before.length + 2 && Date.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 100));
          }
          const end = await fetch(service.base + "/api/encerrar-simulacao", { method: "POST", headers: simulationHeaders });
          assert.equal(end.status, 200);
          const stopped = await simulatedHistory();
          assert.ok(stopped.length >= before.length + 2);
          await new Promise(resolve => setTimeout(resolve, 3500));
          assert.deepEqual(await simulatedHistory(), stopped);
          const snapshot = await (await fetch(service.base + "/api/dados")).json();
          assert.equal(snapshot.origem, "real");
          assert.equal(snapshot.potencia, 200);
        });
        const retainedHistory = await simulatedHistory();
        await service.runtime.close();
        pool = new Pool({ connectionString: url, options: "-c search_path=" + schema, connectionTimeoutMillis: 5000, max: 2 });
        repository = createPostgresRepository(pool);
        const restartTime = Date.now() + 7 * 3600000;
        apiTest.mock.timers.enable({ apis: ["Date"], now: restartTime });
        unavailable = true;
        service = await createRuntime();
        assert.equal((await repository.getInstallation(defaults.installationId)).installedPowerW, 5600);
        await service.runtime.refreshMeteorology();
        const stale = await (await fetch(service.base + "/api/clima")).json();
        assert.equal(stale.temperatura, 24);
        assert.equal(stale.meteorologia.stale, true);
        assert.equal(weatherCalls, 2);
        const staleForecast = await fetch(service.base + "/api/previsao");
        assert.equal(staleForecast.headers.get("X-Weather-Stale"), "true");
        assert.equal((await staleForecast.json()).length, 7);
        unavailable = false;
        temperature = 26;
        apiTest.mock.timers.setTime(restartTime + 35000);
        await service.runtime.refreshMeteorology();
        const recovered = await (await fetch(service.base + "/api/clima")).json();
        assert.equal(recovered.temperatura, 26);
        assert.equal(recovered.meteorologia.stale, false);
        assert.equal(weatherCalls, 3);
        apiTest.mock.timers.reset();
        assert.deepEqual(await simulatedHistory(), retainedHistory);
        assert.equal((await (await fetch(service.base + "/api/dados")).json()).potencia, 200);
        const history = await (await fetch(service.base + "/api/medicoes")).json();
        assert.ok(history.data.some(item => item.id === saved.measurementId));
        const maintenances = await (await fetch(service.base + "/api/manutencoes")).json();
        assert.ok(maintenances.data.some(item => item.id === record.id && item.performedAt === "2026-11-21" && item.description === "Inspeção revisada"));
        const removed = await fetch(service.base + "/api/manutencoes/" + record.id, {method:"DELETE", headers});
        assert.equal(removed.status, 200);
        assert.ok(!(await repository.listMaintenances(defaults.installationId)).some(item => item.id === record.id));
      } finally {
        await service.runtime.close();
        pool = null;
      }
    });
  } finally {
    if (pool) await pool.end();
    // Remove somente o schema aleatório criado por ESTE teste, no banco local *_test.
    await control.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE');
    await control.end();
  }
});

test("migration falha executa rollback e não registra sucesso", async () => {
  const calls = [];
  const pool = { async connect() { return {
    async query(sql) {
      calls.push(sql);
      if (sql === "SELECT name, checksum FROM schema_migrations") return { rows: [] };
      if (sql.includes("CREATE TABLE installations")) throw new Error("Falha SQL controlada");
      return { rows: [] };
    },
    release() { calls.push("release"); },
  }; } };
  await assert.rejects(migrate(pool), /Falha SQL controlada/);
  assert.ok(calls.includes("ROLLBACK"));
  assert.ok(!calls.includes("COMMIT"));
  assert.ok(!calls.some(sql => sql.startsWith("INSERT INTO schema_migrations")));
  assert.equal(calls.at(-1), "release");
});

test("migration aplicada com checksum diferente ou ausente no código bloqueia alteração", async () => {
  for (const record of [{ name: "001_initial_schema.sql", checksum: "a".repeat(64) }, { name: "999_missing.sql", checksum: "b".repeat(64) }]) {
    const calls = [];
    const pool = { async connect() { return {
      async query(sql) { calls.push(sql); return { rows: sql === "SELECT name, checksum FROM schema_migrations" ? [record] : [] }; },
      release() {},
    }; } };
    await assert.rejects(migrate(pool), /Migration/);
    assert.ok(calls.includes("ROLLBACK"));
    assert.ok(!calls.includes("COMMIT"));
    assert.ok(!calls.some(sql => sql.includes("CREATE TABLE installations")));
  }
});

async function migrationFixture(t, filenames, existing = []) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ecoflow-migrations-test-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  await Promise.all(filenames.map(name => fs.writeFile(path.join(directory, name), "SELECT 1;")));
  const calls = [];
  const pool = { async connect() {
    calls.push({ sql: "connect" });
    return {
      async query(sql, values) {
        calls.push({ sql, values });
        return { rows: sql === "SELECT name, checksum FROM schema_migrations" ? existing : [] };
      },
      release() { calls.push({ sql: "release" }); },
    };
  } };
  return { directory, calls, pool };
}

test("migrations seguem ordem numérica mesmo sem preenchimento com zeros", async t => {
  const { pool, directory, calls } = await migrationFixture(t, ["10_tenth.sql", "2_second.sql", "001_first.sql"]);
  assert.deepEqual(await migrate(pool, { directory }), ["001_first.sql", "2_second.sql", "10_tenth.sql"]);
  assert.deepEqual(calls.filter(call => call.sql.startsWith("INSERT INTO schema_migrations")).map(call => call.values[0]),
    ["001_first.sql", "2_second.sql", "10_tenth.sql"]);
  assert.ok(calls.some(call => call.sql === "COMMIT"));
});

test("migrations com versões duplicadas são recusadas antes de acessar o banco", async t => {
  const { pool, directory, calls } = await migrationFixture(t, ["001_first.sql", "1_duplicate.sql"]);
  await assert.rejects(migrate(pool, { directory }), /Versão de migration duplicada/);
  assert.deepEqual(calls, []);
});

test("migration adicionada antes de uma versão aplicada exige nova numeração", async t => {
  const checksum = createHash("sha256").update("SELECT 1;").digest("hex");
  const { pool, directory, calls } = await migrationFixture(t, ["001_first.sql", "002_inserted.sql", "003_existing.sql"],
    [{ name: "001_first.sql", checksum }, { name: "003_existing.sql", checksum }]);
  await assert.rejects(migrate(pool, { directory }), /Migration pendente anterior/);
  assert.ok(calls.some(call => call.sql === "ROLLBACK"));
  assert.ok(!calls.some(call => call.sql === "SELECT 1;" || call.sql === "COMMIT" || call.sql.startsWith("INSERT INTO schema_migrations")));
});

test("PostgreSQL adapter usa placeholders e mantém dado de manutenção como valor", async () => {
  const description = "'); DROP TABLE measurements; -- <img src=x onerror=alert(1)>";
  const calls = [];
  const pool = { async query(sql, values) {
    calls.push({ sql, values });
    return { rows: [{ id: "00000000-0000-4000-8000-000000000004", installation_id: defaults.installationId,
      device_id: null, description, performed_at: "2026-11-16", created_at: new Date("2026-11-16T00:00:00Z") }] };
  } };
  const repository = createPostgresRepository(pool);
  const result = await repository.createMaintenance({ installationId: defaults.installationId, description, performedAt: "2026-11-16" });
  assert.equal(calls.length, 1);
  assert.ok(!calls[0].sql.includes(description));
  assert.equal(calls[0].values[3], description);
  assert.equal(result.description, description);
  assert.equal(result.installationId, defaults.installationId);
  assert.equal(result.createdAt, "2026-11-16T00:00:00.000Z");
});

test("PostgreSQL saveTelemetry usa um único client e executa rollback ao falhar alerta", async () => {
  const calls = [];
  let alertsWritten = 0;
  const row = { id: randomUUID(), installation_id: defaults.installationId, device_id: defaults.deviceId, source: "real",
    measured_at: new Date("2026-11-16T12:00:00.000Z"), received_at: new Date("2026-11-16T12:00:01.000Z"),
    voltage_v: 40, current_a: 5, power_w: 200, temperature_c: 35, time_basis: "device", sequence: 1 };
  const client = {
    async query(sql) {
      calls.push(sql);
      if (sql.startsWith("SELECT id FROM devices")) return { rows: [{ id: row.device_id }] };
      if (sql.startsWith("INSERT INTO measurements")) return { rows: [row] };
      if (sql.startsWith("INSERT INTO alerts")) {
        alertsWritten++;
        if (alertsWritten === 2) throw Object.assign(new Error("constraint"), { code: "23514" });
        return { rows: [{ id: randomUUID() }] };
      }
      return { rows: [] };
    },
    release() { calls.push("release"); },
  };
  const repository = createPostgresRepository({ async connect() { return client; }, async query() { throw new Error("Fora da transação"); } });
  const alert = { installationId: defaults.installationId, deviceId: defaults.deviceId, source: "real", severity: "warn", message: "Alerta" };
  await assert.rejects(repository.saveTelemetry(sample(), [alert, { ...alert, severity: "invalid" }]), { statusCode: 400 });
  assert.equal(alertsWritten, 2, "O rollback deve ser causado pelo segundo alerta");
  assert.equal(calls[0], "BEGIN");
  assert.ok(calls.includes("ROLLBACK"));
  assert.ok(!calls.includes("COMMIT"));
  assert.equal(calls.at(-1), "release");
});

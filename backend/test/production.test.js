const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, readFile, readdir, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { Client } = require("pg");
const { migrationTarget, validateSession } = require("../scripts/db-migrate-production");
const { migrate } = require("../src/database/migrate");
const { createDatabasePool } = require("../src/database/pool");
const { readConfig } = require("../config");
const { createEcoflowServer } = require("../server");
const { createMemoryRepository } = require("../src/repositories/memory-repository");
const { build, publicOrigin } = require("../../scripts/build-frontend");

const host = "ep-test-123.c-2.us-east-1.aws.neon.tech";
const direct = "postgresql://owner:test%40only@" + host + "/solar";
const pooled = direct.replace("123.", "123-pooler.");
const env = { NODE_ENV: "production", MIGRATION_DATABASE_URL: direct };
const confirm = ["--confirm", host + "/solar"];

test("migration exige confirmação independente do destino direto e não usa DATABASE_URL", () => {
  assert.equal(migrationTarget(env, confirm).host, host);
  assert.throws(() => migrationTarget({ ...env, NODE_ENV: "test" }, confirm));
  assert.throws(() => migrationTarget({ NODE_ENV: "production", DATABASE_URL: direct }, confirm));
  for (const args of [[], ["--confirm", host + "/outro"], ["--confirm", "outro/solar"]]) {
    assert.throws(() => migrationTarget(env, args));
  }
  for (const url of [pooled, direct.replace(host, "localhost"), direct.replace("east-1", "east-2"),
    direct.replace(host, host + ".example"), direct + "?host=elsewhere", direct + "?options=other",
    direct + "?sslmode=disable", direct + "?sslmode=require&sslmode=verify-full", direct + "?channel_binding=require"]) {
    const target = new URL(url);
    assert.throws(() => migrationTarget({ ...env, MIGRATION_DATABASE_URL: url }, ["--confirm", target.host + target.pathname]));
  }
});

test("a mesma transação verifica identidade, schema, versão e escrita antes de DDL", async () => {
  const target = migrationTarget(env, confirm);
  const row = { db: "solar", role: "owner", schema: "public", major: 17, readonly: "off" };
  await validateSession({ query: async () => ({ rows: [row] }) }, target);
  for (const mismatch of [{ db: "outro" }, { role: "outro" }, { schema: "outro" }, { major: 16 }, { readonly: "on" }]) {
    const calls = [];
    const client = { async query(sql) { calls.push(sql); return { rows: [{ ...row, ...mismatch }] }; }, release() {} };
    await assert.rejects(migrate({ connect: async () => client }, {
      validateTarget: connected => validateSession(connected, target),
    }));
    assert.equal(calls.length, 3);
    assert.equal(calls[0], "BEGIN");
    assert.equal(calls.at(-1), "ROLLBACK");
  }
});

test("pg recebe TLS verificável, CA e channel binding negociado, sem overrides da URL", async () => {
  for (const url of [direct + "?sslmode=require", pooled + "?sslmode=verify-full"]) {
    const pool = createDatabasePool({ databaseUrl: url, databaseSsl: true, databaseCa: "test CA", onRender: true });
    try {
      const client = new Client(pool.options);
      assert.deepEqual(client.connectionParameters.ssl, { rejectUnauthorized: true, ca: "test CA" });
      assert.equal(client.enableChannelBinding, true);
      assert.equal(client.password, "test@only");
      assert.equal(pool.options.statement_timeout, url.startsWith(pooled) ? undefined : 15000);
    } finally { await pool.end(); }
  }
  assert.throws(() => createDatabasePool({ databaseUrl: direct, databaseSsl: false }));
  assert.throws(() => createDatabasePool({ databaseUrl: "postgresql://localhost/test", databaseSsl: true, onRender: true }));
});

test("Render exige origem HTTPS, respeita PORT e agenda no backend sem demanda HTTP", async t => {
  const base = { DEVICE_API_KEY: "d".repeat(64), ADMIN_API_KEY: "a".repeat(64), NODE_ENV: "production" };
  assert.equal(readConfig(base).onRender, false); // profile app do Compose
  for (const origin of [undefined, "http://site.example", "https://*.example"]) {
    assert.throws(() => readConfig({ ...base, RENDER: "true", ALLOWED_ORIGINS: origin }));
  }
  const config = readConfig({ ...base, RENDER: "true", ALLOWED_ORIGINS: "https://site.example", PORT: "10000" });
  assert.equal(config.host, "0.0.0.0");
  assert.equal(config.port, 10000);
  const repository = createMemoryRepository();
  const getSite = t.mock.method(repository, "getInstallation");
  const getCurrent = t.mock.fn(async () => ({ temperatura: 20, observedAt: new Date().toISOString() }));
  const runtime = createEcoflowServer({ config, repository, logger: { error() {} },
    weatherClient: { getCurrent, async getForecast() { return Array.from({ length: 7 }, () => ({})); } } });
  t.after(() => runtime.close());
  await runtime.initialize();
  getSite.mock.resetCalls();
  assert.equal(getCurrent.mock.callCount(), 0);
  runtime.startBackgroundTasks();
  await runtime.refreshMeteorology();
  await new Promise(resolve => runtime.server.listen(0, "127.0.0.1", resolve));
  const url = "http://127.0.0.1:" + runtime.server.address().port;
  assert.equal((await fetch(url + "/healthz")).status, 200);
  assert.equal(getCurrent.mock.callCount(), 1);
  const schedulerReads = getSite.mock.callCount();
  assert.ok(schedulerReads >= 1);
  assert.equal((await fetch(url + "/api/health")).status, 200);
  assert.equal(getSite.mock.callCount(), schedulerReads + 1);
  const reads = await Promise.all(Array.from({ length: 6 }, (_, i) => fetch(url + ["/api/dados", "/api/clima", "/api/previsao"][i % 3])));
  assert.ok(reads.every(response => response.ok));
  assert.equal(getCurrent.mock.callCount(), 1);
});

test("snapshot de telemetria retorna o clima persistido sem aguardar Open-Meteo", async t => {
  const config = readConfig({ DEVICE_API_KEY: "d".repeat(64), ADMIN_API_KEY: "a".repeat(64),
    RENDER: "true", ALLOWED_ORIGINS: "https://site.example" });
  const repository = createMemoryRepository();
  const response = Promise.withResolvers();
  const started = Promise.withResolvers();
  const runtime = createEcoflowServer({ config, repository, logger: { error() {} }, weatherClient: {
    getCurrent() {
      started.resolve();
      return response.promise;
    },
  } });
  t.after(async () => {
    response.resolve({ clima: null, previsao: [] });
    await runtime.close();
  });
  await runtime.initialize();
  const site = await repository.getInstallation(config.installationId);
  await repository.saveWeather(site.id, JSON.stringify([site.latitude, site.longitude, site.timezone, site.name]), {
    fetchedAt: new Date(Date.now() - 660000).toISOString(), climate: { temperatura: 23 },
    forecast: Array.from({ length: 7 }, () => ({})),
  });
  await new Promise(resolve => runtime.server.listen(0, "127.0.0.1", resolve));
  const url = "http://127.0.0.1:" + runtime.server.address().port;
  runtime.startBackgroundTasks();
  await started.promise;
  const snapshot = await fetch(url + "/api/dados", { signal: AbortSignal.timeout(2000) }).then(res => res.json());
  assert.equal(snapshot.clima.temperatura, 23);
  assert.equal(snapshot.meteorologia.stale, true);
  assert.equal(snapshot.potencia, null);
});

test("build Vercel aceita só origem HTTPS e entrega cliente comum às sete telas", async t => {
  for (const value of [undefined, "http://api.example", "https://user:secret@api.example", "https://api.example/",
    "https://api.example?token=test", "https://api.example/path", "https://*.example"]) {
    assert.throws(() => publicOrigin(value), e => !e.message.includes("secret"));
  }
  const dest = await mkdtemp(path.join(tmpdir(), "ecoflow-build-"));
  t.after(() => rm(dest, { recursive: true, force: true }));
  await build("https://api.example", dest);
  const bundle = await readFile(path.join(dest, "api-client.js"), "utf8");
  assert.ok(bundle.startsWith('window.ECOFLOW_BACKEND = "https://api.example";'));
  for (const page of ["index", "geracao", "previsao", "economia", "paineis", "relatorios", "configuracoes"]) {
    assert.match(await readFile(path.join(dest, page + ".html"), "utf8"), /src="api-client\.js"/);
  }
  assert.ok(!(await readdir(dest)).some(name => name.startsWith(".") || name === "backend"));
});

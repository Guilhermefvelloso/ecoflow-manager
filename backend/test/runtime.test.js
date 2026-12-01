const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { spawn } = require("node:child_process");
const path = require("node:path");
const net = require("node:net");
const { createEcoflowServer } = require("../server");
const { readConfig } = require("../config");
const { createMemoryRepository } = require("../src/repositories/memory-repository");
const { createPostgresRepository } = require("../src/repositories/postgres-repository");
const { logStartupFailure } = require("../src/startup-diagnostics");

const environment = { DEVICE_API_KEY: "runtime-device-".padEnd(64, "d"), ADMIN_API_KEY: "runtime-admin-".padEnd(64, "a") };
const config = readConfig(environment);
const logger = { log() {}, error() {} };

test("execução normal exige PostgreSQL e não cria repositório em memória", () => {
  assert.throws(() => createEcoflowServer({ config }), /DATABASE_URL/);
});

test("configuração normaliza UUIDs antes do bootstrap e da autorização", () => {
  const id = "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA";
  const result = readConfig({ ...environment, DEFAULT_INSTALLATION_ID: id, DEFAULT_DEVICE_ID: id });
  assert.equal(result.installationId, id.toLowerCase());
  assert.equal(result.deviceId, id.toLowerCase());
});

test("inicialização e encerramento são únicos e healthcheck consulta o repositório", async t => {
  const repository = createMemoryRepository();
  const initialize = t.mock.method(repository, "initializeDefaults");
  const close = t.mock.method(repository, "close");
  const runtime = createEcoflowServer({ config, repository, logger });
  t.after(() => runtime.close());
  assert.throws(() => runtime.startBackgroundTasks(), /Inicialize/);
  runtime.server.listen(0, "127.0.0.1");
  await once(runtime.server, "listening");
  const base = `http://127.0.0.1:${runtime.server.address().port}`;
  assert.equal((await fetch(base + "/api/health")).status, 503);
  await Promise.all([runtime.initialize(), runtime.initialize()]);
  assert.equal(initialize.mock.callCount(), 1);
  assert.equal((await fetch(base + "/api/health")).status, 200);
  const lookup = t.mock.method(repository, "getInstallation", async () => {
    throw Object.assign(new Error("detalhe privado"), { statusCode: 503 });
  });
  const failed = await fetch(base + "/api/health");
  assert.equal(failed.status, 503);
  assert.doesNotMatch(await failed.text(), /privado/);
  lookup.mock.restore();
  assert.equal((await fetch(base + "/api/health")).status, 200);
  await Promise.all([runtime.close(), runtime.close()]);
  assert.equal(close.mock.callCount(), 1);
  assert.equal(runtime.server.listening, false);
  await assert.rejects(runtime.initialize(), /encerrado/);
});

test("falha de bootstrap não habilita rotas nem tarefas e libera recursos", async t => {
  const repository = createMemoryRepository();
  t.mock.method(repository, "initializeDefaults", async () => { throw new Error("Banco indisponível"); });
  const close = t.mock.method(repository, "close");
  const runtime = createEcoflowServer({ config, repository, logger });
  t.after(() => runtime.close());
  await assert.rejects(runtime.initialize(), /indisponível/);
  assert.equal(runtime.server.listening, false);
  assert.throws(() => runtime.startBackgroundTasks(), /Inicialize/);
  await runtime.close();
  assert.equal(close.mock.callCount(), 1);
});

test("adapter PostgreSQL sinaliza 503 seguro nas leituras e na aquisição de conexão", async () => {
  const fail = async () => { throw Object.assign(new Error("postgres://privado:segredo@host/banco"), { code: "ECONNREFUSED" }); };
  const repository = createPostgresRepository({ query: fail, connect: fail });
  for (const operation of [() => repository.getInstallation(config.installationId),
    () => repository.listDevices(config.installationId), () => repository.listMeasurements(config.installationId),
    () => repository.listMaintenances(config.installationId), () => repository.findDeviceByCredentialHash("a".repeat(64)),
    () => repository.saveTelemetry({}), () => repository.initializeDefaults(config)]) {
    await assert.rejects(operation(), error => {
      assert.equal(error.statusCode, 503);
      assert.doesNotMatch(error.message, /privado|segredo|host/);
      return true;
    });
  }
});

test("diagnóstico preserva a operação e o erro original mesmo quando o rollback falha", async () => {
  const logs = [];
  const rollbackError = Object.assign(new Error("host-interno segredo"), { code: "ECONNRESET" });
  let discarded;
  const repository = createPostgresRepository({ async connect() {
    return {
      async query(sql) {
        if (sql === "BEGIN") return;
        if (sql === "ROLLBACK") throw rollbackError;
        throw Object.assign(new Error("segredo"), { code: "42501", detail: "credencial privada" });
      },
      release(error) { discarded = error; },
    };
  } });
  await assert.rejects(repository.initializeDefaults(config), error => {
    logStartupFailure({ error: line => logs.push(line) }, "bootstrap", error);
    return error.statusCode === 503;
  });
  assert.equal(discarded, rollbackError);
  assert.deepEqual(logs, ["[Inicialização] etapa=bootstrap operacao=insert_installation codigo=42501 rollback=ECONNRESET"]);
});

test("diagnóstico descarta mensagem, campos e códigos desconhecidos de erros externos", () => {
  const logs = [];
  const untrusted = Object.assign(new Error("postgresql://credencial-privada"), {
    code: "TOKEN_SUPER_SECRETO", operation: "credencial-privada", detail: "credencial-privada",
  });
  logStartupFailure({ error: line => logs.push(line) }, "bootstrap", untrusted);
  assert.deepEqual(logs, ["[Inicialização] etapa=bootstrap codigo=UNKNOWN"]);
});

test("entrypoint do Render identifica a variável inválida sem registrar seu valor", async t => {
  const base = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...environment, RENDER: "true" };
  for (const [overrides, diagnostic] of [
    [{ ALLOWED_ORIGINS: "https://origem-privada.example/" }, "etapa=config variavel=ALLOWED_ORIGINS codigo=CONFIG_INVALID"],
    [{ ALLOWED_ORIGINS: "https://origem-privada.example", DEFAULT_DEVICE_ID: "00000000-0000-4000-8000-000000000003" },
      "etapa=config variavel=DEFAULT_DEVICE_ID codigo=CONFIG_RESERVED_ID"],
    [{ ALLOWED_ORIGINS: "https://origem-privada.example", DATABASE_URL: "postgres://user:senha-privada@localhost/db" },
      "etapa=setup variavel=DATABASE_SSL codigo=CONFIG_TLS_REQUIRED"],
  ]) {
    const child = spawn(process.execPath, [path.resolve(__dirname, "../server.js")], {
      env: { ...base, ...overrides }, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
    });
    t.after(() => { if (child.exitCode === null) child.kill(); });
    let output = "";
    child.stderr.on("data", chunk => { output += chunk; });
    const [code] = await once(child, "close");
    assert.equal(code, 1);
    assert.equal(output.trim(), "[Inicialização] " + diagnostic);
  }
});

test("entrypoint termina com erro seguro quando PostgreSQL não responde ao protocolo", { timeout: 15000 }, async t => {
  // Servidor TCP local sem protocolo PostgreSQL: não depende de um banco real.
  const connections = new Set();
  const blackhole = net.createServer(socket => {
    connections.add(socket);
    socket.on("close", () => connections.delete(socket));
  });
  blackhole.listen(0, "127.0.0.1");
  await once(blackhole, "listening");
  t.after(async () => {
    for (const socket of connections) socket.destroy();
    await new Promise(resolve => blackhole.close(resolve));
  });
  const child = spawn(process.execPath, [path.resolve(__dirname, "../server.js")], {
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...environment,
      DATABASE_URL: `postgresql://synthetic:private-password@127.0.0.1:${blackhole.address().port}/ecoflow_test`,
      DATABASE_SSL: "false" }, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => { if (child.exitCode === null) child.kill(); });
  let output = "";
  child.stdout.on("data", chunk => { output += chunk; });
  child.stderr.on("data", chunk => { output += chunk; });
  const [code] = await once(child, "exit");
  assert.equal(code, 1);
  assert.match(output, /etapa=bootstrap operacao=connect codigo=PG_CONNECTION_TIMEOUT/);
  assert.doesNotMatch(output, /private-password|postgresql:\/\/|etapa 2 em/);
});

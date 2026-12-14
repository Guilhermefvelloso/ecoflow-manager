const express = require("express");
const cors = require("cors");
const http = require("node:http");
const { Server } = require("socket.io");
const { loadEnvironment, readConfig } = require("./src/config");
const { createDatabasePool } = require("./src/database/pool");
const { createPostgresRepository } = require("./src/repositories/postgres-repository");
const { createMonitoring } = require("./src/services/monitoring");
const { createWeatherClient } = require("./src/services/weather-client");
const { registerApiRoutes } = require("./src/routes/api");
const { asyncRoute, httpError, errorHandler } = require("./src/middlewares/errors");
const { logStartupFailure } = require("./src/startup-diagnostics");

// Importar não abre portas, consulta APIs ou inicia timers. Memória somente por
// injeção explícita nos testes; a execução normal exige PostgreSQL.
function createEcoflowServer({ config = readConfig(), repository,
  weatherClient, logger = console } = {}) {
  if (!repository) {
    const pool = createDatabasePool(config);
    pool.on("error", () => logger.error("[PostgreSQL] Conexão ociosa interrompida."));
    repository = createPostgresRepository(pool);
  }
  weatherClient ??= createWeatherClient({ repository, logger });
  const app = express();
  const server = http.createServer(app);
  const originAllowed = origin => !origin || config.allowedOrigins.includes(origin);
  const io = new Server(server, {
    cors: { origin: config.allowedOrigins, methods: ["GET", "POST"] },
    allowRequest: (req, callback) => callback(null, originAllowed(req.headers.origin)),
  });
  const room = `installation:${config.installationId}`;
  const monitoring = createMonitoring({ repository, config, weatherClient, logger,
    hasSubscribers: () => io.of("/").sockets.size > 0,
    publish: snapshot => io.to(room).emit("atualizacao", snapshot) });
  let ready = false;
  let initializing;
  let closing;

  app.disable("x-powered-by");
  app.set("query parser", "simple");
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    if (!originAllowed(req.get("origin"))) return res.status(403).json({ erro: "Origem não autorizada." });
    next();
  });
  app.use(cors({ origin: config.allowedOrigins, methods: ["GET", "POST", "PUT", "DELETE"],
    allowedHeaders: ["Content-Type", "X-API-Key", "X-Admin-Key", "X-Installation-Session", "X-Simulation-Password"],
    exposedHeaders: ["X-Weather-Stale", "X-Weather-Fetched-At", "X-Weather-Next-At", "X-Weather-Retry-At", "Retry-After"] }));
  app.use((req, res, next) => ready ? next() : next(httpError(503, "Persistência indisponível. Tente novamente.")));
  app.get("/healthz", (req, res) => res.json({ status: "ok" }));
  app.get("/api/health", asyncRoute(async (req, res) => {
    if (!await repository.getInstallation(config.installationId)) throw httpError(503, "Persistência indisponível. Tente novamente.");
    res.json({ status: "ok" });
  }));
  registerApiRoutes({ app, config, repository, monitoring, weatherClient });
  app.use((req, res) => res.status(404).json({ erro: "Rota não encontrada." }));
  app.use(errorHandler);

  io.use((socket, next) => next(ready ? undefined : new Error("Serviço indisponível.")));
  io.on("connection", socket => {
    // Serializa a primeira leitura com ingestões para não enviar snapshot antigo
    // após um evento novo. A sala é fixa: não confia em instalação do cliente.
    void monitoring.sendSnapshot(async snapshot => {
      if (!socket.connected) return;
      await socket.join(room);
      socket.emit("atualizacao", snapshot);
    }).catch(() => {
      logger.error("[Tempo real] Não foi possível consultar os dados da instalação.");
      socket.disconnect(true);
    });
  });

  function initialize() {
    if (closing) return Promise.reject(new Error("Servidor encerrado."));
    if (!initializing) initializing = repository.initializeDefaults(config).then(() => { ready = true; });
    return initializing;
  }
  function startBackgroundTasks() {
    if (!ready || closing) throw new Error("Inicialize o servidor antes de iniciar tarefas.");
    monitoring.startBackgroundTasks();
  }
  function close() {
    if (!closing) closing = (async () => {
      ready = false;
      if (initializing) await initializing.catch(() => {});
      ready = false;
      await new Promise(resolve => io.close(resolve));
      await monitoring.stop();
      await repository.close();
    })();
    return closing;
  }
  server.on("close", () => { void monitoring.stop(); });
  return { app, server, io, initialize, close, startBackgroundTasks, refreshMeteorology: monitoring.refreshWeather,
    getMode: () => monitoring.currentSource() === "real" ? "real" : "simulado" };
}

async function main() {
  let runtime;
  let stage = "environment";
  try {
    loadEnvironment();
    stage = "config";
    const config = readConfig();
    stage = "setup";
    runtime = createEcoflowServer({ config });
    stage = "bootstrap";
    await runtime.initialize();
    stage = "listen";
    await new Promise((resolve, reject) => {
      runtime.server.once("error", reject);
      runtime.server.listen({ port: config.port, host: config.host }, () => {
        runtime.server.off("error", reject);
        resolve();
      });
    });
    stage = "background_tasks";
    runtime.startBackgroundTasks();
    console.log("EcoFlow Manager 4.0 em escuta na porta " + config.port);
    for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => {
      void runtime.close().catch(() => {
        console.error("[Encerramento] Não foi possível encerrar todos os recursos.");
        process.exitCode = 1;
      });
    });
  } catch (error) {
    logStartupFailure(console, stage, error);
    if (runtime) await runtime.close().catch(() => {});
    process.exitCode = 1;
  }
}

if (require.main === module) void main();
module.exports = { createEcoflowServer };

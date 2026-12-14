const express = require("express");
const { requireKey, requireJson, validScenario } = require("../middlewares/security");
const { deviceAuthentication } = require("../middlewares/device-auth");
const { requireSimulationPassword } = require("../middlewares/simulation-auth");
const { installationAdmin } = require("../middlewares/installation-admin");
const { requestLimit, weatherConcurrency } = require("../middlewares/public-weather");
const { asyncRoute, httpError } = require("../middlewares/errors");
const { simulationReading } = require("../services/simulation");
const validation = require("../validation/requests");

function publicDevice(device) {
  const { id, installationId, name, kind, source, active, createdAt } = device;
  return { id, installationId, name, kind, source, active, createdAt };
}

function registerApiRoutes({ app, config, repository, monitoring, weatherClient }) {
  const jsonBody = express.json({ limit: "8kb", strict: true, inflate: false });
  const adminOnly = requireKey("x-admin-key", config.adminApiKey);
  const installationAccess = installationAdmin(adminOnly);
  const publicLimit = requestLimit({ perOrigin: 45, total: 120 });
  const publicWeather = weatherConcurrency();
  const publicSearch = { reason: "public_search" };
  const simulationOnly = requireSimulationPassword(config.simulationPasswordDigest);
  const deviceOnly = deviceAuthentication(repository);
  const defaultInstallation = validation.uuid(config.installationId);

  // O esquema suporta outras instalações; a API pública desta etapa expõe apenas
  // a instalação configurada, até existir autorização de contas por instalação.
  function select(req, extra = [], { source = true, fallbackSource } = {}) {
    const allowed = ["installation_id", ...(source ? ["source"] : []), ...extra];
    if (Object.keys(req.query).some(key => !allowed.includes(key))) {
      throw httpError(400, "Parâmetro de consulta não permitido.");
    }
    if (req.query.installation_id !== undefined) validation.uuid(req.query.installation_id);
    if (req.query.source !== undefined && (typeof req.query.source !== "string" || !validation.SOURCES.has(req.query.source))) {
      throw httpError(400, "Origem inválida.");
    }
    const selected = validation.selection(req, config,
      fallbackSource ? { currentSource: () => fallbackSource } : monitoring, extra);
    if (selected.installationId !== defaultInstallation) throw httpError(403, "Instalação não autorizada.");
    return selected;
  }

  app.get("/api/instalacoes", asyncRoute(async (req, res) => {
    const { installationId } = select(req, [], { source: false });
    const installation = await repository.getInstallation(installationId);
    if (!installation) throw httpError(404, "Instalação não encontrada.");
    res.json({ data: [installation] });
  }));
  app.post("/api/admin/instalacao/sessao", requestLimit({ perOrigin: 12, total: 36 }), adminOnly, installationAccess.open);
  app.delete("/api/admin/instalacao/sessao", installationAccess.close);
  app.put("/api/instalacoes", installationAccess.authorize, requireJson, jsonBody, asyncRoute(async (req, res) => {
    const { installationId } = select(req, [], { source: false });
    res.json({ data: [await monitoring.updateInstallation(installationId, validation.installationSettings(req.body))] });
  }));

  app.get("/api/dados", asyncRoute(async (req, res) => {
    const { installationId, source } = select(req);
    res.json(await monitoring.snapshot(installationId, source));
  }));

  app.post("/api/dados", deviceOnly, requireJson, jsonBody, asyncRoute(async (req, res) => {
    const { installationId } = select(req, [], { source: false });
    const body = validation.ingestion(req.body);
    if (req.device.installationId !== installationId
      || (body.device_id !== undefined && validation.uuid(body.device_id) !== req.device.id)) {
      throw httpError(403, "Dispositivo não autorizado para esta medição.");
    }
    const { measurement, created } = await monitoring.ingest(req.device, body);
    res.json({ status: "ok", modo: "real", created, measurementId: measurement.id });
  }));

  // Cálculo puro, separado dos comandos autenticados e da cota meteorológica.
  app.post("/api/simulacao/previa", requestLimit({ perOrigin: 90, total: 360 }), requireJson, jsonBody, (req, res) => {
    const { cenario, hora, installedPowerW } = validation.record(req.body, ["cenario", "hora", "installedPowerW"]);
    if (Object.keys(req.query).length || !hora || cenario === "reset" || !validScenario({ cenario, hora })) {
      throw httpError(400, "Informe um cenário e um horário válidos.");
    }
    const power = validation.number(installedPowerW, Number.MIN_VALUE, 1e9);
    res.json({ source: "simulated", temporary: true, ...simulationReading(power, cenario, hora) });
  });

  app.post("/api/modo-simulado", simulationOnly, asyncRoute(async (req, res) => {
    select(req, [], { source: false });
    await monitoring.enableSimulation();
    res.json({ status: "ok", modo: "simulado" });
  }));

  app.post("/api/simular", simulationOnly, requireJson, jsonBody, asyncRoute(async (req, res) => {
    select(req, [], { source: false });
    if (!validScenario(req.body)) throw httpError(400, "Cenário de simulação inválido.");
    if (req.body.cenario !== "reset" && !req.body.hora) throw httpError(400, "Informe o horário do cenário.");
    await monitoring.simulate(req.body.cenario, req.body.hora);
    res.json({ status: "ok", cenario: req.body.cenario });
  }));

  app.post("/api/encerrar-simulacao", simulationOnly, asyncRoute(async (req,res) => {
    select(req, [], {source:false});
    await monitoring.endSimulation();
    res.json({modo:"real"});
  }));

  for (const [route, field] of [["clima", "clima"], ["previsao", "previsao"]]) {
    app.get(`/api/${route}`, asyncRoute(async (req, res) => {
      const { installationId } = select(req, [], { source: false });
      const result = await monitoring.weather(installationId, field === "previsao");
      const status = field === "previsao" ? result.previsao_meteorologia : result.meteorologia;
      res.set("X-Weather-Stale", String(status.stale));
      if (status.fetchedAt) res.set("X-Weather-Fetched-At", status.fetchedAt);
      res.set("X-Weather-Next-At", status.nextScheduledAt);
      if (status.retryAt) res.set("X-Weather-Retry-At", status.retryAt);
      res.json(result[field]);
    }));
  }

  for (const [route, field] of [["historico", "historico_hoje"], ["alertas", "alertas"],
    ["historico-alertas", "historico_alertas"], ["heatmap", "heatmap"]]) {
    app.get(`/api/${route}`, asyncRoute(async (req, res) => {
      const { installationId, source } = select(req);
      const snapshot = await monitoring.snapshot(installationId, source);
      res.json(snapshot[field]);
    }));
  }

  app.get("/api/estimativas", asyncRoute(async (req,res) => {
    const {installationId}=select(req,[],{source:false});
    res.json(await monitoring.solar(installationId));
  }));

  app.post("/api/estimativas/personalizadas", publicLimit, requireJson, jsonBody, asyncRoute(publicWeather(async (req, res) => {
    const { installationId } = select(req, [], { source: false });
    const input = validation.installationSettings(req.body, { temporary: true });
    res.json(await monitoring.visitor(installationId, input));
  })));

  app.get("/api/admin/meteorologia", adminOnly, asyncRoute(async (req, res) => {
    const { installationId } = select(req, [], { source: false });
    const now = Date.now();
    const since = new Date(Math.floor(now / 60000) * 60000 - 86400000).toISOString();
    const [categories, { jobs, block }, geocodingBlock] = await Promise.all([
      repository.weatherRequestSummary(since), monitoring.weatherState(installationId),
      repository.loadWeatherBackoff("geocoding-api.open-meteo.com"),
    ]);
    const totals = { requests: 0, errors: 0, rateLimited: 0, cacheHits: 0, deduplicated: 0, deferred: 0, estimatedUnits: 0 };
    for (const { category, total, estimatedUnits } of categories) {
      if (category.startsWith("http_")) totals.requests += total;
      if (category === "http_error" || category === "http_429") totals.errors += total;
      if (category === "http_429") totals.rateLimited += total;
      if (category.endsWith("_cache")) totals.cacheHits += total;
      if (category.endsWith("_deduplicated")) totals.deduplicated += total;
      if (category.endsWith("_backoff")) totals.deferred += total;
      totals.estimatedUnits += estimatedUnits;
    }
    const providerBackoff = { forecast: block?.retryAt ?? null, geocoding: geocodingBlock?.retryAt ?? null };
    const attempts = Object.fromEntries(["climate", "forecast", "solar", "history", "extra"].map(job => {
      const row = jobs[job];
      const values = [row?.retryAt, row?.leaseUntil, job === "extra" ? null : providerBackoff.forecast]
        .filter(value => Date.parse(value) > now).sort();
      return [job, values.at(-1) ?? null];
    }));
    res.json({ since, totals, categories, providerBackoff, nextAllowedAt: attempts });
  }));

  app.get("/api/medicoes", asyncRoute(async (req, res) => {
    const { installationId, source } = select(req, ["device_id", "from", "to", "limit", "offset"], { fallbackSource: "real" });
    const options = validation.historyOptions(req.query, source);
    const data = await repository.listMeasurements(installationId, options);
    const site=await repository.getInstallation(installationId);
    res.json({ data, installationId, timezone:site.timezone, installationName:site.name, source, limit: options.limit, offset: options.offset });
  }));

  app.get("/api/dispositivos", asyncRoute(async (req, res) => {
    const { installationId } = select(req);
    const data = await repository.listDevices(installationId,
      req.query.source === undefined ? {} : { source: req.query.source });
    const site = await repository.getInstallation(installationId);
    res.json({ data: data.map(publicDevice), installationId, timezone:site.timezone });
  }));

  app.get("/api/manutencoes", asyncRoute(async (req, res) => {
    const { installationId } = select(req, ["limit", "offset"], { source: false });
    const { limit, offset } = validation.historyOptions(req.query, "real");
    const data = await repository.listMaintenances(installationId, { limit, offset });
    res.json({ data, installationId, limit, offset });
  }));

  app.post("/api/manutencoes", adminOnly, requireJson, jsonBody, asyncRoute(async (req, res) => {
    const { installationId } = select(req, [], { source: false });
    const maintenance = validation.maintenance(req.body, installationId);
    res.status(201).json(await repository.createMaintenance(maintenance));
  }));

  app.put("/api/manutencoes/:id", adminOnly, requireJson, jsonBody, asyncRoute(async(req,res)=>{
    const {installationId}=select(req,[],{source:false});
    const item=await repository.updateMaintenance(validation.uuid(req.params.id),validation.maintenance(req.body,installationId));
    if (!item) throw httpError(404,"Manutenção não encontrada.");
    res.json(item);
  }));
  app.delete("/api/manutencoes/:id", adminOnly, asyncRoute(async(req,res)=>{
    const {installationId}=select(req,[],{source:false});
    const result=await repository.deleteMaintenance(validation.uuid(req.params.id),installationId);
    if (!result) throw httpError(404,"Manutenção não encontrada.");
    res.json({id:result.id});
  }));

  // Consulta local à requisição: não altera instalação, modo ou eventos.
  app.get("/api/buscar-cidade/:nome", publicLimit, asyncRoute(publicWeather(async (req, res) => {
    const nome = req.params.nome.trim().replace(/\s+/g, " ");
    if (nome.length < 2 || nome.length > 120 || /[\x00-\x1f\x7f<>]/.test(nome)) {
      throw httpError(400, "Informe uma cidade entre 2 e 120 caracteres válidos.");
    }
    const queryKeys = Object.keys(req.query);
    if (req.query.sugestoes === "1" && queryKeys.length === 1) {
      if (nome.length < 3) throw httpError(400, "Informe pelo menos três caracteres.");
      return res.json({ data: await weatherClient.findCities(nome, 5, publicSearch) });
    }
    if (queryKeys.some(key => !["lat", "lon"].includes(key))) throw httpError(400, "Parâmetro de consulta não permitido.");
    let local;
    if (queryKeys.includes("lat") || queryKeys.includes("lon")) {
      const { lat, lon } = req.query;
      const decimal = /^-?(?:\d+(?:\.\d+)?|\.\d+)$/;
      if (typeof lat !== "string" || typeof lon !== "string" || !decimal.test(lat) || !decimal.test(lon)
        || !Number.isFinite(Number(lat)) || !Number.isFinite(Number(lon))
        || Math.abs(Number(lat)) > 90 || Math.abs(Number(lon)) > 180) {
        throw httpError(400, "Latitude e longitude inválidas.");
      }
      local = { cidade: nome, lat: Number(lat), lon: Number(lon) };
    }
    if (!local) local = await weatherClient.findCity(nome, publicSearch);
    const site = await repository.getInstallation(config.installationId);
    const result = await weatherClient.getWeather({ ...local, timezone:"auto" }, publicSearch);
    if (weatherClient.getSolar) {
      try {
        const projection={...site,latitude:local.lat,longitude:local.lon,timezone:result.timezone || site.timezone};
        result.solar=require("../services/solar").summarize(await weatherClient.getSolar(projection,1,publicSearch),projection);
      } catch { result.solar=null; }
    }
    res.json({ ...local, timezone:site.timezone, ...result });
  })));
}

module.exports = { registerApiRoutes };

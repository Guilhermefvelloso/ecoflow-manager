const express = require("express");
const { requireKey, requireJson, validScenario } = require("../middlewares/security");
const { deviceAuthentication } = require("../middlewares/device-auth");
const { requireSimulationPassword } = require("../middlewares/simulation-auth");
const { asyncRoute, httpError } = require("../middlewares/errors");
const validation = require("../validation/requests");

function publicDevice(device) {
  const { id, installationId, name, kind, source, active, createdAt } = device;
  return { id, installationId, name, kind, source, active, createdAt };
}

function registerApiRoutes({ app, config, repository, monitoring, weatherClient }) {
  const jsonBody = express.json({ limit: "8kb", strict: true, inflate: false });
  const adminOnly = requireKey("x-admin-key", config.adminApiKey);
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

  app.post("/api/modo-simulado", simulationOnly, asyncRoute(async (req, res) => {
    select(req, [], { source: false });
    await monitoring.enableSimulation();
    res.json({ status: "ok", modo: "simulado" });
  }));

  app.post("/api/simular", simulationOnly, requireJson, jsonBody, asyncRoute(async (req, res) => {
    select(req, [], { source: false });
    if (!validScenario(req.body)) throw httpError(400, "Cenário de simulação inválido.");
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
  app.get("/api/buscar-cidade/:nome", asyncRoute(async (req, res) => {
    const nome = req.params.nome.trim();
    if (nome.length < 2 || nome.length > 120 || /[\x00-\x1f\x7f<>]/.test(nome)) {
      throw httpError(400, "Informe uma cidade entre 2 e 120 caracteres válidos.");
    }
    const queryKeys = Object.keys(req.query);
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
    if (!local) local = await weatherClient.findCity(nome);
    const site = await repository.getInstallation(config.installationId);
    const result = await weatherClient.getWeather({ ...local, timezone:"auto" });
    if (weatherClient.getSolar) {
      try {
        const projection={...site,latitude:local.lat,longitude:local.lon,timezone:result.timezone || site.timezone};
        result.solar=require("../services/solar").summarize(await weatherClient.getSolar(projection,1),projection);
      } catch { result.solar=null; }
    }
    res.json({ ...local, timezone:site.timezone, ...result });
  }));
}

module.exports = { registerApiRoutes };

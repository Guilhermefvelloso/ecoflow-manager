const { DEFAULT_DEMO_DEVICE_ID } = require("../repositories/shared");
const { model, summarize, bounds, HOUR } = require("./solar");
const { httpError } = require("../middlewares/errors");

// Estado transitório contém somente seleção e clima. Medições vêm do repositório.
function createMonitoring({ repository, config, weatherClient, publish, hasSubscribers = () => true, logger = console }) {
  const faultMessage="Falha simulada no gerador agregado de demonstração";
  let source = config.defaultSource;
  let simulatedTime = null;
  let scenario = "reset";
  let weatherData = { clima: null, previsao: [] };
  let solarPending, solarCache;
  let nextSolarRefresh = 0;
  let dailyEstimates = new Map();

  async function refreshSolar(id) {
    const site = await installation(id);
    const stored = await repository.latestSolar(id);
    const expected = model(site);
    const saved = stored[0];
    const compatible = saved && Object.keys(expected).every(key => saved.assumptions[key] === expected[key]);
    const expires = Date.parse(saved?.generatedAt) + HOUR;
    if (compatible && Date.now() < expires) {
      nextSolarRefresh = expires;
      return { rows: stored, site, stale: false };
    }
    let rows;
    try {
      rows = await weatherClient.getSolar(site);
      if (!rows.length) throw new Error("Sem irradiância");
    } catch {
      nextSolarRefresh = Date.now() + 60000;
      return { rows: compatible ? stored : [], site, stale: true };
    }
    // Uma falha na gravação precisa chegar ao cliente. Somente o provedor admite dados antigos.
    await repository.saveSolar(id, rows);
    nextSolarRefresh = Date.now() + HOUR;
    return { rows, site, stale: false };
  }

  async function solar(id) {
    if (!solarPending && Date.now() >= nextSolarRefresh) {
      solarPending = refreshSolar(id).then(value => { solarCache = value; })
        .finally(() => { solarPending = null; });
    }
    await solarPending;
    const { rows, site, stale } = solarCache;
    const result = summarize(rows, site);
    dailyEstimates = new Map(result.days.map(d => [d.date.slice(8) + "/" + d.date.slice(5,7), d.energyKWh]));
    return { ...result, generatedAt: rows[0]?.generatedAt || null, stale };
  }
  let timers = [];
  let pending = Promise.resolve();
  let weatherPending = null;
  let weatherAttempt = 0;
  let weatherUpdated = 0;
  let simulationPending = false;
  let stopped = false;

  // Serializa alterações locais para não publicar um estado anterior após outro novo.
  function exclusive(action) {
    const result = pending.then(action);
    pending = result.catch(() => {});
    return result;
  }
  async function installation(id) {
    const item = await repository.getInstallation(id);
    if (!item) throw httpError(404, "Instalação não encontrada.");
    return item;
  }
  const energyCache=new Map();
  async function totals(site,m) {
    if (!m) return {};
    const key=[site.id,m.deviceId,m.source].join("/");
    const now=Date.now(), cached=energyCache.get(key);
    const {day,first,today,month}=bounds(site.timezone,now);
    if(cached && now-cached.time<30000 && day(cached.time)===today && (cached.day.kWh!==null || cached.lastId===m.id)) return cached;
    const [daily,monthly]=await Promise.all([today,month].map(date=>repository.integratedEnergy(site.id,m.deviceId,m.source,first(date),now)));
    const value={time:now, lastId:m.id, day:daily, month:monthly}; energyCache.set(key,value); return value;
  }
  const currentSource = () => source;
  function demoWeather(base, selectedScenario = scenario) {
    const clima = base.clima ? { ...base.clima } : null;
    if (clima && ["nublado", "ceu_limpo"].includes(selectedScenario)) {
      Object.assign(clima, selectedScenario === "nublado"
        ? { nebulosidade: 90, fator_geracao: 0.25, descricao: "Nublado (simulado)" }
        : { nebulosidade: 5, fator_geracao: 1, descricao: "Céu limpo (simulado)" });
    }
    return { clima, previsao: base.previsao };
  }
  function weatherWithEstimates(base) {
    return { ...base, previsao: base.previsao.map(p => dailyEstimates.has(p.data)
      ? { ...p, geracao_est: dailyEstimates.get(p.data), geracao_origem: "estimated" } : p) };
  }
  async function ensureWeather() {
    if (Date.now() - weatherUpdated >= 600000 && Date.now() - weatherAttempt >= 30000) await refreshWeather();
    else if (weatherPending) await weatherPending;
  }
  async function weather(id, includeEstimates = false) {
    await installation(id);
    await ensureWeather();
    if (includeEstimates && weatherClient.getSolar && weatherData.previsao.length) await solar(id);
    return structuredClone(weatherWithEstimates(weatherData));
  }
  async function fetchWeather() {
    const site = await installation(config.installationId);
    return weatherClient.getWeather({ lat: site.latitude, lon: site.longitude, cidade: site.name, timezone:site.timezone });
  }
  async function refreshWeather() {
    if (weatherPending) return weatherPending;
    weatherAttempt = Date.now();
    weatherPending = fetchWeather().then(result => exclusive(async () => {
      if (stopped) return;
      weatherData = result;
      weatherUpdated = Date.now();
      await broadcast(source);
    })).catch(() => logger.error("[Clima] Não foi possível atualizar o clima da instalação."))
      .finally(() => { weatherPending = null; });
    return weatherPending;
  }
  const publicAlert = item => ({
    id: item.id, device_id: item.deviceId, origem: item.source,
    tipo: item.severity === "error" ? "erro" : item.severity === "info" ? "ok" : "warn",
    msg: item.message, timestamp: item.createdAt, status: item.status,
    hora: item.createdAt,
  });
  function selectMeasurement(devices, latest, selectedSource) {
    const preferredId = selectedSource === "real" ? config.deviceId
      : selectedSource === "simulated" ? DEFAULT_DEMO_DEVICE_ID : null;
    const preferred = latest.find(item => item.deviceId === preferredId);
    if (preferred) return preferred;
    // Sem topologia não se soma um medidor agregado aos submedidores.
    const aggregateIds = new Set(devices.filter(item => item.kind === "aggregate").map(item => item.id));
    const aggregates = latest.filter(item => aggregateIds.has(item.deviceId));
    return aggregates.length === 1 ? aggregates[0] : latest.length === 1 ? latest[0] : null;
  }
  async function snapshot(id = config.installationId, selectedSource = source) {
    const site = await installation(id);
    const [devices, readings, alerts] = await Promise.all([
      repository.listDevices(id, { source: selectedSource }), repository.latestMeasurements(id, selectedSource),
      repository.listAlerts(id, { source: selectedSource, limit: 100 }),
    ]);
    const activeIds = new Set(devices.filter(item => item.active).map(item => item.id));
    const latest = readings.filter(item => activeIds.has(item.deviceId));
    const measurement = selectMeasurement(devices, latest, selectedSource);
    const relativePower = measurement ? Math.round(measurement.powerW / site.installedPowerW * 100) : null;
    const records = measurement ? await repository.listMeasurements(id, {
      source: selectedSource, deviceId: measurement.deviceId, limit: 1000,
    }) : [];
    const day = date => new Intl.DateTimeFormat("en-CA", { timeZone: site.timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(date));
    const today = day(Date.now());
    const history = records.filter(item => day(item.measuredAt) === today).reverse().map(item => ({
      timestamp: item.measuredAt, hora: new Date(item.measuredAt).toLocaleTimeString("pt-BR", { timeZone: site.timezone, hour: "2-digit", minute: "2-digit", second: "2-digit" }),
      real: item.powerW / 1000, estimado: null, origem: item.source, device_id: item.deviceId,
    }));
    const panels = devices.filter(item => item.kind === "panel" && item.active).map(device => {
      const reading = latest.find(item => item.deviceId === device.id);
      return { id: device.name, device_id: device.id, origem:device.source, timestamp:reading?.measuredAt ?? null,
        dados_antigos:Boolean(reading && Date.now() - Date.parse(reading.measuredAt) > 60000), potencia: reading?.powerW ?? null,
        eficiencia: null, status: !reading ? "sem_dados" : reading.temperatureC > 60 ? "alerta" : "ok" };
    });
    const energy=await totals(site,measurement);
    const baseWeather = weatherWithEstimates(weatherData);
    const climate = selectedSource === "simulated" ? demoWeather(baseWeather) : baseWeather;
    return {
      installation_id: id, instalacao_nome:site.name, simulacao:selectedSource === "simulated" ? {cenario:scenario,hora:simulatedTime} : null, device_id: measurement?.deviceId ?? null, origem: selectedSource,
      timezone: site.timezone, dados_disponiveis: Boolean(measurement),
      dados_antigos: measurement ? Date.now() - Date.parse(measurement.measuredAt) > 60000 : false,
      tensao: measurement?.voltageV ?? null, corrente: measurement?.currentA ?? null,
      potencia: measurement?.powerW ?? null, temperatura_painel: measurement?.temperatureC ?? null,
      timestamp: measurement?.measuredAt ?? null, recebido_em: measurement?.receivedAt ?? null,
      time_basis: measurement?.timeBasis ?? null, eficiencia: relativePower,
      energia_hoje:energy.day?.kWh ?? null, energia_mes:energy.month?.kWh ?? null,
      cobertura_segundos:{dia:energy.day?.seconds || 0,mes:energy.month?.seconds || 0},
      custo_kwh: site.tariffPerKwh, potencia_instalada: site.installedPowerW, investimento: site.investment,
      clima: climate.clima, ...(selectedSource === "simulated" ? { clima_observado: baseWeather.clima } : {}),
      previsao: climate.previsao, paineis: panels,
      alertas: alerts.filter(item => item.status === "active" && (item.message !== faultMessage || (source==="simulated" && scenario==="falha_painel"))).map(publicAlert),
      historico_alertas: alerts.map(publicAlert), historico_hoje: history, heatmap: [],
    };
  }
  async function broadcast(selectedSource) {
    if (config.onRender && !hasSubscribers()) return;
    // A gravação já foi confirmada: falha na atualização não transforma sucesso em erro de ingestão.
    try { await publish(await snapshot(config.installationId, selectedSource)); }
    catch { logger.error("[Tempo real] Dados gravados; não foi possível atualizar os clientes."); }
  }
  async function persist(input, alerts = []) {
    if (input.temperatureC > 60) {
      const recent = await repository.listAlerts(input.installationId, { source: input.source, limit: 100 });
      if (!recent.some(item => item.deviceId === input.deviceId && item.message.startsWith("Temperatura elevada")
        && Date.parse(input.receivedAt) - Date.parse(item.createdAt) < 300000)) {
        alerts.push({ installationId: input.installationId, deviceId: input.deviceId, source: input.source,
          severity: "warn", message: `Temperatura elevada: ${input.temperatureC} °C. Verifique o dispositivo.`, createdAt: input.receivedAt });
      }
    }
    try { return await repository.saveTelemetry(input, alerts); }
    catch (error) {
      if ([400, 409].includes(error.statusCode)) throw error;
      throw httpError(503, "Persistência indisponível. Tente novamente.");
    }
  }
  function ingest(device, body) {
    return exclusive(async () => {
      if (device.installationId !== config.installationId) throw httpError(403, "Dispositivo fora da instalação disponível.");
      if (body.device_id && body.device_id.toLowerCase() !== device.id) throw httpError(403, "Dispositivo não corresponde à credencial.");
      const now = new Date().toISOString();
      const result = await persist({ installationId: device.installationId, deviceId: device.id, source: "real",
        measuredAt: body.medido_em || now, receivedAt: now, timeBasis: body.medido_em ? "device" : "server",
        sequence: body.sequencia, voltageV: body.tensao, currentA: body.corrente, powerW: body.potencia, temperatureC: body.temperatura });
      if (result.created) {
        if(source==="simulated") { await resolveFault(); scenario="reset"; simulatedTime=null; }
        source = "real";
        await broadcast("real");
      }
      return result;
    });
  }
  async function saveSimulation(selectedScenario, time = simulatedTime, entering = false) {
    const site = await installation(config.installationId);
    const now = new Date();
    const hour = time ? Number(time.slice(0,2)) + Number(time.slice(3))/60 : Number(new Intl.DateTimeFormat("en-GB", { timeZone: site.timezone, hour: "2-digit", hourCycle: "h23" }).format(now));
    const curve = hour >= 6 && hour <= 18 ? Math.max(0, Math.sin(((hour - 6) / 12) * Math.PI)) : 0;
    const factor = selectedScenario === "nublado" ? 0.25 : selectedScenario === "falha_painel" ? 0.1 : 1;
    const powerW = Math.round(Math.min(150000, site.installedPowerW * curve * factor));
    const stamp = now.toISOString();
    return persist({ installationId: site.id, deviceId: DEFAULT_DEMO_DEVICE_ID, source: "simulated",
      measuredAt: stamp, receivedAt: stamp, timeBasis: "server", voltageV: 220,
      currentA: Math.min(100, powerW / 220), powerW, temperatureC: 30 + curve * 20 * factor }, entering && selectedScenario === "falha_painel" ? [{installationId:site.id,deviceId:DEFAULT_DEMO_DEVICE_ID,source:"simulated",severity:"error",message:faultMessage,createdAt:stamp}] : []);
  }
  function simulate(nextScenario, time = null) {
    return exclusive(async () => {
      // Consulta externa antes de qualquer alteração: reset falho preserva seleção e dados.
      const updatedWeather = nextScenario === "reset" ? await fetchWeather() : null;
      await saveSimulation(nextScenario, time, scenario!==nextScenario || source!=="simulated");
      if(nextScenario!=="falha_painel") await resolveFault();
      simulatedTime = time;
      scenario = nextScenario;
      if (updatedWeather) weatherData = updatedWeather;
      source = "simulated";
      await broadcast("simulated");
    });
  }
  function resolveFault() { return repository.resolveSimulationFault(config.installationId, DEFAULT_DEMO_DEVICE_ID, faultMessage); }
  function endSimulation() {
    return exclusive(async () => {
      await resolveFault();
      source = "real"; scenario = "reset"; simulatedTime = null;
      await broadcast(source);
    });
  }
  function enableSimulation() {
    return exclusive(async () => {
      await saveSimulation(scenario);
      source = "simulated";
      await broadcast("simulated");
    });
  }
  function tick() {
    if (simulationPending || stopped || source !== "simulated") return;
    simulationPending = true;
    void exclusive(async () => {
      if (stopped || source !== "simulated") return;
      await saveSimulation(scenario);
      await broadcast("simulated");
    }).catch(() => logger.error("[Simulação] Não foi possível persistir a amostra."))
      .finally(() => { simulationPending = false; });
  }
  function startBackgroundTasks() {
    if (timers.length || stopped) return;
    const updateWeather = () => { if (!config.onRender || hasSubscribers()) void refreshWeather(); };
    updateWeather();
    timers = [setInterval(tick, 3000), setInterval(updateWeather, 600000)];
    timers.forEach(timer => timer.unref());
  }
  async function stop() {
    stopped = true;
    timers.forEach(clearInterval);
    timers = [];
    await pending;
    if (weatherPending) await weatherPending;
    if (solarPending) await solarPending.catch(() => {});
  }
  return { currentSource, snapshot, solar, ingest, simulate, enableSimulation, endSimulation, weather, ensureWeather,
    sendSnapshot: send => exclusive(async () => send(await snapshot())),
    history: async (id, selectedSource) => (await snapshot(id, selectedSource)).historico_hoje,
    startBackgroundTasks, stop };
}

module.exports = { createMonitoring };

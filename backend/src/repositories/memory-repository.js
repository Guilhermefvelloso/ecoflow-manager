const { randomUUID } = require("node:crypto");
const sameLocation = (a, b) => a === b || JSON.stringify(JSON.parse(a).slice(0, 3)) === JSON.stringify(JSON.parse(b).slice(0, 3));
const { pagination, sourceValue, sameMeasurement, measurementInput, defaultRecords, repositoryError, validateTelemetryAlerts } = require("./shared");

// Adapter explícito para testes. A aplicação normal nunca cai neste adapter ao falhar o PostgreSQL.
function createMemoryRepository() {
  const installations = new Map();
  const devices = new Map();
  const measurements = new Map();
  const alerts = new Map();
  const solar = new Map();
  const weatherSnapshots = new Map();
  const weatherBackoff = new Map();
  const weatherJobs = new Map();
  const weatherCounts = new Map();
  const maintenances = new Map();
  const copy = value => value == null ? null : structuredClone(value);
  const text = (value, max) => typeof value === "string" && value.trim().length > 0 && value.length <= max;
  const number = (value, min, max) => typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
  const uuid = value => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
  const invalid = () => { throw repositoryError(400, "Registro inválido ou relacionamento incompatível."); };
  const conflict = () => { throw repositoryError(409, "Registro já existente."); };
  const page = (values, options) => { const { limit, offset } = pagination(options); return values.slice(offset, offset + limit).map(copy); };
  const sortDesc = (items, field) => items.sort((a, b) => b[field].localeCompare(a[field]) || b.id.localeCompare(a.id));
  const date = value => {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const d = new Date(value + "T00:00:00.000Z");
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
  };
  function relation(installationId, deviceId, source) {
    if (!installations.has(installationId)) invalid();
    if (deviceId) {
      const device = devices.get(deviceId);
      if (!device || device.installationId !== installationId || (source !== undefined && device.source !== source)) invalid();
    }
  }

  function insertMeasurement(input) {
    const item = measurementInput(input);
    if (!uuid(item.id) || !item.deviceId) invalid();
    relation(item.installationId, item.deviceId, item.source);
    const existing = [...measurements.values()].find(row => row.deviceId === item.deviceId && row.source === item.source && row.measuredAt === item.measuredAt);
    if (existing) {
      if (!sameMeasurement(existing, item)) throw repositoryError(409, "Já existe outra medição para esse dispositivo e horário.");
      return { measurement: copy(existing), created: false };
    }
    if (measurements.has(item.id)) conflict();
    measurements.set(item.id, item);
    return { measurement: copy(item), created: true };
  }

  function insertAlert(input) {
    const source = sourceValue(input.source);
    relation(input.installationId, input.deviceId, source);
    const createdAt = new Date(input.createdAt || Date.now());
    const resolvedAt = input.resolvedAt ? new Date(input.resolvedAt) : null;
    const item = { id: input.id || randomUUID(), installationId: input.installationId, deviceId: input.deviceId ?? null, source,
      severity: input.severity, message: input.message, status: input.status || "active" };
    if (!uuid(item.id) || !["warn", "error", "info"].includes(item.severity) || !text(item.message, 1000)
      || !Number.isFinite(createdAt.getTime()) || (resolvedAt && !Number.isFinite(resolvedAt.getTime()))
      || !["active", "resolved"].includes(item.status) || (item.status === "active" && resolvedAt)
      || (item.status === "resolved" && !resolvedAt) || (resolvedAt && resolvedAt < createdAt)) invalid();
    Object.assign(item, { createdAt: createdAt.toISOString(), resolvedAt: resolvedAt?.toISOString() ?? null });
    if (alerts.has(item.id)) conflict();
    alerts.set(item.id, item);
    return copy(item);
  }

  const repository = {
    async initializeDefaults(options) {
      const records = defaultRecords(options);
      if (records.device.id === records.demoDevice.id) conflict();
      // Pré-valida conflitos antes de criar metadados; mantém atomicidade do bootstrap.
      for (const expected of [records.device, records.demoDevice]) {
        const found = devices.get(expected.id);
        if (found && (found.installationId !== expected.installationId || found.source !== expected.source)) conflict();
      }
      const existingHash = [...devices.values()].find(device => device.credentialHash === records.device.credentialHash && device.id !== records.device.id);
      if (existingHash) conflict();
      if (!installations.has(records.installation.id)) await repository.createInstallation(records.installation);
      for (const item of [records.device, records.demoDevice]) if (!devices.has(item.id)) await repository.createDevice(item);
      devices.get(records.device.id).credentialHash = records.device.credentialHash;
      return copy(records);
    },
    async getInstallation(id) { return copy(installations.get(id)); },
    async updateInstallation(id, input) {
      const site = installations.get(id);
      if (!site || site.settingsRevision !== input.settingsRevision) return null;
      const next = { ...site, ...input, settingsRevision: input.settingsRevision + 1,
        installedPowerW: input.panelCount === null ? site.installedPowerW : input.panelCount * input.panelPowerWp };
      const changed = keys => keys.some(key => next[key] !== site[key]);
      const geometry = ["latitude", "longitude", "tiltDeg", "azimuthDeg"];
      const time = new Date().toISOString();
      if (changed(geometry)) next.geometryChangedAt = time;
      if (changed([...geometry, "installedPowerW", "performanceRatio"])) next.modelChangedAt = time;
      if (changed(["latitude", "longitude", "timezone"])) next.weatherChangedAt = time;
      installations.set(id, next);
      return copy(next);
    },
    async listInstallations() { return [...installations.values()].map(copy); },
    async createInstallation(input) {
      const item = { id: input.id || randomUUID(), name: input.name, timezone: input.timezone || "America/Sao_Paulo",
        latitude: input.latitude, longitude: input.longitude, installedPowerW: input.installedPowerW,
        tariffPerKwh: input.tariffPerKwh ?? 0.95, investment: input.investment ?? 0, createdAt: new Date().toISOString(),
        tiltDeg: input.tiltDeg ?? null, azimuthDeg: input.azimuthDeg ?? null, performanceRatio: input.performanceRatio ?? 0.85,
        panelCount: null, panelPowerWp: null, settingsRevision: 0 };
      if (!uuid(item.id) || !text(item.name, 120) || !text(item.timezone, 64)
        || !number(item.latitude, -90, 90) || !number(item.longitude, -180, 180)
        || !number(item.installedPowerW, Number.MIN_VALUE, 1000000000)
        || !number(item.tariffPerKwh, 0, 10000) || !number(item.investment, 0, 10000000000000)) invalid();
      if (installations.has(item.id)) conflict();
      installations.set(item.id, item);
      return copy(item);
    },
    async getDevice(id) { return copy(devices.get(id)); },
    async listDevices(installationId, { source } = {}) {
      if (source !== undefined) sourceValue(source);
      return [...devices.values()].filter(item => item.installationId === installationId && (source === undefined || item.source === source)).map(copy);
    },
    async createDevice(input) {
      relation(input.installationId);
      const item = { id: input.id || randomUUID(), installationId: input.installationId, name: input.name,
        kind: input.kind || "sensor", source: sourceValue(input.source), credentialHash: input.credentialHash ?? null,
        active: input.active ?? true, createdAt: new Date().toISOString() };
      if (!uuid(item.id) || !text(item.name, 120) || typeof item.active !== "boolean"
        || !["sensor", "inverter", "panel", "gateway", "aggregate", "forecast", "virtual"].includes(item.kind)
        || (item.credentialHash !== null && (!/^[a-f0-9]{64}$/.test(item.credentialHash) || item.source !== "real"))) invalid();
      if (devices.has(item.id) || (item.credentialHash && [...devices.values()].some(device => device.credentialHash === item.credentialHash))) conflict();
      devices.set(item.id, item);
      return copy(item);
    },
    async findDeviceByCredentialHash(hash) {
      return copy([...devices.values()].find(device => device.credentialHash === hash && device.active && device.source === "real"));
    },
    async insertMeasurement(input) { return insertMeasurement(input); },
    async saveTelemetry(input, telemetryAlerts = []) {
      const previousMeasurements = new Map(measurements);
      const previousAlerts = new Map(alerts);
      try {
        // Sem await dentro da seção: nenhum outro teste/request observa estado parcial.
        const result = insertMeasurement(input);
        if (result.created) {
          validateTelemetryAlerts(result.measurement, telemetryAlerts);
          for (const alert of telemetryAlerts) insertAlert(alert);
        }
        return result;
      } catch (error) {
        measurements.clear();
        alerts.clear();
        for (const [id, item] of previousMeasurements) measurements.set(id, item);
        for (const [id, item] of previousAlerts) alerts.set(id, item);
        throw error;
      }
    },
    async latestMeasurements(installationId, source = "real") {
      sourceValue(source);
      const latest = new Map();
      const values = sortDesc([...measurements.values()].filter(item => item.installationId === installationId && item.source === source), "measuredAt");
      for (const item of values) if (!latest.has(item.deviceId)) latest.set(item.deviceId, item);
      return [...latest.values()].map(copy);
    },
    async listMeasurements(installationId, options = {}) {
      const source = sourceValue(options.source);
      const values = [...measurements.values()].filter(item => item.installationId === installationId && item.source === source
        && (!options.deviceId || item.deviceId === options.deviceId) && (!options.from || item.measuredAt >= new Date(options.from).toISOString())
        && (!options.to || item.measuredAt <= new Date(options.to).toISOString()));
      return page(sortDesc(values, "measuredAt"), options);
    },
    async resolveSimulationFault(site,device,msg) {
      for(const a of alerts.values()) if(a.installationId===site && a.deviceId===device && a.source==="simulated" && a.message===msg && a.status==="active") Object.assign(a,{status:"resolved",resolvedAt:new Date().toISOString()});
    },
    async insertAlert(input) { return insertAlert(input); },
    async listAlerts(installationId, options = {}) {
      const source = sourceValue(options.source);
      return page(sortDesc([...alerts.values()].filter(item => item.installationId === installationId && item.source === source), "createdAt"), options);
    },
    async integratedEnergy(site,device,source,from,to) {
      const upper = Math.min(Date.now(), to + 300000);
      const rows=[...measurements.values()].filter(r=>r.installationId===site && r.deviceId===device && r.source===source && Date.parse(r.measuredAt)<=upper && Date.parse(r.measuredAt)>=from-300000).sort((a,b)=>Date.parse(a.measuredAt)-Date.parse(b.measuredAt));
      return require("../services/solar").integrate(rows,from,to);
    },
    async saveSolar(id, rows, _client, preserveExisting = false) {
      const entries = solar.get(id) ?? new Map();
      for (const row of rows) {
        const key = row.kind + "/" + row.endAt;
        if (!(preserveExisting && entries.has(key)) && !(entries.get(key)?.generatedAt >= row.generatedAt)) entries.set(key, copy(row));
      }
      solar.set(id, entries);
    },
    async latestSolar(id, geometry = null) {
      const rows = [...(solar.get(id)?.values() ?? [])].filter(row => geometry === null ||
        (row.kind === "forecast" && Object.entries(geometry).every(([key, value]) => row.assumptions[key] === value)));
      const forecasts = rows.filter(row => row.kind === "forecast");
      const latest = (forecasts.length ? forecasts : rows).reduce((time, row) => row.generatedAt > time ? row.generatedAt : time, "");
      return copy(rows.filter(row => row.generatedAt === latest).sort((a, b) => a.endAt.localeCompare(b.endAt)));
    },
    async solarHistory(id, assumptions, from) {
      return copy([...(solar.get(id)?.values() ?? [])].filter(row => row.kind === "historical" && row.endAt > from &&
        (assumptions === null || Object.entries(assumptions).every(([key, value]) => row.assumptions[key] === value))));
    },
    async loadWeather(id, locationKey) {
      const entry = weatherSnapshots.get(id);
      return entry && sameLocation(entry.locationKey, locationKey) ? copy(entry) : null;
    },
    async saveWeather(id, locationKey, snapshot) {
      if (!(weatherSnapshots.get(id)?.fetchedAt >= snapshot.fetchedAt)) {
        weatherSnapshots.set(id, { locationKey, ...copy(snapshot) });
      }
    },
    async loadWeatherBackoff(host) { return copy(weatherBackoff.get(host)); },
    async loadWeatherJobs(id, keys, includeSolar = true) {
      const entries = [...weatherJobs.values()].filter(row => row.id === id && [keys].flat().includes(row.key));
      return copy(entries.map(row => row.job !== "solar" ? row : {
        ...row, validThrough: row.payload?.at(-1)?.[0], payload: includeSolar ? row.payload : null,
      }));
    },
    async claimWeatherJob(id, job, key, slot, now) {
      const ref = JSON.stringify([id, job, key]);
      const row = weatherJobs.get(ref) ?? { id, job, key, locationKey: JSON.parse(key), failures: 0 };
      if (row.leaseUntil > now || row.completedSlot >= slot || row.retryAt > now) return null;
      row.retryAt = null;
      row.leaseToken = randomUUID();
      row.leaseUntil = new Date(Date.parse(now) + 120000).toISOString();
      row.touchedAt = now;
      weatherJobs.set(ref, row);
      return copy(row);
    },
    async finishWeatherJob(id, job, token, result) {
      const row = [...weatherJobs.values()].find(item => item.id === id && item.job === job && item.leaseToken === token);
      if (!row) return false;
      for (const field of ["completedSlot", "fetchedAt", "payload"]) {
        if (result[field] != null) row[field] = copy(result[field]);
      }
      Object.assign(row, { retryAt: result.retryAt, failure: result.failure, failures: result.failures ?? 0, leaseToken: null, leaseUntil: null });
      return true;
    },
    async reserveExtraWeather(id, now, next) {
      const ref = JSON.stringify([id, "extra", "[]"]);
      const previous = weatherJobs.get(ref);
      const interval = Date.parse(next) - Date.parse(now);
      if (previous && Math.min(Date.parse(previous.retryAt), Date.parse(previous.touchedAt) + interval) > Date.parse(now)) return null;
      weatherJobs.set(ref, { id, job: "extra", key: "[]", retryAt: next, touchedAt: now });
      return { retryAt: next };
    },
    async pruneWeatherRegions(id, keys, before) {
      for (const [ref, row] of weatherJobs) {
        if (row.id === id && row.touchedAt < before && !keys.includes(row.key)) weatherJobs.delete(ref);
      }
    },
    async recordWeatherRequest(bucket, operation, category, units) {
      const key = JSON.stringify([bucket, operation, category]);
      const row = weatherCounts.get(key) ?? { bucket, operation, category, total: 0, estimatedUnits: 0 };
      row.total++;
      row.estimatedUnits += units;
      weatherCounts.set(key, row);
    },
    async reservePublicWeatherRequest(bucket, limit) {
      const key = JSON.stringify([bucket, "public_budget", "reservation"]);
      const row = weatherCounts.get(key) ?? { bucket, operation: "public_budget", category: "reservation", total: 0, estimatedUnits: 0 };
      if (row.total >= limit) return null;
      row.total++;
      weatherCounts.set(key, row);
      return { total: row.total };
    },
    async pruneWeatherRequests(before) {
      for (const [key, row] of weatherCounts) if (row.bucket < before) weatherCounts.delete(key);
    },
    async weatherRequestSummary(since) {
      const groups = new Map();
      for (const row of weatherCounts.values()) {
        if (row.bucket < since) continue;
        const key = JSON.stringify([row.operation, row.category]);
        const group = groups.get(key) ?? { operation: row.operation, category: row.category, total: 0, estimatedUnits: 0 };
        group.total += row.total;
        group.estimatedUnits += row.estimatedUnits;
        groups.set(key, group);
      }
      return [...groups.values()];
    },
    async saveWeatherBackoff(host, retryAt) {
      if (!(weatherBackoff.get(host)?.retryAt >= retryAt)) weatherBackoff.set(host, { retryAt });
    },
    async updateMaintenance(id,input) {
      const item=maintenances.get(id);
      if (!item || item.installationId !== input.installationId) return null;
      relation(input.installationId,input.deviceId);
      if (!text(input.description,500) || !date(input.performedAt)) invalid();
      Object.assign(item,input); return copy(item);
    },
    async deleteMaintenance(id,site) {
      if(maintenances.get(id)?.installationId !== site) return null;
      maintenances.delete(id); return {id};
    },
    async createMaintenance(input) {
      relation(input.installationId, input.deviceId);
      const item = { id: input.id || randomUUID(), installationId: input.installationId, deviceId: input.deviceId ?? null,
        description: input.description, performedAt: input.performedAt, createdAt: new Date().toISOString() };
      if (!uuid(item.id) || !text(item.description, 500) || !date(item.performedAt)) invalid();
      if (maintenances.has(item.id)) conflict();
      maintenances.set(item.id, item);
      return copy(item);
    },
    async listMaintenances(installationId, options = {}) {
      return page(sortDesc([...maintenances.values()].filter(item => item.installationId === installationId), "performedAt"), options);
    },
    async close() {},
  };
  return repository;
}

module.exports = { createMemoryRepository };

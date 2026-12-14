const { validateTelemetry } = require("../middlewares/security");
const { httpError } = require("../middlewares/errors");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SOURCES = new Set(["real", "simulated", "estimated"]);
function uuid(value) {
  if (typeof value !== "string" || !UUID.test(value)) throw httpError(400, "Identificador inválido.");
  return value.toLowerCase();
}
function record(body, fields) {
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(key => !fields.includes(key))) throw httpError(400, "Objeto ou campos inválidos.");
  return body;
}
function text(value, max = 120) {
  if (typeof value !== "string" || !value.trim() || value.length > max || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) throw httpError(400, "Texto inválido.");
  return value.trim();
}
function number(value, min, max) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) throw httpError(400, "Número fora dos limites permitidos.");
  return value;
}
function iso(value) {
  const parts = typeof value === "string"
    ? /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|[+-](\d{2}):(\d{2}))$/.exec(value)
    : null;
  const calendarDate = parts ? new Date(`${parts[1]}T00:00:00.000Z`) : null;
  // Date.parse normaliza datas como 30/02 e 24:00; a entrada deve ser válida
  // antes da conversão para UTC, inclusive quando o fuso muda o dia resultante.
  if (!parts || !Number.isFinite(calendarDate.getTime()) || calendarDate.toISOString().slice(0, 10) !== parts[1]
      || Number(parts[2]) > 23 || Number(parts[3]) > 59 || Number(parts[4]) > 59
      || (parts[5] !== undefined && (Number(parts[5]) > 23 || Number(parts[6]) > 59))
      || !Number.isFinite(Date.parse(value))) throw httpError(400, "Informe horário ISO 8601 com fuso.");
  return new Date(value).toISOString();
}
function ingestion(body) {
  record(body, ["tensao", "corrente", "potencia", "temperatura", "device_id", "medido_em", "sequencia"]);
  const values = Object.fromEntries(["tensao", "corrente", "potencia", "temperatura"].map(key => [key, body[key]]));
  if (validateTelemetry(values).length) throw httpError(400, "Telemetria inválida.");
  if (body.device_id !== undefined) uuid(body.device_id);
  if (body.medido_em !== undefined) {
    iso(body.medido_em);
    if (Date.parse(body.medido_em) > Date.now() + 300000 || Date.parse(body.medido_em) < 0) throw httpError(400, "Horário de medição inválido.");
  }
  if (body.sequencia !== undefined && (!Number.isSafeInteger(body.sequencia) || body.sequencia < 0 || body.sequencia > 2147483647)) throw httpError(400, "Sequência inválida.");
  return body;
}
function selection(req, config, monitoring, allowedExtra = []) {
  if (Object.keys(req.query).some(key => !["installation_id", "source", ...allowedExtra].includes(key))) throw httpError(400, "Parâmetro de consulta não permitido.");
  const installationId = uuid(req.params.installationId || req.query.installation_id || config.installationId);
  const source = req.query.source || monitoring.currentSource(installationId);
  if (typeof source !== "string" || !SOURCES.has(source)) throw httpError(400, "Origem inválida.");
  return { installationId, source };
}
function historyOptions(query, source) {
  const parse = (key, fallback, min, max) => {
    if (query[key] === undefined) return fallback;
    if (typeof query[key] !== "string" || !/^\d+$/.test(query[key])) throw httpError(400, "Paginação inválida.");
    return number(Number(query[key]), min, max);
  };
  const result = { source, limit: parse("limit", 100, 1, 1000), offset: parse("offset", 0, 0, 1000000) };
  if (query.from !== undefined) result.from = iso(query.from);
  if (query.to !== undefined) result.to = iso(query.to);
  if (query.device_id !== undefined) result.deviceId = uuid(query.device_id);
  if (result.from && result.to && result.from > result.to) throw httpError(400, "Intervalo invertido.");
  return result;
}
function maintenance(body, installationId) {
  record(body, ["description", "performedAt", "deviceId"]);
  const description = text(body.description, 500);
  const date = body.performedAt;
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) throw httpError(400, "Data de manutenção inválida.");
  return { installationId, description, performedAt: date,
    deviceId: body.deviceId === undefined || body.deviceId === null ? null : uuid(body.deviceId) };
}
function installationSettings(body, { temporary = false } = {}) {
  record(body, ["name", "timezone", "latitude", "longitude", "panelCount", "panelPowerWp",
    "tiltDeg", "azimuthDeg", "performanceRatio", "tariffPerKwh", "investment", ...(temporary ? [] : ["settingsRevision"])]);
  const name = text(body.name, 120);
  const timezone = text(body.timezone, 64);
  if (!/^[A-Za-z_]+(?:\/[A-Za-z0-9_+\-]+)+$|^UTC$/.test(timezone) || /[\x00-\x1f\x7f]/.test(name)) {
    throw httpError(400, "Informe um nome simples e um fuso IANA válido.");
  }
  try { new Intl.DateTimeFormat("pt-BR", { timeZone: timezone }); }
  catch { throw httpError(400, "Fuso horário inválido."); }
  const pair = (a, b, message) => {
    if ((body[a] === null) !== (body[b] === null)) throw httpError(400, message);
  };
  pair("panelCount", "panelPowerWp", "Informe a quantidade e a potência por placa juntas.");
  pair("tiltDeg", "azimuthDeg", "Informe a inclinação e o azimute juntos.");
  const whole = (value, min, max) => {
    if (!Number.isInteger(value)) throw httpError(400, "Informe um número inteiro.");
    return number(value, min, max);
  };
  return {
    name, timezone, latitude: number(body.latitude, -90, 90), longitude: number(body.longitude, -180, 180),
    panelCount: body.panelCount === null ? null : whole(body.panelCount, 1, 100000),
    panelPowerWp: body.panelPowerWp === null ? null : number(body.panelPowerWp, 1, 10000),
    tiltDeg: body.tiltDeg === null ? null : number(body.tiltDeg, 0, 90),
    azimuthDeg: body.azimuthDeg === null ? null : number(body.azimuthDeg, -180, 180),
    performanceRatio: number(body.performanceRatio, 0.0001, 1),
    tariffPerKwh: number(body.tariffPerKwh, 0, 10000),
    investment: number(body.investment, 0, 10000000000000),
    ...(temporary ? {} : { settingsRevision: whole(body.settingsRevision, 0, 2147483646) }),
  };
}
module.exports = { UUID, SOURCES, uuid, record, text, number, iso, ingestion, selection, historyOptions, maintenance, installationSettings };

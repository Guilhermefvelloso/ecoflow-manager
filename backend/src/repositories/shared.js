const { randomUUID, createHash } = require("node:crypto");

const DEFAULT_DEMO_DEVICE_ID = "00000000-0000-4000-8000-000000000003";
const SOURCES = ["real", "simulated", "estimated"];
const NUMBERS = new Set(["latitude", "longitude", "installedPowerW", "tariffPerKwh", "investment", "voltageV", "currentA", "powerW", "temperatureC", "sequence"]);

function repositoryError(statusCode, message, cause) {
  return Object.assign(new Error(message, { cause }), { statusCode });
}

function mapRow(row) {
  if (!row) return null;
  return Object.fromEntries(Object.entries(row).map(([key, value]) => {
    const name = key.replace(/_([a-z])/g, (_, char) => char.toUpperCase());
    if (value instanceof Date) {
      value = key === "performed_at"
        ? [value.getFullYear(), String(value.getMonth() + 1).padStart(2, "0"), String(value.getDate()).padStart(2, "0")].join("-")
        : value.toISOString();
    } else if (value !== null && NUMBERS.has(name)) value = Number(value);
    return [name, value];
  }));
}

function pagination(options = {}) {
  const limit = options.limit ?? 100;
  const offset = options.offset ?? 0;
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000 || !Number.isInteger(offset) || offset < 0) {
    throw repositoryError(400, "Paginação inválida.");
  }
  return { limit, offset };
}

function sourceValue(source = "real") {
  if (!SOURCES.includes(source)) throw repositoryError(400, "Origem inválida.");
  return source;
}

function sameMeasurement(a, b) {
  return ["installationId", "deviceId", "source", "measuredAt", "voltageV", "currentA", "powerW", "temperatureC", "timeBasis"]
    .every(key => a[key] === b[key]) && (a.sequence ?? null) === (b.sequence ?? null);
}

function measurementInput(input) {
  const measuredAt = new Date(input.measuredAt);
  const receivedAt = new Date(input.receivedAt ?? Date.now());
  if (!Number.isFinite(measuredAt.getTime()) || !Number.isFinite(receivedAt.getTime())) throw repositoryError(400, "Horário da medição inválido.");
  const values = { voltageV: [0, 1500], currentA: [0, 100], powerW: [0, 150000], temperatureC: [-50, 150] };
  for (const [key, [min, max]] of Object.entries(values)) {
    if (typeof input[key] !== "number" || !Number.isFinite(input[key]) || input[key] < min || input[key] > max) {
      throw repositoryError(400, "Valor de medição inválido.");
    }
  }
  if (input.sequence !== undefined && input.sequence !== null
      && (!Number.isInteger(input.sequence) || input.sequence < 0 || input.sequence > 2147483647)) throw repositoryError(400, "Sequência inválida.");
  const timeBasis = input.timeBasis ?? "server";
  if (!["server", "device"].includes(timeBasis)) throw repositoryError(400, "Origem do horário inválida.");
  return {
    id: input.id || randomUUID(), installationId: input.installationId, deviceId: input.deviceId,
    source: sourceValue(input.source), measuredAt: measuredAt.toISOString(), receivedAt: receivedAt.toISOString(),
    voltageV: input.voltageV, currentA: input.currentA, powerW: input.powerW, temperatureC: input.temperatureC,
    sequence: input.sequence ?? null,
    timeBasis,
  };
}

function defaultRecords({ installationId, deviceId, deviceApiKey }) {
  return {
    installation: { id: installationId, name: "Paracambi", timezone: "America/Sao_Paulo", latitude: -22.6078, longitude: -43.7094,
      installedPowerW: 2800, tariffPerKwh: 0.95, investment: 15000 },
    device: { id: deviceId, installationId, name: "ESP32 principal", kind: "aggregate", source: "real",
      credentialHash: createHash("sha256").update(deviceApiKey).digest("hex"), active: true },
    demoDevice: { id: DEFAULT_DEMO_DEVICE_ID, installationId, name: "Simulador de demonstração", kind: "virtual", source: "simulated", credentialHash: null, active: true },
  };
}

function validateTelemetryAlerts(measurement, alerts) {
  if (!Array.isArray(alerts) || alerts.some(alert => !alert || alert.installationId !== measurement.installationId
    || alert.deviceId !== measurement.deviceId || alert.source !== measurement.source)) {
    throw repositoryError(400, "Alertas da telemetria devem pertencer ao mesmo dispositivo, instalação e origem.");
  }
}

module.exports = { DEFAULT_DEMO_DEVICE_ID, mapRow, pagination, sourceValue, sameMeasurement, measurementInput, defaultRecords, repositoryError, validateTelemetryAlerts };

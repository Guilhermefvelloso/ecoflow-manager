const path = require("node:path");
const { createHash } = require("node:crypto");
const { StartupConfigError } = require("../startup-diagnostics");
const { DEFAULT_DEMO_DEVICE_ID } = require("../repositories/shared");

function loadEnvironment() {
  if (process.env.RENDER === "true") return;
  // Variáveis do processo têm precedência sobre o arquivo local.
  try {
    process.loadEnvFile(path.join(__dirname, "../../.env"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

function readConfig(env = process.env) {
  const keys = ["DEVICE_API_KEY", "ADMIN_API_KEY"];
  for (const name of keys) {
    if (!/^[A-Za-z0-9_-]{32,256}$/.test(env[name] || "")) {
      throw new StartupConfigError(name, `${name} deve conter entre 32 e 256 caracteres (letras, números, _ ou -).`,
        env[name] ? "CONFIG_INVALID" : "CONFIG_REQUIRED");
    }
  }
  if (env.DEVICE_API_KEY === env.ADMIN_API_KEY) {
    throw new StartupConfigError("DEVICE_API_KEY,ADMIN_API_KEY", "DEVICE_API_KEY e ADMIN_API_KEY devem ser diferentes.", "CONFIG_DUPLICATE");
  }
  const simulationPassword = env.SIMULATION_PASSWORD || "";
  if (simulationPassword) {
    if (!/^[\x20-\x7e]{12,128}$/.test(simulationPassword) || simulationPassword !== simulationPassword.trim()) {
      throw new StartupConfigError("SIMULATION_PASSWORD",
        "A senha de simulação deve ter entre 12 e 128 caracteres ASCII imprimíveis, sem espaços nas extremidades.");
    }
    if (keys.some(key => env[key] === simulationPassword)) {
      throw new StartupConfigError("SIMULATION_PASSWORD", "A senha de simulação deve ser exclusiva.", "CONFIG_DUPLICATE");
    }
  }

  const port = Number(env.PORT || 3001);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new StartupConfigError("PORT", "PORT deve ser um inteiro entre 1 e 65535.");
  }
  const render = env.RENDER === "true";
  const allowedOrigins = (env.ALLOWED_ORIGINS ?? (render ? "" : "http://localhost:5500,http://127.0.0.1:5500"))
    .split(",").map(origin => origin.trim()).filter(Boolean);
  if (!allowedOrigins.length || allowedOrigins.some(origin => {
    try {
      const url = new URL(origin);
      return !["http:", "https:"].includes(url.protocol) || url.origin !== origin || origin.includes("*")
        || (render && url.protocol !== "https:");
    } catch { return true; }
  })) {
    throw new StartupConfigError("ALLOWED_ORIGINS", "ALLOWED_ORIGINS deve listar origens exatas, sem caminhos ou curingas.",
      allowedOrigins.length ? "CONFIG_INVALID" : "CONFIG_REQUIRED");
  }
  const installationId = env.DEFAULT_INSTALLATION_ID || "00000000-0000-4000-8000-000000000001";
  const deviceId = env.DEFAULT_DEVICE_ID || "00000000-0000-4000-8000-000000000002";
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuid.test(installationId)) throw new StartupConfigError("DEFAULT_INSTALLATION_ID", "ID da instalação deve ser um UUID válido.");
  if (!uuid.test(deviceId)) throw new StartupConfigError("DEFAULT_DEVICE_ID", "ID do dispositivo deve ser um UUID válido.");
  if (deviceId.toLowerCase() === DEFAULT_DEMO_DEVICE_ID) {
    throw new StartupConfigError("DEFAULT_DEVICE_ID", "ID do dispositivo é reservado ao simulador.", "CONFIG_RESERVED_ID");
  }
  const defaultSource = env.DEFAULT_SOURCE || "real";
  if (!["real", "simulated"].includes(defaultSource)) throw new StartupConfigError("DEFAULT_SOURCE", "DEFAULT_SOURCE deve ser real ou simulated.");
  if (defaultSource === "simulated" && !simulationPassword) {
    throw new StartupConfigError("SIMULATION_PASSWORD", "Configure a senha antes de iniciar em modo simulado.", "CONFIG_REQUIRED");
  }
  const databaseUrl = env.DATABASE_URL || "";
  if (databaseUrl) {
    let url;
    try { url = new URL(databaseUrl); } catch { throw new StartupConfigError("DATABASE_URL", "DATABASE_URL inválida."); }
    if (!["postgres:", "postgresql:"].includes(url.protocol)) throw new StartupConfigError("DATABASE_URL", "DATABASE_URL deve usar PostgreSQL.");
  }
  if (env.DATABASE_SSL && !["true", "false"].includes(env.DATABASE_SSL)) {
    throw new StartupConfigError("DATABASE_SSL", "DATABASE_SSL deve ser true ou false.");
  }
  const databasePoolMax = Number(env.DATABASE_POOL_MAX || 10);
  if (!Number.isInteger(databasePoolMax) || databasePoolMax < 1 || databasePoolMax > 50) {
    throw new StartupConfigError("DATABASE_POOL_MAX", "DATABASE_POOL_MAX deve estar entre 1 e 50.");
  }
  return Object.freeze({
    port,
    host: render ? "0.0.0.0" : undefined,
    onRender: render,
    deviceApiKey: env.DEVICE_API_KEY,
    adminApiKey: env.ADMIN_API_KEY,
    simulationPasswordDigest: simulationPassword ? createHash("sha256").update(simulationPassword).digest("hex") : null,
    allowedOrigins: Object.freeze([...new Set(allowedOrigins)]),
    installationId: installationId.toLowerCase(), deviceId: deviceId.toLowerCase(), defaultSource, databaseUrl, databasePoolMax,
    databaseSsl: env.DATABASE_SSL === "true",
    databaseCa: env.DATABASE_CA?.replace(/\\n/g, "\n"),
  });
}

module.exports = { loadEnvironment, readConfig };

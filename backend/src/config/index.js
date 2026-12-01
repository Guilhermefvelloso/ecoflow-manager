const path = require("node:path");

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
      throw new Error(`${name} deve conter entre 32 e 256 caracteres (letras, números, _ ou -).`);
    }
  }
  if (env.DEVICE_API_KEY === env.ADMIN_API_KEY) {
    throw new Error("DEVICE_API_KEY e ADMIN_API_KEY devem ser diferentes.");
  }

  const port = Number(env.PORT || 3001);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT deve ser um inteiro entre 1 e 65535.");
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
    throw new Error("ALLOWED_ORIGINS deve listar origens HTTP/HTTPS exatas, sem caminhos ou curingas.");
  }
  const installationId = env.DEFAULT_INSTALLATION_ID || "00000000-0000-4000-8000-000000000001";
  const deviceId = env.DEFAULT_DEVICE_ID || "00000000-0000-4000-8000-000000000002";
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuid.test(installationId) || !uuid.test(deviceId)) throw new Error("IDs padrão devem ser UUIDs válidos.");
  const defaultSource = env.DEFAULT_SOURCE || "real";
  if (!["real", "simulated"].includes(defaultSource)) throw new Error("DEFAULT_SOURCE deve ser real ou simulated.");
  const databaseUrl = env.DATABASE_URL || "";
  if (databaseUrl) {
    let url;
    try { url = new URL(databaseUrl); } catch { throw new Error("DATABASE_URL inválida."); }
    if (!["postgres:", "postgresql:"].includes(url.protocol)) throw new Error("DATABASE_URL deve usar PostgreSQL.");
  }
  if (env.DATABASE_SSL && !["true", "false"].includes(env.DATABASE_SSL)) throw new Error("DATABASE_SSL deve ser true ou false.");
  const databasePoolMax = Number(env.DATABASE_POOL_MAX || 10);
  if (!Number.isInteger(databasePoolMax) || databasePoolMax < 1 || databasePoolMax > 50) throw new Error("DATABASE_POOL_MAX deve estar entre 1 e 50.");
  return Object.freeze({
    port,
    host: render ? "0.0.0.0" : undefined,
    onRender: render,
    deviceApiKey: env.DEVICE_API_KEY,
    adminApiKey: env.ADMIN_API_KEY,
    allowedOrigins: Object.freeze([...new Set(allowedOrigins)]),
    installationId: installationId.toLowerCase(), deviceId: deviceId.toLowerCase(), defaultSource, databaseUrl, databasePoolMax,
    databaseSsl: env.DATABASE_SSL === "true",
    databaseCa: env.DATABASE_CA?.replace(/\\n/g, "\n"),
  });
}

module.exports = { loadEnvironment, readConfig };

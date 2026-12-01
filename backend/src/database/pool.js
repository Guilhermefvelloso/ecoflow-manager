const { Pool } = require("pg");
const { neonTarget } = require("./neon");
const { StartupConfigError } = require("../startup-diagnostics");

function createDatabasePool(config) {
  if (!config.databaseUrl) throw new StartupConfigError("DATABASE_URL", "DATABASE_URL é obrigatória para persistência PostgreSQL.", "CONFIG_REQUIRED");
  let url;
  try { url = new URL(config.databaseUrl); }
  catch { throw new StartupConfigError("DATABASE_URL", "DATABASE_URL inválida."); }
  if (!["postgres:", "postgresql:"].includes(url.protocol)) throw new StartupConfigError("DATABASE_URL", "DATABASE_URL deve usar PostgreSQL.");
  let connection = { connectionString: config.databaseUrl };
  const neon = config.onRender || url.hostname.endsWith(".neon.tech");
  if (neon) {
    if (!config.databaseSsl) throw new StartupConfigError("DATABASE_SSL", "Neon exige DATABASE_SSL=true.", "CONFIG_TLS_REQUIRED");
    connection = neonTarget(url);
  } else {
    // Preserva as opções locais existentes, exceto as que substituem a política TLS.
    for (const key of ["ssl", "sslmode", "sslcert", "sslkey", "sslrootcert", "sslnegotiation", "uselibpqcompat", "channel_binding"]) {
      if (url.searchParams.has(key)) {
        throw new StartupConfigError("DATABASE_URL", "Configure TLS via DATABASE_SSL/DATABASE_CA, sem parâmetros SSL na URL.", "CONFIG_DATABASE_OPTIONS");
      }
    }
  }
  const pooled = neon && connection.host.split(".")[0].endsWith("-pooler");
  return new Pool({
    ...connection,
    enableChannelBinding: Boolean(neon),
    ssl: config.databaseSsl ? { rejectUnauthorized: true, ...(config.databaseCa ? { ca: config.databaseCa } : {}) } : false,
    max: config.databasePoolMax || 10,
    connectionTimeoutMillis: neon ? 15000 : 5000,
    idleTimeoutMillis: 30000,
    // No PgBouncer o limite no servidor é definido no role da aplicação.
    ...(pooled ? { query_timeout: 20000 } : { statement_timeout: 15000 }),
    application_name: "ecoflow-manager",
  });
}

module.exports = { createDatabasePool };

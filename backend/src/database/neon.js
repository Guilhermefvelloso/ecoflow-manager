const { StartupConfigError } = require("../startup-diagnostics");

// Use campos explícitos do pg. A query da URL nunca pode substituir ssl, host ou banco.
function neonTarget(url) {
  if (!["postgresql:", "postgres:"].includes(url.protocol)
      || !/^ep-[a-z0-9-]+\.(?:c-\d+\.)?us-east-1\.aws\.neon\.tech$/.test(url.hostname)
      || (url.port && url.port !== "5432") || url.hash
      || !/^\/[A-Za-z0-9_-]+$/.test(url.pathname) || !url.username || !url.password) {
    throw new StartupConfigError("DATABASE_URL", "Confira o endpoint Neon AWS us-east-1, banco e credenciais.", "CONFIG_NEON_TARGET");
  }
  for (const [key, value] of url.searchParams) {
    if (key === "channel_binding") {
      throw new StartupConfigError("DATABASE_URL", "Use a URL para pg com sslmode=verify-full e sem channel_binding. pg negocia SCRAM-PLUS quando oferecido.", "CONFIG_CHANNEL_BINDING");
    }
    if (key !== "sslmode" || !["require", "verify-full"].includes(value)
        || url.searchParams.getAll(key).length !== 1) {
      throw new StartupConfigError("DATABASE_URL", "Parâmetros da URL Neon inválidos.", "CONFIG_DATABASE_OPTIONS");
    }
  }
  try {
    return {
      host: url.hostname, port: 5432, database: url.pathname.slice(1),
      user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
    };
  } catch {
    throw new StartupConfigError("DATABASE_URL", "Credenciais da URL Neon com percent-encoding inválido.", "CONFIG_DATABASE_ENCODING");
  }
}

module.exports = { neonTarget };

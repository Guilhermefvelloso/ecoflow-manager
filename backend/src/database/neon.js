// Use campos explícitos do pg. A query da URL nunca pode substituir ssl, host ou banco.
function neonTarget(url) {
  if (!["postgresql:", "postgres:"].includes(url.protocol)
      || !/^ep-[a-z0-9-]+\.(?:c-\d+\.)?us-east-1\.aws\.neon\.tech$/.test(url.hostname)
      || (url.port && url.port !== "5432") || url.hash
      || !/^\/[A-Za-z0-9_-]+$/.test(url.pathname) || !url.username || !url.password) {
    throw new Error("Confira o endpoint Neon AWS us-east-1, banco e credenciais.");
  }
  for (const [key, value] of url.searchParams) {
    if (key === "channel_binding") {
      throw new Error("Use a URL para pg com sslmode=verify-full e sem channel_binding. pg negocia SCRAM-PLUS quando oferecido.");
    }
    if (key !== "sslmode" || !["require", "verify-full"].includes(value)
        || url.searchParams.getAll(key).length !== 1) throw new Error("Parâmetros da URL Neon inválidos.");
  }
  return {
    host: url.hostname, port: 5432, database: url.pathname.slice(1),
    user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
  };
}

module.exports = { neonTarget };

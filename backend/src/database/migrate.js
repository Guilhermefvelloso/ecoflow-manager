const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");

function assertLocalDatabase(databaseUrl, { testOnly = false, nodeEnv = process.env.NODE_ENV } = {}) {
  if (nodeEnv === "production") throw new Error("Migrations locais não podem ser executadas com NODE_ENV=production.");
  let url;
  try { url = new URL(databaseUrl); } catch { throw new Error("Informe uma URL PostgreSQL local válida."); }
  if (!["postgres:", "postgresql:"].includes(url.protocol)
      || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
      || [...url.searchParams].length > 0) {
    throw new Error("Este comando aceita apenas PostgreSQL em localhost, 127.0.0.1 ou ::1.");
  }
  const name = decodeURIComponent(url.pathname.slice(1));
  if (!/^[A-Za-z0-9_-]+$/.test(name) || (testOnly && !name.endsWith("_test"))) {
    throw new Error(testOnly ? "TEST_DATABASE_URL deve apontar para um banco local terminado em _test." : "Nome de banco local inválido.");
  }
  return url;
}

async function migrate(pool, { directory = path.resolve(__dirname, "../../migrations"), validateTarget } = {}) {
  const files = (await fs.readdir(directory)).filter(name => /^\d+_[a-z0-9_]+\.sql$/.test(name));
  if (!files.length) throw new Error("Nenhuma migration SQL encontrada.");
  const version = name => BigInt(name.slice(0, name.indexOf("_")));
  files.sort((a, b) => version(a) < version(b) ? -1 : version(a) > version(b) ? 1 : a.localeCompare(b));
  for (let index = 1; index < files.length; index++) {
    if (version(files[index - 1]) === version(files[index])) {
      throw new Error("Versão de migration duplicada: " + files[index]);
    }
  }
  const client = await pool.connect();
  const applied = [];
  try {
    await client.query("BEGIN");
    if (validateTarget) await validateTarget(client);
    // Lock transacional serializa duas execuções; liberado por COMMIT/ROLLBACK.
    await client.query("SELECT pg_advisory_xact_lock(741021004)");
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, checksum char(64) NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const existing = new Map((await client.query("SELECT name, checksum FROM schema_migrations")).rows.map(row => [row.name, row.checksum]));
    for (const name of existing.keys()) {
      if (!files.includes(name)) throw new Error("Migration aplicada não está presente no código: " + name);
    }
    // Uma migration nova deve estender a sequência, nunca alterar sua ordem histórica.
    const lastApplied = files.findLastIndex(name => existing.has(name));
    if (lastApplied > 0 && files.slice(0, lastApplied).some(name => !existing.has(name))) {
      throw new Error("Migration pendente anterior a uma versão já aplicada. Crie uma nova versão ao final da sequência.");
    }
    for (const file of files) {
      const sql = await fs.readFile(path.join(directory, file), "utf8");
      const checksum = createHash("sha256").update(sql).digest("hex");
      if (existing.has(file)) {
        if (existing.get(file) !== checksum) throw new Error("Migration já aplicada foi modificada: " + file);
        continue;
      }
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations(name, checksum) VALUES ($1, $2)", [file, checksum]);
      applied.push(file);
    }
    await client.query("COMMIT");
    return applied;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}

module.exports = { assertLocalDatabase, migrate };

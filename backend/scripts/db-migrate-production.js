const { createDatabasePool } = require("../src/database/pool");
const { neonTarget } = require("../src/database/neon");
const { migrate } = require("../src/database/migrate");

function migrationTarget(env, args) {
  if (env.NODE_ENV !== "production") throw new Error("Defina NODE_ENV=production na sessão de migration.");
  let url;
  try { url = new URL(env.MIGRATION_DATABASE_URL); }
  catch { throw new Error("Informe MIGRATION_DATABASE_URL."); }
  const target = neonTarget(url);
  if (target.host.split(".")[0].endsWith("-pooler")) throw new Error("Migrations exigem o endpoint direto.");
  if (args.length !== 2 || args[0] !== "--confirm" || args[1] !== target.host + "/" + target.database) {
    throw new Error("Confirme o host direto e o nome do banco com --confirm HOST/BANCO.");
  }
  return target;
}

async function validateSession(client, target) {
  const { rows: [session] } = await client.query(`SELECT current_database() AS db, current_user AS role,
    current_schema() AS schema, current_setting('server_version_num')::int / 10000 AS major,
    current_setting('transaction_read_only') AS readonly`);
  if (session.db !== target.database || session.role !== target.user || session.major !== 17
      || session.schema !== "public" || session.readonly !== "off") {
    throw new Error("A sessão não corresponde ao destino PostgreSQL 17 autorizado.");
  }
}

async function main(env = process.env, args = process.argv.slice(2)) {
  // Apenas variáveis da sessão. Nunca aproveitar DATABASE_URL ou os .env locais.
  const target = migrationTarget(env, args);
  const pool = createDatabasePool({ databaseUrl: env.MIGRATION_DATABASE_URL, databaseSsl: true,
    databaseCa: env.DATABASE_CA?.replace(/\\n/g, "\n"), databasePoolMax: 1 });
  try {
    const applied = await migrate(pool, { validateTarget: client => validateSession(client, target) });
    console.log(applied.length ? "Migrations aplicadas: " + applied.join(", ") : "Schema atualizado.");
  } finally { await pool.end(); }
}

if (require.main === module) main().catch(() => {
  console.error("Migration de produção falhou. Confira a URL direta com TLS, --confirm HOST/BANCO, a sessão e as migrations.");
  process.exitCode = 1;
});
module.exports = { migrationTarget, validateSession };

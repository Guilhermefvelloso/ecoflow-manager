const { loadEnvironment } = require("../config");
const { createDatabasePool } = require("../src/database/pool");
const { assertLocalDatabase, migrate } = require("../src/database/migrate");

async function main() {
  loadEnvironment();
  // Guarda deliberada: este comando não executa migrations em bancos remotos/produção.
  assertLocalDatabase(process.env.DATABASE_URL);
  const pool = createDatabasePool({ databaseUrl: process.env.DATABASE_URL, databaseSsl: false, databasePoolMax: 1 });
  try {
    const applied = await migrate(pool);
    console.log(applied.length ? "Migrations aplicadas: " + applied.join(", ") : "Banco local já está atualizado.");
  } finally { await pool.end(); }
}

if (require.main === module) main().catch(() => {
  console.error("Migration não executada. Verifique o banco local, DATABASE_URL e os arquivos SQL; bancos remotos/produção são bloqueados.");
  process.exitCode = 1;
});

module.exports = { main };

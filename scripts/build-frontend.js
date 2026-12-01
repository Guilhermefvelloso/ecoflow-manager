const fs = require("node:fs/promises");
const path = require("node:path");

function publicOrigin(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error("Informe ECOFLOW_BACKEND_URL como origem HTTPS."); }
  if (url.protocol !== "https:" || value !== url.origin || url.hostname.includes("*")) {
    throw new Error("ECOFLOW_BACKEND_URL deve ser uma origem HTTPS exata, sem credenciais, caminho ou barra final.");
  }
  return url.origin;
}

async function build(value, output = path.resolve(__dirname, "../dist")) {
  const origin = publicOrigin(value);
  const frontend = path.resolve(__dirname, "../frontend");
  await fs.mkdir(output, { recursive: true });
  // Só arquivos públicos das telas e assets entram na publicação.
  for (const folder of ["", "assets"]) {
    await fs.mkdir(path.join(output, folder), { recursive: true });
    for (const entry of await fs.readdir(path.join(frontend, folder), { withFileTypes: true })) {
      if (!entry.isFile() || !/^[\w-]+\.(html|css|js|svg|webp|woff2|txt)$/.test(entry.name)) continue;
      const source = path.join(frontend, folder, entry.name);
      const dest = path.join(output, folder, entry.name);
      if (!folder && entry.name === "api-client.js") {
        await fs.writeFile(dest, "window.ECOFLOW_BACKEND = " + JSON.stringify(origin) + ";\n" + await fs.readFile(source, "utf8"));
      } else {
        await fs.copyFile(source, dest);
      }
    }
  }
}

if (require.main === module) build(process.env.ECOFLOW_BACKEND_URL).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
module.exports = { build, publicOrigin };

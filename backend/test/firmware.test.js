const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const firmware = fs.readFileSync(path.join(root, "firmware/ecoflow_esp32.ino"), "utf8");
const configExample = fs.readFileSync(path.join(root, "firmware/config.example.h"), "utf8");
const gitignore = fs.readFileSync(path.join(root, ".gitignore"), "utf8");
const envio = firmware.slice(firmware.indexOf("void enviarDados("), firmware.indexOf("float lerTemperatura()"));

// Verificações estáticas de regressão do contrato de segurança.
// Não substituem compilação com o core ESP32 nem ensaio de TLS/sensores no hardware.
test("configuração sensível fica local e o exemplo não contém credenciais", () => {
  assert.match(firmware, /#include "config\.h"/);
  for (const name of ["WIFI_SSID", "WIFI_PASSWORD", "DEVICE_API_KEY"]) {
    assert.match(configExample, new RegExp(`#define ${name} ""`));
    assert.doesNotMatch(firmware, new RegExp(`(?:#define|const char\\*)\\s+${name}\\b`));
  }
  assert.match(configExample, /#define BACKEND_URL "https:\/\/seu-backend\.example\/api\/dados"/);
  assert.match(gitignore, /^firmware\/config\.h$/m);
  assert.match(gitignore, /^\.env\*$/m);
  assert.match(gitignore, /^!\.env\.example$/m);
});

test("firmware autentica telemetria com x-api-key e não envia credencial administrativa", () => {
  const headers = [...envio.matchAll(/http\.addHeader\("([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(headers, ["Content-Type", "x-api-key"]);
  assert.match(envio, /http\.addHeader\("x-api-key", DEVICE_API_KEY\)/);
  assert.match(envio, /String\(DEVICE_API_KEY\)\.length\(\) == 0/);
  assert.doesNotMatch(firmware, /ADMIN_API_KEY|x-admin-key/);
  assert.match(envio, /httpCode == 401/);
  assert.doesNotMatch(firmware, /Serial\.(?:print|println|printf)\([^;]*,\s*(?:DEVICE_API_KEY|WIFI_PASSWORD)/);
});

test("HTTPS exige CA e HTTP inseguro precisa de opt-in explícito", () => {
  assert.match(firmware, /#include <WiFiClientSecure\.h>/);
  assert.match(envio, /String\(API_ROOT_CA\)\.length\(\) == 0/);
  assert.match(envio, /clienteTLS\.setCACert\(API_ROOT_CA\)/);
  assert.match(envio, /http\.begin\(clienteTLS, destino\)/);
  assert.doesNotMatch(firmware, /setInsecure\s*\(/);
  assert.match(envio, /destino\.startsWith\("http:\/\/"\) && ALLOW_INSECURE_HTTP/);
  assert.match(configExample, /#define ALLOW_INSECURE_HTTP false/);
  assert.match(firmware, /#ifndef ALLOW_INSECURE_HTTP\s+#define ALLOW_INSECURE_HTTP false/);
  assert.match(envio, /setFollowRedirects\(HTTPC_DISABLE_FOLLOW_REDIRECTS\)/);
  assert.ok(envio.indexOf("setCACert") < envio.indexOf("http.begin(clienteTLS"));
});

test("transporte possui limites de espera e aguarda relógio para TLS", () => {
  assert.match(firmware, /configTime\(0, 0,/);
  assert.match(envio, /time\(nullptr\) < 1700000000/);
  assert.match(envio, /setHandshakeTimeout\(10\)/);
  assert.match(envio, /setConnectTimeout\(HTTP_TIMEOUT_MS\)/);
  assert.match(envio, /setTimeout\(HTTP_TIMEOUT_MS\)/);
  assert.match(firmware, /#define HTTP_TIMEOUT_MS 5000/);
});

test("payload contém os quatro números validados antes de serializar ou enviar", () => {
  const fields = [...envio.matchAll(/doc\["([^"]+)"\]\s*=/g)].map(match => match[1]);
  assert.deepEqual(fields, ["tensao", "corrente", "potencia", "temperatura"]);
  assert.match(firmware, /return isfinite\(valor\) && valor >= minimo && valor <= maximo/);
  for (const [field, min, max] of [["tensao", 0, 1500], ["corrente", 0, 100], ["potencia", 0, 150000], ["temperatura", -50, 150]]) {
    assert.ok(envio.includes(`!medidaValida(${field}, ${min}, ${max})`));
  }
  assert.match(envio, /!medidaValida\(temperatura, -50, 150\)\)\s*\{[^}]*return;/);
  assert.ok(envio.indexOf("!medidaValida") < envio.indexOf("serializeJson"));
  assert.ok(envio.indexOf("serializeJson") < envio.indexOf("http.POST"));
});

test("NTC aberto, em curto ou fora da faixa impede leitura enganosa", () => {
  const leitura = firmware.slice(firmware.indexOf("float lerTemperatura()"));
  assert.match(leitura, /if \(adc <= 0 \|\| adc >= 4095\) return NAN;/);
  assert.match(leitura, /if \(!isfinite\(R_NTC\) \|\| R_NTC <= 0\) return NAN;/);
  assert.match(leitura, /return medidaValida\(temperatura, -50, 150\) \? temperatura : NAN;/);
});

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../../frontend/app.js"), "utf8");
const visitSource = fs.readFileSync(path.join(__dirname, "../../frontend/visitor.js"), "utf8");
const clientSource = fs.readFileSync(path.join(__dirname, "../../frontend/api-client.js"), "utf8");
const openMeteoSource = fs.readFileSync(path.join(__dirname, "../../frontend/open-meteo.js"), "utf8");
const seriesSource = fs.readFileSync(path.join(__dirname, "../../frontend/simulation-series.js"), "utf8");

// DOM mínimo: captura os pontos de inserção e o ciclo dos gráficos, sem rede ou dependências.
class Element {
  constructor(tag = "div") {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.style = {};
    this.dataset = {};
    this.attributes = {};
    this.listeners = {};
    this.value = "";
    this.className = "";
    this.classList = {
      add:classe => { this.className = [...new Set([...this.className.split(" ").filter(Boolean), classe])].join(" "); },
      remove:classe => { this.className = this.className.split(" ").filter(item => item !== classe).join(" "); }
    };
    this._textContent = "";
    this._innerHTML = "";
  }
  appendChild(child) { child.parentElement = this; this.children.push(child); return child; }
  append(...children) { children.forEach(child => this.appendChild(child)); }
  replaceChildren(...children) { this._textContent = ""; this._innerHTML = ""; this.children.forEach(child => { child.parentElement = null; }); this.children = []; this.append(...children); }
  set textContent(value) { this.replaceChildren(); this._textContent = String(value); }
  get textContent() { return this._textContent + this.children.map(child => child.textContent).join(""); }
  set innerHTML(value) {
    // Uma regressão para interpolação HTML em manutenção deve falhar imediatamente.
    if (["manut-list", "manut-rascunhos"].includes(this.id)) throw new Error("Manutenções não podem usar innerHTML");
    this.replaceChildren();
    this._innerHTML = value;
  }
  get innerHTML() { return this._innerHTML; }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(type, handler) { (this.listeners[type] ||= []).push(handler); }
  dispatch(type, props = {}) {
    const event = { type, target:this, preventDefault() {}, ...props };
    return Promise.all((this.listeners[type] || []).map(handler => handler.call(this, event)));
  }
  click() { return this.dispatch("click"); }
  matches(selector) { return selector[0] === "#" ? this.id === selector.slice(1) : selector[0] === "." ? this.className.split(" ").includes(selector.slice(1)) : this.tagName === selector.toUpperCase(); }
  querySelectorAll(selector) { return this.children.flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  closest(selector) { return this.matches(selector) ? this : this.parentElement?.closest(selector); }
  remove() {
    if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(child => child !== this);
    this.parentElement = null;
  }
  showModal() { this.open = true; }
  close() { this.open = false; this.dispatch("close"); }
  focus() { this.focused = true; }
  setCustomValidity(message) { this.validationMessage = message; }
  reportValidity() { this.validityReported = true; return !this.validationMessage; }
}

function environment({ storage = {}, session = new Map(), fetcher, hostname = "localhost", backend } = {}) {
  const document = new Element("document");
  document.body = document.appendChild(new Element("body"));
  document.createElement = tag => new Element(tag);
  document.getElementById = id => document.querySelector(`#${id}`);
  const add = (id, tag = "div") => {
    const element = document.createElement(tag);
    element.id = id;
    document.body.appendChild(element);
    return element;
  };
  for (const page of ["index", "geracao", "previsao", "paineis", "economia", "relatorios", "configuracoes"]) {
    const html = fs.readFileSync(path.join(__dirname, `../../frontend/${page}.html`), "utf8");
    for (const tag of html.matchAll(/<([a-z][a-z0-9]*)\b([^>]*)>/gi)) {
      const id = tag[2].match(/\bid="([^"]+)"/)?.[1];
      if (id && !document.getElementById(id)) {
        const element = add(id, tag[1]);
        element.value = tag[2].match(/\bvalue="([^"]*)"/)?.[1] || "";
      }
    }
  }
  // Os testes de escrita anteriores exercitam a opção oficial autenticada.
  document.getElementById("manut-scope").value = "official";
  const values = new Map(Object.entries(storage));
  const calls = [], alerts = [], intervals = [], timers = new Map(), charts = [], activeCharts = new Map(), blobs = [], pdfs = [];
  let nextTimer = 0;
  const context = {
    document, console, Blob, AbortController, URLSearchParams, location:{ hostname, pathname:"/test.html" }, ECOFLOW_BACKEND:backend,
    URL:{ createObjectURL:blob => { blobs.push(blob); return "blob:test"; }, revokeObjectURL() {} },
    jspdf:{ jsPDF:class {
      constructor() { this.texts = []; pdfs.push(this); }
      setFillColor() {} rect() {} setFontSize() {} setTextColor() {} addPage() {}
      text(value) { this.texts.push(value); }
      save(filename) { this.filename = filename; }
    } },
    crypto:require("node:crypto").webcrypto,
    addEventListener: (type, handler) => document.addEventListener(type, handler),
    sessionStorage:{ getItem:key => session.get(key) ?? null, setItem:(key, value) => session.set(key, String(value)), removeItem:key => session.delete(key) },
    localStorage:{ getItem:key => values.get(key) ?? null, setItem:(key, value) => values.set(key, String(value)) },
    fetch:(url, options) => { calls.push({ url, options }); return fetcher ? fetcher(url, options) : new Promise(() => {}); },
    alert:message => alerts.push(message),
    setInterval:(callback, delay) => { intervals.push({ callback, delay }); return intervals.length; },
    setTimeout:(callback, delay) => { const id = ++nextTimer; timers.set(id, { callback, delay }); return id; },
    clearTimeout:id => timers.delete(id),
    Chart:class {
      constructor(canvas, config) {
        if (activeCharts.has(canvas.id)) throw new Error(`Canvas já usado: ${canvas.id}`);
        this.canvas = canvas; this.data = config.data; this.config = config; this.updates = []; this.destroyed = false;
        activeCharts.set(canvas.id, this); charts.push(this);
      }
      destroy() { this.destroyed = true; activeCharts.delete(this.canvas.id); }
      update(modo) { this.updates.push(modo); }
    }
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(clientSource, context, { filename:"frontend/api-client.js" });
  vm.runInContext(openMeteoSource, context, { filename:"frontend/open-meteo.js" });
  vm.runInContext(visitSource, context, { filename:"frontend/visitor.js" });
  vm.runInContext(seriesSource, context, { filename:"frontend/simulation-series.js" });
  vm.runInContext(source, context, { filename:"frontend/app.js" });
  return { context, document, session, calls, alerts, values, intervals, timers, charts, activeCharts, blobs, pdfs };
}

const flush = () => new Promise(resolve => setImmediate(resolve));
const response = (body, status = 200) => Promise.resolve({ ok:status >= 200 && status < 300, status, json:async () => body });
function weather(cidade = "Paracambi", lat = -22.6, lon = -43.7) {
  return {
    cidade, lat, lon,
    clima:{ cidade, icone:"01d", temperatura:28, descricao:"Céu limpo", umidade:50, vento:10, nebulosidade:5, fator_geracao:1 },
    previsao:Array.from({ length:7 }, () => ({ dia:"Seg", data:"17/11", temp_max:30, temp_min:20, descricao:"Céu limpo", icone:"01d", fator_geracao:1, geracao_est:14, chuva:0, nebulosidade:5 })),
    heatmap:[{ dia:"Seg", horas:Array(24).fill(1) }]
  };
}

module.exports = { environment, flush, response, weather };

if (require.main === module) {
test("seleciona backend local, produção e override público", () => {
  for (const [options, expected] of [
    [{ hostname:"localhost" }, "http://localhost:3001"],
    [{ hostname:"127.0.0.1" }, "http://127.0.0.1:3001"],
    [{ hostname:"portfolio.example", backend:"https://api.example/" }, "https://api.example"]
  ]) assert.equal(vm.runInContext("BACKEND", environment(options).context), expected);
  assert.throws(() => environment({ hostname:"portfolio.example" }), /origem pública/);
});

test("manutenção nova e legado com HTML são renderizados como texto", async () => {
  const payload = '<img src=x onerror="alert(1)">';
  const legacy = JSON.stringify([{ data:"16/11/2026", desc:payload, painel:"P2" }]);
  const records = [];
  const env = environment({ storage:{ manutencoes:legacy }, fetcher:(url, options) => {
    if (options?.method === "POST") {
      records.unshift({ id:"manut-1", ...JSON.parse(options.body) });
      return response(records[0], 201);
    }
    return response({ data:records });
  } });
  env.context.initManutencoes();
  await flush();
  const drafts = env.document.getElementById("manut-rascunhos");
  assert.equal(drafts.children[0].querySelector(".manut-desc").textContent, payload);
  assert.equal(drafts.querySelectorAll("img").length, 0);
  const list = env.document.getElementById("manut-list");
  env.document.getElementById("manut-desc").value = '<svg onload="alert(2)">';
  const pending = env.context.adicionarManutencao();
  env.document.getElementById("sim-admin-key").value = "admin-maintenance";
  await env.document.getElementById("sim-auth-dialog").querySelector("form").dispatch("submit");
  await pending;
  assert.equal(list.children[0].querySelector(".manut-desc").textContent, '<svg onload="alert(2)">');
  assert.equal(list.querySelectorAll("svg").length, 0);
  assert.equal(records[0].description, '<svg onload="alert(2)">');
  assert.equal(env.values.get("manutencoes"), legacy);
});

test("manutenções rejeitam dados malformados e descrição acima do limite", () => {
  for (const stored of ["{inválido", "null", JSON.stringify([{ data:"31/02/2026", desc:"X", painel:"P1" }, { data:"16/11/2026", desc:"X", painel:'<img src=x>' }])]) {
    const env = environment({ storage:{ manutencoes:stored } });
    assert.doesNotThrow(() => env.context.initManutencoes());
    const before = env.values.get("manutencoes");
    const input = env.document.getElementById("manut-desc");
    input.value = "x".repeat(501);
    env.context.adicionarManutencao();
    assert.equal(env.values.get("manutencoes"), before);
    assert.equal(input.validityReported, true);
    assert.equal(env.document.getElementById("manut-list").querySelectorAll("img").length, 0);
  }
});

test("simulação global solicita sua senha e envia apenas o header próprio", async () => {
  const env = environment({ fetcher:() => response({ status:"ok" }) });
  const pending = env.context.simular("nublado", "12:00");
  const input = env.document.getElementById("simulation-password");
  assert.equal(input.type, "password");
  assert.equal(env.document.getElementById("sim-auth-dialog").querySelector("label").textContent, "Senha da simulação");
  input.value = "fixture lake blue orchard";
  await env.document.getElementById("sim-auth-dialog").querySelector("form").dispatch("submit");
  await pending;
  assert.equal(env.calls.length, 1);
  assert.equal(env.calls[0].options.headers["X-Simulation-Password"], "fixture lake blue orchard");
  assert.equal(env.calls[0].options.headers["X-Admin-Key"], undefined);
  assert.deepEqual(JSON.parse(env.calls[0].options.body), { cenario:"nublado", hora:"12:00" });
  assert.equal(env.calls[0].url.includes("fixture"), false);
  assert.equal(env.values.size, 0);
  assert.equal(input.value, "");
  assert.equal(env.document.getElementById("sim-auth-dialog"), null);
});

test("cancelar diálogo ou Escape não dispara simulação", async () => {
  for (const cancelWithEscape of [false, true]) {
    const env = environment();
    const pending = env.context.simular("ceu_limpo", "12:00");
    const dialog = env.document.getElementById("sim-auth-dialog");
    const input = env.document.getElementById("simulation-password");
    input.value = "discard-me";
    if (cancelWithEscape) await dialog.dispatch("cancel");
    else await dialog.querySelectorAll("button").find(button => button.textContent === "Cancelar").click();
    await pending;
    assert.equal(env.calls.length, 0);
    assert.equal(input.value, "");
    assert.equal(env.document.getElementById("sim-auth-dialog"), null);
  }
});

test("simulação trata 401 sem armazenar chave ou acusar sucesso", async () => {
  const env = environment({ fetcher:() => response({ erro:"Unauthorized" }, 401) });
  const pending = env.context.simular("falha_painel", "12:00");
  env.document.getElementById("simulation-password").value = "wrong-secret";
  await env.document.getElementById("sim-auth-dialog").querySelector("form").dispatch("submit");
  await pending;
  assert.match(env.alerts[0], /inválida|não autorizado/);
  assert.equal(env.alerts.some(message => message.includes("wrong-secret")), false);
  assert.equal(env.values.size, 0);
});

test("simulação informa o Retry-After sem guardar a senha", async () => {
  const env = environment({ fetcher: async () => ({ ok: false, status: 429, headers: { get: () => "120" } }) });
  const pending = env.context.simular("encerrar");
  env.document.getElementById("simulation-password").value = "wrong-secret";
  await env.document.getElementById("sim-auth-dialog").querySelector("form").dispatch("submit");
  await pending;
  assert.match(env.alerts[0], /120 s/);
  assert.equal(env.values.size, 0);
});

test("consulta cidade explicitamente e preserva seleção sem novas chamadas automáticas", async () => {
  const env = environment({ fetcher:url => response(url.includes("/api/buscar-cidade/") ? weather("Lisboa", 38.72, -9.14) : weather()) });
  env.context.initPrevisao();
  await flush();
  const heatmap = env.document.getElementById("heatmap-wrap-big").innerHTML;
  const firstCharts = [...env.charts];
  env.document.getElementById("input-cidade").value = "Lisboa";
  await env.context.buscarCidade();
  assert.equal(env.document.getElementById("clima-cidade-nome").textContent, "Lisboa");
  assert.equal(env.document.getElementById("heatmap-wrap-big").innerHTML, heatmap);
  assert.equal(firstCharts.every(chart => chart.destroyed), true);
  assert.equal(env.activeCharts.size, 2);
  const count = env.calls.length;
  env.intervals.find(interval => interval.delay === 60000).callback();
  await flush();
  const last = env.calls.at(-1);
  assert.match(last.url, /\/api\/buscar-cidade\/Lisboa$/);
  assert.equal(env.calls.length, count);
  assert.equal(env.calls.filter(call => call.url.endsWith("/api/dados")).length, 1);
  assert.equal(env.calls.every(call => !call.options?.method || call.options.method === "GET"), true);
  assert.equal(env.activeCharts.size, 2);
  assert.match(env.document.getElementById("ultima-atualizacao").textContent, /^Observação:/);
});

test("Enter seleciona sugestão uma única vez com as coordenadas corretas", async () => {
  const env = environment({ fetcher:url => url.includes("geocoding-api") ? Promise.reject(new TypeError("Failed to fetch")) : url.includes("sugestoes=1")
    ? response({ data:[{ cidade:"Santa Maria, Rio Grande do Sul", country:"Brasil", lat:-29.68, lon:-53.8 }] })
    : response(url.includes("/api/buscar-cidade/") ? weather("Santa Maria, Rio Grande do Sul", -29.68, -53.8) : weather()) });
  env.context.initPrevisao();
  await flush();
  const input = env.document.getElementById("input-cidade");
  input.value = "Santa";
  await input.dispatch("input");
  env.timers.values().next().value.callback();
  await flush();
  assert.equal(env.document.querySelector(".sugestao-item").tagName, "BUTTON");
  await input.dispatch("keydown", { key:"Enter" });
  await flush();
  const searches = env.calls.filter(call => call.url.includes("/api/buscar-cidade/") && !call.url.includes("sugestoes=1"));
  assert.equal(searches.length, 1);
  assert.match(searches[0].url, /Santa%20Maria%2C%20Rio%20Grande%20do%20Sul\?lat=-29.68&lon=-53.8$/);
  assert.equal(env.document.getElementById("clima-cidade-nome").textContent, "Santa Maria, Rio Grande do Sul");
  const html = fs.readFileSync(path.join(__dirname, "../../frontend/previsao.html"), "utf8");
  assert.doesNotMatch(html, /onkeydown=/);
});

test("resposta atrasada da instalação não sobrescreve a cidade escolhida", async () => {
  let resolveInitial;
  const env = environment({ fetcher:url => url.endsWith("/api/dados")
    ? new Promise(resolve => { resolveInitial = resolve; })
    : response(weather("Lisboa", 38.72, -9.14)) });
  env.context.initPrevisao();
  env.document.getElementById("input-cidade").value = "Lisboa";
  await env.context.buscarCidade();
  resolveInitial(await response(weather()));
  await flush();
  assert.equal(env.document.getElementById("clima-cidade-nome").textContent, "Lisboa");
  assert.equal(env.activeCharts.size, 2);
});

test("digitar outro termo remove sugestões antigas antes do debounce", async () => {
  const env = environment({ fetcher:url => url.includes("geocoding-api") ? Promise.reject(new TypeError("Failed to fetch")) : url.includes("sugestoes=1")
    ? response({ data:[{ cidade:"Santa Maria, RS", lat:-29.68, lon:-53.8 }] })
    : response(weather()) });
  env.context.initPrevisao();
  await flush();
  const input = env.document.getElementById("input-cidade");
  input.value = "Santa";
  await input.dispatch("input");
  env.timers.values().next().value.callback();
  await flush();
  assert.ok(env.document.querySelector(".sugestao-item"));
  input.value = "Lisboa";
  await input.dispatch("input");
  assert.equal(env.document.querySelector(".sugestao-item"), null);
  await input.dispatch("keydown", { key:"Enter" });
  await flush();
  assert.match(env.calls.at(-1).url, /\/api\/buscar-cidade\/Lisboa$/);
});
}

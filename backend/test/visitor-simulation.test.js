const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { environment, flush, response, weather } = require("./frontend.test");
const series = require(path.join(__dirname, "../../frontend/simulation-series.js"));

const timezone = "America/Sao_Paulo";
const official = { origem:"real", instalacao_nome:"Paracambi", timezone, potencia_instalada:2800, potencia:210,
  dados_disponiveis:true, alertas:[], historico_alertas:[], historico_hoje:[] };
const officialSite = { name:"Paracambi", timezone, latitude:-22.6, longitude:-43.7, installedPowerW:2800, performanceRatio:0.85,
  panelCount:5, panelPowerWp:560, tariffPerKwh:0.95, investment:15000 };
const sites = {
  Canoas: { latitude:-29.92, longitude:-51.18 },
  Recife: { latitude:-8.05, longitude:-34.9 },
};
const today = () => new Date().toLocaleDateString("en-CA", { timeZone:timezone });
const ready = { stale:false, status:"ready", validUntil:"2099-01-01T00:00:00.000Z", fetchedAt:"2026-12-17T03:00:00.000Z" };
// Previsão horária no formato de /api/estimativas: geração entre 06:00 e 19:00 locais.
function hourly(peakW) {
  const date = today();
  return Array.from({ length:24 }, (_, hour) => ({
    endAt:new Date(series.localToUtc(date, (hour + 1) * 60, timezone)).toISOString(),
    powerW:hour + 1 >= 7 && hour + 1 <= 19 ? peakW * Math.sin(Math.PI * (hour + 1 - 6.5) / 13) : 0,
  }));
}
function solar(site) {
  return { source:"estimated", timezone, tariffPerKwh:site.tariffPerKwh, investment:site.investment, current:null,
    days:[{ date:today(), energyKWh:10, savings:9.5 }], hours:hourly(site.installedPowerW * 0.6),
    assumptions:{ installedPowerW:site.installedPowerW, ratio:site.performanceRatio, latitude:site.latitude, longitude:site.longitude, tilt:null, azimuth:null },
    generatedAt:"2026-12-17T03:00:00.000Z", stale:false, meteorologia:ready };
}
function visitorPayload(body, clima = null) {
  const site = { ...body, installedPowerW:body.panelCount * body.panelPowerWp };
  return { installation:site, clima, previsao:[], meteorologia:ready, previsao_meteorologia:ready, solar:{ ...solar(site), temporary:true } };
}
// Responde somente às leituras que a simulação pode fazer; qualquer outra chamada fica registrada.
function api(unexpected = [], clima = null) {
  return (url, options = {}) => {
    const { pathname } = new URL(url);
    if (pathname === "/api/estimativas/personalizadas" && options.method === "POST") return response(visitorPayload(JSON.parse(options.body), clima));
    if (pathname === "/api/estimativas" && !options.method) return response(solar(officialSite));
    if (pathname === "/api/instalacoes" && !options.method) return response({ data:[officialSite] });
    if (pathname === "/api/dispositivos") return response({ data:[
      { id:"00000000-0000-4000-8000-000000000002", name:"ESP32 principal", kind:"aggregate", source:"real", active:true },
      { id:"00000000-0000-4000-8000-000000000003", name:"Simulador de demonstração", kind:"virtual", source:"simulated", active:true },
    ], timezone });
    if (pathname === "/api/manutencoes") return response({ data:[] });
    unexpected.push(url);
    return response({ erro:"inesperada" }, 404);
  };
}
function page(session, fetcher = api()) {
  const env = environment({session,fetcher});
  env.visit = env.context.EcoFlowVisit;
  env.text = id => env.document.getElementById(id).textContent;
  env.context.atualizarDashboard(official);
  return env;
}
function apply(env, name, panelCount) {
  env.visit.apply({name, panelCount, panelPowerWp:560, timezone, ...sites[name],
    investment:10000, tariffPerKwh:1, performanceRatio:0.85}, {installedPowerW:2800});
}
function expected(name, panelCount, scenario, time, options = {}) {
  const site = name === "Paracambi" ? officialSite : { ...sites[name], installedPowerW:panelCount * 560, performanceRatio:0.85, panelCount, panelPowerWp:560 };
  return series.buildSimulatedDay({ date:today(), timezone, installedPowerW:site.installedPowerW, panelCount:site.panelCount,
    panelPowerWp:site.panelPowerWp, performanceRatio:site.performanceRatio, scenario, time, latitude:site.latitude, longitude:site.longitude,
    hourlyForecast:"hourlyForecast" in options ? options.hourlyForecast : hourly(site.installedPowerW * 0.6), airTemperature:null });
}
const watts = value => value.toLocaleString("pt-BR", { minimumFractionDigits:0, maximumFractionDigits:0 });
const lastPower = (...args) => watts(expected(...args).samples.at(-1).powerW);
async function settle() { for (let i = 0; i < 12; i++) await flush(); }

test("simular na aba calcula a série no navegador, sem credenciais nem prévia no servidor, e separa dois visitantes", async () => {
  const a = page(), b = page();
  apply(a,"Canoas",10);
  apply(b,"Recife",5);
  a.context.simulateVisit("ceu_limpo","12:00");
  b.context.simulateVisit("nublado","15:00");
  await settle();
  assert.equal(a.text("m-pot"), lastPower("Canoas",10,"ceu_limpo","12:00"));
  assert.equal(b.text("m-pot"), lastPower("Recife",5,"nublado","15:00"));
  assert.notEqual(a.text("m-pot"), b.text("m-pot"));
  for (const env of [a,b]) {
    assert.equal(env.calls.some(call => call.url.includes("/api/simulacao/previa")), false);
    const writes = env.calls.filter(call => call.options?.method && call.options.method !== "GET");
    assert.ok(writes.length >= 1);
    assert.equal(writes.every(call => call.url.endsWith("/api/estimativas/personalizadas")), true);
    assert.deepEqual(Object.keys(writes[0].options.headers),["Content-Type"]);
    assert.equal(env.document.getElementById("sim-auth-dialog"),null);
    assert.equal(env.values.size,0);
    // A sessão guarda apenas a configuração e o cenário, nunca as amostras.
    assert.deepEqual([...env.session.keys()].sort(), ["ecoflow.simulation.v1","ecoflow.visit.v1"]);
    assert.ok(env.session.get("ecoflow.simulation.v1").length < 60);
    assert.match(env.text("simulation-state"),/Simulação temporária — somente nesta sessão/);
    assert.doesNotMatch(env.text("data-source"),/última leitura|real|oficial/);
    assert.doesNotMatch(env.text("alerts-scope") + env.text("monitoring-scope"),/Paracambi|oficial/);
  }
  assert.match(a.text("compare-measured-label"), /Simulada até 12:00/);
  a.context.simulateVisit("falha_painel","12:00");
  await settle();
  const fault = expected("Canoas",10,"falha_painel","12:00");
  assert.equal(a.text("m-pot"), watts(fault.samples.at(-1).powerW));
  // O rótulo "Falha ·" vem do tipo do alerta; a mensagem não repete o prefixo.
  assert.match(a.text("alert-list"), new RegExp("Falha · Queda abrupta de geração às " + fault.summary.fault.time));
  assert.doesNotMatch(a.text("alert-list"), /Falha · Falha/);
  assert.match(a.text("alert-list"), /Simulada ·/);
  assert.equal(b.text("m-pot"), lastPower("Recife",5,"nublado","15:00"));
  assert.equal(b.visit.simulation().hora,"15:00");
  assert.doesNotMatch(b.text("alert-list"), /Falha simulada/);
  assert.equal(official.potencia,210);
});

test("navegação e F5 recuperam a mesma série, encerrar preserva a instalação e restaurar encerra ambos", async () => {
  const a = page();
  apply(a,"Canoas",10);
  a.context.simulateVisit("nublado","12:00");
  await settle();
  const before = a.text("m-pot");
  const reload = page(a.session);
  await settle();
  assert.equal(reload.text("m-pot"), before);
  assert.equal(reload.text("m-pot"), lastPower("Canoas",10,"nublado","12:00"));
  assert.match(reload.text("monitoring-scope"),/Canoas/);
  reload.context.simulateVisit("encerrar");
  // Sem simulação, a sessão personalizada não mostra a telemetria da instalação oficial.
  assert.equal(reload.text("m-pot"),"—");
  assert.equal(reload.text("meter-empty-title"),"Sem dispositivo físico");
  assert.match(reload.text("meter-empty-text"),/Simular dia/);
  assert.equal(reload.text("installed-power"),"5.600 W");
  assert.match(reload.text("alerts-scope"),/^Canoas · 5,6 kWp$/);
  assert.match(reload.text("monitoring-scope"),/^Canoas · 5,6 kWp$/);
  assert.equal(reload.text("compare-empty-title"),"Sem medições na sessão");
  assert.doesNotMatch(reload.text("compare-empty-title") + reload.text("compare-empty-text"),/Aguardando medições/);
  assert.doesNotMatch(reload.text("data-source") + reload.text("alert-list"),/Paracambi|oficial|ESP32/);
  assert.equal(reload.visit.current().installedPowerW,5600);
  assert.equal(reload.visit.simulation(),null);
  reload.context.simulateVisit("ceu_limpo","12:00");
  reload.visit.restore();
  const restored = page(a.session);
  assert.equal(restored.visit.current(),null);
  assert.equal(restored.visit.simulation(),null);
  assert.equal(restored.calls.length,0);
  assert.equal(restored.text("installed-power"),"2.800 W");
  assert.equal(restored.text("meter-empty-title"),"Aguardando o ESP32");
});

test("visitante sem personalização simula a oficial; eventos oficiais não recalculam e encerrar mostra a telemetria", async () => {
  const a = page();
  a.context.simulateVisit("ceu_limpo","00:00");
  await settle();
  assert.equal(a.text("m-pot"),"0");
  assert.equal(a.text("eff-pct"),"0%");
  const calls = a.calls.length;
  assert.deepEqual(a.calls.map(call => new URL(call.url).pathname).sort(), ["/api/estimativas","/api/instalacoes"]);
  assert.equal(a.calls.every(call => !call.options?.method),true);
  for (let i=1;i<=5;i++) a.context.atualizarDashboard({...official,potencia:300+i});
  await settle();
  assert.equal(a.text("m-pot"),"0");
  assert.equal(a.calls.length,calls);
  a.context.simulateVisit("ceu_limpo","12:00");
  await settle();
  assert.equal(a.text("m-pot"), lastPower("Paracambi",5,"ceu_limpo","12:00"));
  a.context.simulateVisit("encerrar");
  assert.equal(a.text("m-pot"),"305");
  assert.equal(page().visit.simulation(),null);
});

test("respostas atrasadas e falhas não restauram cenário encerrado nem apresentam leituras reais como simuladas", async () => {
  const pending = [], unexpected = [];
  const base = api(unexpected);
  const a = page(undefined, (url, options) => new URL(url).pathname === "/api/estimativas"
    ? new Promise(resolve => pending.push(resolve)) : base(url, options));
  a.context.simulateVisit("ceu_limpo","12:00");
  a.context.simulateVisit("falha_painel","13:00");
  await settle();
  assert.equal(pending.length, 2);
  // Sem previsão horária, a série usa a janela 06h-18h e continua simulada.
  pending[1](await response({},429).catch(error => error));
  await settle();
  assert.equal(a.text("m-pot"), lastPower("Paracambi",5,"falha_painel","13:00",{ hourlyForecast:null }));
  assert.match(a.text("data-source"),/Simulação temporária/);
  assert.doesNotMatch(a.text("data-source"),/real|oficial/);
  pending[0](await response(solar(officialSite)));
  await settle();
  assert.equal(a.text("m-pot"), lastPower("Paracambi",5,"falha_painel","13:00",{ hourlyForecast:null }));
  a.context.simulateVisit("nublado","14:00");
  a.context.simulateVisit("encerrar");
  for (const release of pending.slice(2)) release(await response(solar(officialSite)));
  await settle();
  assert.equal(a.text("m-pot"),"210");
  assert.equal(a.visit.simulation(),null);
  assert.deepEqual(unexpected, []);
});

test("Geração, Economia, Painéis e Relatórios usam a mesma série com origem simulada e sem gravação", async () => {
  const session = new Map(), unexpected = [];
  const setup = page(session);
  apply(setup,"Canoas",7);
  setup.visit.selectSimulation("falha_painel","13:00");
  const day = expected("Canoas",7,"falha_painel","13:00");
  const two = value => value.toLocaleString("pt-BR", { minimumFractionDigits:2, maximumFractionDigits:2 });

  const generation = environment({ session, fetcher:api(unexpected) });
  generation.context.initEnergia(true);
  await settle();
  const text = (env, id) => env.document.getElementById(id).textContent;
  assert.equal(text(generation,"m-gen"), two(day.summary.energyKWh));
  assert.match(text(generation,"energy-source"), /Simulação temporária.*Canoas · 3,92 kWp.*Origem: Simulada/);
  assert.equal(text(generation,"gen-legend"), "Potência simulada (kW)");
  assert.equal(generation.activeCharts.get("genChart").data.datasets[0].data.length, day.samples.length);
  assert.match(text(generation,"history-body"), /Simulada/);
  assert.doesNotMatch(text(generation,"history-body"), /Real/);

  const economy = environment({ session, fetcher:api(unexpected) });
  economy.context.initEnergia(false);
  await settle();
  assert.equal(text(economy,"m-eco"), two(day.summary.energyKWh * 1));
  assert.match(text(economy,"energy-source"), /Origem: Simulada/);
  assert.equal(text(economy,"impact-title"), "Economia hoje (simulada)");
  // Sem simulação (filtro de origem ou encerramento), o título volta ao original.
  economy.context.renderEnergia({ ...official, energia_mes:100, custo_kwh:1 });
  assert.equal(text(economy,"impact-title"), "Impacto no mês");
  // Geração não tem o título de Economia e continua com o seu.
  assert.doesNotMatch(require("node:fs").readFileSync(path.join(__dirname, "../../frontend/geracao.html"), "utf8"), /impact-title/);

  const panels = environment({ session, fetcher:api(unexpected) });
  panels.context.initPaineis();
  await settle();
  const last = day.samples.at(-1);
  assert.equal(text(panels,"p-potencia"), watts(last.panels.reduce((sum, panel) => sum + panel.powerW, 0)));
  assert.equal(panels.activeCharts.get("painelBarChart").data.labels.length, 7);
  assert.equal(text(panels,"p-alerta"), "7");
  assert.match(text(panels,"hist-alertas"), /Falha simulada: queda abrupta de geração às/);
  const select = panels.document.getElementById("historico-dispositivo");
  const options = select.children.map(option => option.textContent);
  assert.deepEqual(options, ["ESP32 principal · Real", "Simulador de demonstração · Simulada"]);
  assert.equal(select.children[1].value, "sessao-simulada");
  // "Dispositivos cadastrados" não recebe o simulador: ele existe só no seletor do gráfico por dispositivo.
  assert.match(text(panels,"op-registry"), /ESP32 principal/);
  assert.doesNotMatch(text(panels,"op-registry"), /Simulador de demonstração/);
  select.value = "sessao-simulada";
  await select.dispatch("change");
  await settle();
  assert.equal(panels.activeCharts.get("performanceChart").data.datasets[0].data.length, Math.min(100, day.samples.length));
  assert.equal(panels.calls.some(call => call.url.includes("/api/medicoes") || call.url.includes("00000000-0000-4000-8000-000000000003")), false);

  const reports = environment({ session, fetcher:api(unexpected) });
  reports.context.initRelatorios();
  await settle();
  assert.equal(text(reports,"report-count"), String(Math.min(100, day.samples.length)));
  assert.equal(text(reports,"report-count-label"), "medições simuladas");
  assert.match(text(reports,"report-installation"), /Canoas · 3,92 kWp/);
  assert.match(text(reports,"report-rows"), /Sessão simulada/);
  reports.context.exportarCSV();
  const csv = await reports.blobs[0].text();
  const rows = csv.trim().split("\n").slice(1);
  assert.equal(rows.length, Math.min(100, day.samples.length));
  assert.equal(rows.every(row => row.startsWith('"simulated"')), true);
  assert.doesNotMatch(csv, /"real"/);
  reports.context.exportarPDF();
  assert.equal(reports.pdfs[0].filename, "ecoflow_medicoes_simuladas_ate100.pdf");
  assert.match(reports.pdfs[0].texts.join("\n"), /Origem: simulated/);

  for (const env of [generation, economy, panels, reports]) {
    assert.equal(env.calls.some(call => /\/api\/(dados|simular|modo-simulado|encerrar-simulacao|admin|simulacao\/previa)/.test(call.url)), false);
    assert.equal(env.calls.filter(call => call.options?.method && call.options.method !== "GET")
      .every(call => call.url.endsWith("/api/estimativas/personalizadas")), true);
    assert.equal(env.values.size, 0);
  }
  assert.deepEqual(unexpected, []);
});

test("sessão personalizada sem simulação troca os textos da instalação oficial pelos da sessão", async () => {
  const session = new Map(), unexpected = [];
  apply(page(session),"Canoas",7);
  const text = (env, id) => env.document.getElementById(id).textContent;
  const generation = environment({ session, fetcher:api(unexpected) });
  generation.context.initEnergia(true);
  await settle();
  assert.equal(text(generation,"energy-source"), "Canoas · 3,92 kWp · Sem dispositivo físico · ative Simular dia para ver uma demonstração.");
  assert.match(text(generation,"gen-empty"), /Sem dispositivo físico/);
  const economy = environment({ session, fetcher:api(unexpected) });
  economy.context.initEnergia(false);
  await settle();
  assert.match(text(economy,"energy-source"), /^Canoas · 3,92 kWp/);
  const panels = environment({ session, fetcher:api(unexpected) });
  panels.context.initPaineis();
  await settle();
  assert.match(text(panels,"panels-scope"), /^Canoas · 3,92 kWp · Sem dispositivo físico/);
  assert.equal(text(panels,"status-txt"), "Sem dispositivo físico na sessão");
  assert.deepEqual(panels.document.getElementById("historico-dispositivo").children.map(option => option.textContent), ["ESP32 principal · Real"]);
  assert.equal(text(economy,"impact-title"), "Impacto no mês");
  const reports = environment({ session, fetcher:api(unexpected) });
  reports.context.initRelatorios();
  await settle();
  assert.equal(text(reports,"report-installation"), "Canoas · 3,92 kWp");
  assert.equal(text(reports,"report-count"), "0");
  assert.equal(text(reports,"report-count-label"), "medições na sessão");
  assert.equal(text(reports,"data-source"), "Instalação personalizada — sessão temporária · sem medições");
  assert.equal(text(reports,"report-zone"), timezone);
  assert.match(text(reports,"relatorio-empty"), /Sem dispositivo físico na sessão.*Simular dia/);
  assert.equal(reports.document.getElementById("report-csv").disabled, true);
  assert.equal(reports.document.getElementById("report-pdf").disabled, true);
  assert.equal(reports.document.getElementById("report-device").disabled, true);
  reports.context.exportarCSV();
  assert.equal(reports.blobs.length, 0);
  assert.match(reports.alerts.at(-1), /Sem medições na sessão/);
  for (const env of [generation, economy, panels, reports]) {
    assert.doesNotMatch(text(env,"energy-source") + text(env,"panels-scope") + text(env,"report-installation") + text(env,"data-source")
      + text(env,"report-count-label") + text(env,"relatorio-empty"), /Paracambi|Instalação oficial|medições reais/);
    assert.equal(env.calls.some(call => call.url.endsWith("/api/dados")), false);
  }
  assert.equal(reports.calls.some(call => call.url.includes("/api/medicoes")), false);
  assert.deepEqual(unexpected, []);
});

test("temperatura do ar da série usa o clima atual da instalação personalizada, ou 25 °C quando ele não está disponível", async () => {
  const temperature = async (clima, time = "03:00") => {
    const env = page(new Map(), api([], clima));
    apply(env,"Canoas",7);
    env.context.simulateVisit("ceu_limpo", time);
    await settle();
    return env.text("m-temp");
  };
  const text = value => value.toLocaleString("pt-BR", { minimumFractionDigits:1, maximumFractionDigits:1 });
  assert.equal(await temperature({ temperatura:31, meteorologia:ready }), text(31));
  assert.equal(await temperature({ temperatura:-3, meteorologia:ready }), text(-3));
  // Sem clima, clima atrasado ou sem temperatura numérica: o gerador mantém 25 °C.
  assert.equal(await temperature(null), text(25));
  assert.equal(await temperature({ temperatura:31, meteorologia:{ ...ready, stale:true, status:"delayed" } }), text(25));
  assert.equal(await temperature({ temperatura:null, meteorologia:ready }), text(25));
  // Com geração, a temperatura do painel parte da base do ar, e não de 25 °C.
  const noon = Number((await temperature({ temperatura:31, meteorologia:ready }, "12:00")).replace(",", "."));
  const base = Number((await temperature(null, "12:00")).replace(",", "."));
  assert.ok(Math.abs(noon - base - 6) < 0.2, noon + " " + base);
});

test("Relatórios oficiais mostram o nome da instalação no lugar do identificador", async () => {
  const env = environment({ fetcher:() => response({ data:[], installationId:"00000000-0000-4000-8000-000000000001",
    installationName:"Paracambi, Rio de Janeiro", timezone }) });
  env.context.initRelatorios();
  await settle();
  assert.equal(env.document.getElementById("report-installation").textContent, "Paracambi, Rio de Janeiro");
  assert.equal(env.document.getElementById("report-count-label").textContent, "medições reais");
});

test("sessão corrompida ou sem armazenamento não dispara comandos globais", () => {
  for (const raw of ["{", "null", '{"cenario":"constructor","hora":"12:00"}','{"cenario":"ceu_limpo","hora":"33:00"}']) {
    const a = page(new Map([["ecoflow.simulation.v1",raw]]));
    assert.equal(a.visit.simulation(),null);
    a.context.sessionStorage.setItem = () => {throw new Error("denied");};
    a.context.simulateVisit("nublado","12:00");
    assert.equal(a.calls.length,0);
    assert.equal(a.values.size,0);
    assert.equal(a.alerts.length,1);
  }
});

test("manutenções temporárias ficam na aba e não enviam escrita ao servidor", async () => {
  const a = environment({fetcher:()=>response({data:[]})});
  const el = id => a.document.getElementById(id);
  el("manut-scope").value="visit";
  a.context.initManutencoes();
  el("manut-desc").value = "<svg>Teste";
  await a.context.adicionarManutencao();
  assert.match(el("manut-list").textContent,/<svg>Teste/);
  assert.equal(el("manut-list").querySelector("svg"),null);
  el("manut-list").querySelector("button").onclick();
  el("manut-desc").value = "Revisão";
  await a.context.adicionarManutencao();
  assert.match(el("manut-list").textContent,/Revisão/);
  a.context.confirm = () => true;
  await el("manut-list").querySelectorAll("button")[1].onclick();
  assert.equal(el("manut-list").querySelector(".manut-item"),null);
  assert.equal(a.calls.some(call=>call.options.method),false);
  assert.equal(a.values.size,0);
});

test("leitura simulada da sessão nunca é marcada como antiga; leitura real antiga continua marcada", async () => {
  const sim = page();
  sim.context.simulateVisit("ceu_limpo","03:00");
  await settle();
  // A última amostra é de 03:00, bem anterior ao relógio real: não é uma leitura recebida.
  assert.match(sim.text("telemetry-summary"), /^Potência simulada · /);
  assert.doesNotMatch(sim.text("telemetry-summary"), /leitura antiga/);
  assert.equal(sim.document.getElementById("data-source").dataset.antiga, "false");
  assert.doesNotMatch(sim.text("data-source"), /antiga/i);
  const real = page();
  real.context.atualizarDashboard({ ...official, potencia:210, timestamp:new Date(Date.now() - 10 * 60000).toISOString() });
  assert.match(real.text("telemetry-summary"), /^Potência real · 210 W · leitura antiga$/);
  assert.equal(real.document.getElementById("data-source").dataset.antiga, "true");
});

test("o cabeçalho mostra o nome da instalação em Geração, Economia, Painéis e Relatórios nos três estados", async () => {
  const states = {
    "oficial simulando": { name:"Paracambi", setup:env => env.visit.selectSimulation("ceu_limpo","12:00") },
    "personalizada simulando": { name:"Canoas", setup:env => { apply(env,"Canoas",7); env.visit.selectSimulation("ceu_limpo","12:00"); } },
    "personalizada sem simular": { name:"Canoas", setup:env => apply(env,"Canoas",7) },
  };
  const screens = { Geração:e => e.context.initEnergia(true), Economia:e => e.context.initEnergia(false),
    Painéis:e => e.context.initPaineis(), Relatórios:e => e.context.initRelatorios() };
  for (const [state, { name, setup }] of Object.entries(states)) {
    const session = new Map(), unexpected = [];
    setup(page(session));
    for (const [screen, init] of Object.entries(screens)) {
      const env = environment({ session, fetcher:api(unexpected) });
      const shell = env.document.createElement("span");
      shell.id = "shell-site";
      shell.textContent = "Instalação solar";
      env.document.body.appendChild(shell);
      init(env);
      await settle();
      assert.equal(shell.textContent, name, state + " · " + screen);
    }
  }
});

async function suggestions(fetcher, term = "canoas") {
  const env = environment({ fetcher:(url, options) => url.includes("sugestoes=1") ? fetcher(url) : api()(url, options) });
  env.context.initPrevisao();
  await settle();
  const input = env.document.getElementById("input-cidade");
  input.value = term;
  await input.dispatch("input");
  env.timers.values().next().value?.callback();
  await settle();
  return { env, input, box:() => env.document.getElementById("sugestoes-lista") };
}

test("sugestões de cidade: sucesso lista, limite e falha avisam, lista vazia informa, e o aviso some ao digitar", async () => {
  const ok = await suggestions(() => response({ data:[{ cidade:"Canoas, Rio Grande do Sul", country:"Brasil", lat:-29.9, lon:-51.2 }] }));
  assert.equal(ok.box().querySelectorAll(".sugestao-item").length, 1);
  assert.equal(ok.box().querySelector(".sugestao-aviso"), null);
  const limited = await suggestions(() => response({}, 429));
  assert.equal(limited.box().querySelector(".sugestao-aviso").textContent, "A busca está temporariamente limitada. Aguarde e tente novamente.");
  assert.equal(limited.box().querySelector(".sugestao-item"), null);
  limited.input.value = "canoa";
  await limited.input.dispatch("input");
  assert.equal(limited.box(), null);
  const down = await suggestions(() => response({}, 500));
  assert.equal(down.box().querySelector(".sugestao-aviso").textContent, "Busca indisponível. Tente novamente.");
  for (const empty of [() => response({ data:[] }), () => response({}, 404)]) {
    const none = await suggestions(empty);
    assert.equal(none.box().querySelector(".sugestao-aviso").textContent, "Nenhuma cidade encontrada.");
  }
  // Menos de 3 letras não consulta a busca e não mostra aviso.
  const short = await suggestions(() => response({ data:[] }), "ca");
  assert.equal(short.box(), null);
  assert.equal(short.env.calls.some(call => call.url.includes("sugestoes=1")), false);
});

// ── Acabamento visual e textual ──
const BRT = (hora, minuto = 0, segundo = 0) => Date.UTC(2026, 11, 17, hora + 3, minuto, segundo);
function ticksDoEixo(env, instantes) {
  const eixo = env.context.eixoAmostras(instantes, timezone);
  const escala = { min:eixo.min, max:eixo.max, ticks:[] };
  eixo.afterBuildTicks(escala);
  return { eixo, rotulos:Array.from(escala.ticks, marca => eixo.ticks.callback(marca.value)) };
}

test("eixo de horário usa horas cheias, sem segundos, em séries curtas e longas", () => {
  const env = environment();
  const dia = Array.from({ length:145 }, (_, i) => BRT(0) + i * 300000);
  assert.deepEqual(ticksDoEixo(env, dia).rotulos, ["00:00", "03:00", "06:00", "09:00", "12:00"]);
  // Série que começa fora da hora cheia (06:33:20): as marcas continuam nas horas cheias.
  const quebrada = Array.from({ length:13 }, (_, i) => BRT(6, 33, 20) + i * 300000);
  assert.deepEqual(ticksDoEixo(env, quebrada).rotulos, ["07:00"]);
  // Sem hora cheia no intervalo: mantém as marcas do gráfico, mas o rótulo não tem segundos.
  const curta = ticksDoEixo(env, [BRT(6, 33, 20), BRT(6, 40, 0)]);
  assert.equal(curta.eixo.ticks.callback(BRT(6, 33, 20)), "06:33");
  const longa = ticksDoEixo(env, [BRT(0) - 3 * 86400000, BRT(0)]);
  assert.ok(longa.rotulos.length >= 2 && longa.rotulos.every(rotulo => /^\d\d\/\d\d( \d\d:00)?$/.test(rotulo)), longa.rotulos.join(","));
  for (const rotulo of [...ticksDoEixo(env, dia).rotulos, ...longa.rotulos]) assert.doesNotMatch(rotulo, /\d:\d\d:\d\d/);
});

test("gráfico de potência da simulação usa o eixo de horas cheias", async () => {
  const session = new Map();
  const setup = page(session);
  setup.visit.selectSimulation("ceu_limpo", "12:00");
  const env = environment({ session, fetcher:api() });
  env.context.initEnergia(true);
  await settle();
  const x = env.activeCharts.get("genChart").config.options.scales.x;
  const escala = { min:BRT(0), max:BRT(12), ticks:[] };
  x.afterBuildTicks(escala);
  assert.deepEqual(Array.from(escala.ticks, marca => x.ticks.callback(marca.value)), ["00:00", "03:00", "06:00", "09:00", "12:00"]);
});

test("mensagemSemPrefixo remove só o prefixo que repete o rótulo de severidade", () => {
  const { mensagemSemPrefixo } = environment().context;
  assert.equal(mensagemSemPrefixo("Falha", "Falha simulada: queda abrupta de geração às 11:00"), "Queda abrupta de geração às 11:00");
  assert.equal(mensagemSemPrefixo("Falha", "Falha: sensor sem resposta"), "Sensor sem resposta");
  assert.equal(mensagemSemPrefixo("Atenção", "Atenção - temperatura alta"), "Temperatura alta");
  assert.equal(mensagemSemPrefixo("Falha", "Falha de comunicação com o painel"), "Falha de comunicação com o painel");
  assert.equal(mensagemSemPrefixo("Falha", "Queda abrupta"), "Queda abrupta");
});

test("campos da projeção usam pt-BR: formatação com poucas casas e leitura de vírgula e ponto", () => {
  const { campoDecimal, lerDecimal } = environment().context;
  assert.equal(campoDecimal(389.4751, 1), "389,5");
  assert.equal(campoDecimal(0.95, 4), "0,95");
  assert.equal(campoDecimal(16000, 2), "16000");
  assert.equal(campoDecimal(1234.5, 1), "1234,5");
  assert.equal(campoDecimal(null, 1), "");
  assert.equal(lerDecimal("389,5"), 389.5);
  assert.equal(lerDecimal("1.234,5"), 1234.5);
  assert.equal(lerDecimal("1.234"), 1234);
  assert.equal(lerDecimal("389.5"), 389.5);
  for (const invalido of ["", "abc", "Infinity", "1,2,3"]) assert.ok(Number.isNaN(lerDecimal(invalido)), invalido);
  const env = environment({ session:new Map() });
  env.visit = env.context.EcoFlowVisit;
  env.visit.apply({ name:"Canoas", panelCount:7, panelPowerWp:560, timezone, ...sites.Canoas, investment:15000.5, tariffPerKwh:0.95, performanceRatio:0.85 }, { installedPowerW:3920 });
  env.context.initEconomia();
  assert.equal(env.document.getElementById("inp-investimento").value, "15000,5");
  assert.equal(env.document.getElementById("inp-tarifa").value, "0,95");
  env.document.getElementById("inp-geracao").value = "389,5";
  env.context.calcularROI();
  assert.match(env.document.getElementById("roi-resultado").textContent, /Economia estimada\/mês/);
  assert.match(env.document.getElementById("roi-resultado").textContent, /R\$ 370,03/);
});

test("recalcular a projeção atualiza o gráfico no lugar, sem recriá-lo nem reiniciar a animação", () => {
  const env = environment();
  env.context.initEconomia();
  const entradas = (investimento, tarifa, geracao) => {
    env.document.getElementById("inp-investimento").value = investimento;
    env.document.getElementById("inp-tarifa").value = tarifa;
    env.document.getElementById("inp-geracao").value = geracao;
    env.context.calcularROI();
  };
  entradas("10000", "1", "100");
  entradas("12000", "1,1", "150");
  const graficos = env.charts.filter(grafico => grafico.canvas.id === "roiChart");
  assert.equal(graficos.length, 1);
  assert.equal(graficos[0].destroyed, false);
  assert.deepEqual(graficos[0].updates, ["none"]);
  assert.equal(graficos[0].data.datasets[0].data[0], 12000);
  assert.equal(graficos[0].data.datasets[1].data[1], 1980);
});

test("Painéis com simulação na instalação oficial sem placas explica o motivo; com placas mantém os painéis", async () => {
  const mensagem = "A instalação oficial não tem placas cadastradas. Personalize a instalação para ver a telemetria por painel.";
  const semPlacas = { ...officialSite, panelCount:null, panelPowerWp:null };
  const fetcher = site => (url, options) => new URL(url).pathname === "/api/instalacoes" ? response({ data:[site] }) : api()(url, options);
  const session = new Map();
  page(session).visit.selectSimulation("ceu_limpo", "12:00");
  const vazio = environment({ session, fetcher:fetcher(semPlacas) });
  vazio.context.initPaineis();
  await settle();
  assert.equal(vazio.document.getElementById("status-txt").textContent, mensagem);
  assert.equal(vazio.document.getElementById("paineis-detalhe").textContent, mensagem);
  assert.doesNotMatch(vazio.document.getElementById("status-txt").textContent, /Sem telemetria individual/);
  assert.equal(vazio.document.getElementById("estados-empty").textContent, "Sem placas cadastradas.");
  const comPlacas = environment({ session, fetcher:fetcher(officialSite) });
  comPlacas.context.initPaineis();
  await settle();
  assert.equal(comPlacas.document.getElementById("status-txt").textContent, "Painéis simulados com leituras normais");
  assert.equal(comPlacas.activeCharts.get("painelBarChart").data.labels.length, 5);
  assert.notEqual(comPlacas.document.getElementById("paineis-detalhe").textContent, mensagem);
});

test("Tentar novamente mostra \"Tentando…\", desabilita durante a chamada e volta ao normal", async () => {
  let liberar, pendente = false;
  const env = environment({ fetcher:() => pendente ? new Promise(resolver => { liberar = resolver; }) : response({ erro:"Banco indisponível" }, 503) });
  env.context.initDashboard();
  await flush();
  const botao = env.document.getElementById("dash-retry");
  botao.textContent = "Tentar novamente";
  assert.equal(botao.hidden, false);
  pendente = true;
  const clique = botao.dispatch("click");
  await flush();
  assert.equal(botao.textContent, "Tentando…");
  assert.equal(botao.disabled, true);
  liberar(await response(official));
  await clique;
  await flush();
  for (const espera of env.timers.values()) if (espera.delay > 0 && espera.delay <= 400) espera.callback();
  assert.equal(botao.textContent, "Tentar novamente");
  assert.equal(botao.disabled, false);
});

test("o botão da previsão continua visível e desabilitado enquanto tenta de novo", async () => {
  let pendente = false;
  const env = environment({ fetcher:url => url.includes("/api/buscar-cidade/") ? (pendente ? new Promise(() => {}) : response({}, 502)) : response({}, 502) });
  env.context.initPrevisao();
  await flush();
  const botao = env.document.getElementById("weather-retry");
  botao.textContent = "Tentar novamente";
  assert.equal(botao.hidden, false);
  pendente = true;
  botao.dispatch("click");
  await flush();
  assert.equal(botao.hidden, false, "não pode sumir enquanto tenta");
  assert.equal(botao.disabled, true);
  assert.equal(botao.textContent, "Tentando…");
});

test("a barra de simulação do cabeçalho é montada na abertura, antes da primeira resposta da API", () => {
  const session = new Map([["ecoflow.simulation.v1", JSON.stringify({ cenario:"falha_painel", hora:"12:00" })]]);
  const env = environment({ session });
  env.context.initDashboard();
  assert.equal(env.document.getElementById("simulation-state").hidden, false);
  assert.match(env.document.getElementById("simulation-state").textContent, /Simulação temporária.*Falha no painel · 12:00/);
  assert.equal(env.document.getElementById("sim-stop").hidden, false);
});

test("o cabeçalho não reserva altura: sem simulação e com simulação não recebe minHeight", () => {
  for (const session of [new Map(), new Map([["ecoflow.simulation.v1", JSON.stringify({ cenario:"falha_painel", hora:"12:00" })]])]) {
    const env = environment({ session });
    const escritas = [];
    const cabecalho = { style: new Proxy({}, { set(alvo, chave, valor) { escritas.push(chave); alvo[chave] = valor; return true; } }),
      getBoundingClientRect() { escritas.push("medido"); return { height: 123 }; } };
    const original = env.document.querySelector.bind(env.document);
    env.document.querySelector = seletor => seletor === ".board-heading" ? cabecalho : original(seletor);
    env.context.initDashboard();
    env.context.atualizarControlesSimulacao();
    assert.equal(typeof env.context.reservarAlturaDoCabecalho, "undefined");
    assert.deepEqual(escritas, []);
    assert.equal(cabecalho.style.minHeight, undefined);
  }
});

test("textos compostos têm separador: observação do clima e contagem de amostras", () => {
  const env = environment();
  const previsao = weather();
  env.context.atualizarEstadoClimaDash(previsao.clima, previsao.meteorologia);
  assert.match(env.document.getElementById("weather-observation").textContent, /^· Observação: /);
  const fs = require("node:fs");
  assert.match(fs.readFileSync(path.join(__dirname, "../../frontend/geracao.html"), "utf8"), /Amostras do período: <span id="history-count">/);
  assert.match(fs.readFileSync(path.join(__dirname, "../../frontend/overview.css"), "utf8"), /#telemetry-summary:not\(\[hidden\]\)\+#urgent-alerts:not\(\[hidden\]\)::before/);
});

// ── Idade do dado quando o provedor limita (fase 1) ──
function withSolarView(env) {
  require("node:vm").runInContext(require("node:fs").readFileSync(path.join(__dirname, "../../frontend/solar-view.js"), "utf8"),
    env.context, { filename:"frontend/solar-view.js" });
  return env.context.EcoFlowSolar;
}
const clock = (value, zone = timezone) => new Intl.DateTimeFormat("pt-BR", { timeZone:zone, hour:"2-digit", minute:"2-digit" }).format(new Date(value));

test("dado antigo começa com \"Dados de HH:MM\" (com dia e mês em outro dia) e mantém limite e próxima tentativa", () => {
  const solarView = withSolarView(environment());
  const now = Date.now(), old = new Date(now - 48 * 3600000);
  const limited = { source:"Open-Meteo", stale:true, status:"rate_limited", fetchedAt:new Date(now).toISOString(),
    retryAt:new Date(now + 3 * 3600000).toISOString() };
  const sameDay = solarView.scheduleText(limited, timezone, "Última atualização");
  assert.equal(sameDay[0], "Dados de " + clock(now));
  assert.equal(sameDay[1], "Limite temporário do Open-Meteo");
  assert.match(sameDay[2], /^Nova tentativa a partir de \d{2}\/\d{2}, \d{2}:\d{2}$/);
  const otherDay = solarView.scheduleText({ ...limited, fetchedAt:old.toISOString() }, timezone, "Última atualização");
  assert.match(otherDay[0], /^Dados de \d{2}\/\d{2} às \d{2}:\d{2}$/);
  assert.equal(otherDay[0].slice(-5), clock(old));
  // No clima, a hora da observação vale mais que a da consulta.
  const observed = new Date(now - 20 * 60000).toISOString();
  assert.equal(solarView.scheduleText({ ...limited, observedAt:observed }, timezone)[0], "Dados de " + clock(observed));
  // Dado em dia continua com o texto de sempre; sem fetchedAt não há rótulo de idade.
  assert.match(solarView.scheduleText({ ...limited, stale:false, status:"ready" }, timezone, "Última atualização")[0], /^Última atualização em \d{2}\/\d{2}/);
  assert.equal(solarView.scheduleText({ ...limited, fetchedAt:null }, timezone).some(text => text.startsWith("Dados de")), false);
});

// Observação feita agora: "Dados de HH:MM" sem dia, já que é do mesmo dia.
const observedClima = { cidade:"Canoas", icone:"01d", temperatura:27, descricao:"Céu limpo", umidade:50, vento:9, nebulosidade:5, fator_geracao:1,
  observedAt:new Date().toISOString() };
const personalizada = (name, latitude) => ({ name, panelCount:10, panelPowerWp:560, timezone, latitude, longitude:-51.18, investment:10000, tariffPerKwh:1, performanceRatio:0.85 });
function projectionFetcher(mode) {
  return (url, options = {}) => {
    if (mode.fail) return Promise.resolve({ ok:false, status:mode.fail, headers:{ get:() => mode.retryAfter ?? null }, json:async () => ({}) });
    return api([], observedClima)(url, options);
  };
}

test("projeção do visitante: se o POST falhar, devolve o último resultado bom da sessão marcado como antigo", async () => {
  const mode = {};
  const env = page(undefined, projectionFetcher(mode));
  const settings = personalizada("Canoas", -29.92);
  const good = await env.visit.project({ ...settings, installedPowerW:5600 });
  assert.equal(good.meteorologia.stale, false);
  assert.equal(good.meteorologia.observedAt, observedClima.observedAt);
  assert.equal(good.servedFromSession, undefined);
  assert.ok(env.session.has("ecoflow.visit.last.v1"));
  mode.fail = 502; mode.retryAfter = "10800";
  const before = Date.now();
  const old = await env.visit.project({ ...settings, installedPowerW:5600 });
  assert.equal(old.servedFromSession, true);
  for (const status of [old.meteorologia, old.previsao_meteorologia, old.solar.meteorologia]) {
    assert.equal(status.stale, true);
    assert.equal(status.status, "rate_limited");
    assert.equal(status.fetchedAt, ready.fetchedAt);
    assert.ok(Date.parse(status.retryAt) >= before + 10800000 - 1000);
  }
  assert.equal(old.solar.stale, true);
  assert.equal(old.solar.current, null);
  assert.equal(old.solar.monthlyProjectionKWh, null);
  assert.equal(old.clima.temperatura, 27);
  assert.equal(old.clima.meteorologia.stale, true);
  // A mesma resposta antiga vira "Dados de HH:MM" na tela.
  const text = withSolarView(env).scheduleText(old.clima.meteorologia, timezone, "Última atualização");
  assert.equal(text[0], "Dados de " + clock(observedClima.observedAt));
  assert.equal(text[1], "Limite temporário do Open-Meteo");
  // Falha sem Retry-After: "Falha na atualização", sem prazo inventado.
  mode.retryAfter = null; mode.fail = 500;
  const failed = await env.visit.project({ ...settings, installedPowerW:5600 });
  assert.equal(failed.meteorologia.status, "failed");
  assert.equal(failed.meteorologia.retryAt, null);
  // Outra configuração não tem resultado anterior: o erro continua chegando a quem chamou.
  await assert.rejects(env.visit.project({ ...personalizada("Recife", -8.05), installedPowerW:5600 }), error => error.status === 500);
});

test("o último resultado guardado respeita a sessão: poucas entradas, só desta aba e removido ao restaurar", async () => {
  const mode = {};
  const env = page(undefined, projectionFetcher(mode));
  for (const latitude of [-29.1, -29.2, -29.3, -29.4, -29.5]) await env.visit.project({ ...personalizada("Canoas", latitude), installedPowerW:5600 });
  const saved = JSON.parse(env.session.get("ecoflow.visit.last.v1"));
  assert.equal(Object.keys(saved).length, 3);
  assert.deepEqual([...env.session.keys()].sort(), ["ecoflow.visit.last.v1"]);
  assert.equal(env.values.size, 0);
  env.visit.restore();
  assert.equal(env.session.has("ecoflow.visit.last.v1"), false);
  mode.fail = 502;
  await assert.rejects(env.visit.project({ ...personalizada("Canoas", -29.5), installedPowerW:5600 }), error => error.status === 502);
});

const cityFetcher = mode => url => url.includes("/api/buscar-cidade/")
  ? (mode.fail ? Promise.resolve({ ok:false, status:mode.fail, headers:{ get:() => mode.retryAfter ?? null }, json:async () => ({}) })
    : response({ ...weather("Lisboa", 38.72, -9.14), clima:{ ...weather().clima, cidade:"Lisboa", observedAt:new Date().toISOString() } }))
  : response(weather());

test("Clima e previsão: consulta de cidade que falha mostra o último resultado da mesma localização com \"Dados de HH:MM\"", async () => {
  const mode = {};
  const env = environment({ fetcher:cityFetcher(mode) });
  withSolarView(env);
  env.context.initPrevisao();
  await settle();
  const input = env.document.getElementById("input-cidade");
  input.value = "Lisboa";
  await env.context.buscarCidade();
  await settle();
  assert.equal(env.document.getElementById("clima-cidade-nome").textContent, "Lisboa");
  assert.ok(env.session.has("ecoflow.clima.last.v1"));
  mode.fail = 502; mode.retryAfter = "7200";
  input.value = "Lisboa";
  await env.context.buscarCidade();
  await settle();
  const status = env.document.getElementById("ultima-atualizacao").textContent;
  assert.match(status, /Dados de \d{2}:\d{2}/);
  assert.match(status, /Limite temporário do Open-Meteo/);
  assert.match(status, /Nova tentativa a partir de/);
  assert.equal(env.document.getElementById("clima-cidade-nome").textContent, "Lisboa");
  assert.notEqual(env.document.getElementById("clima-desc-big").textContent, "Consulta indisponível.");
  assert.equal(env.document.getElementById("weather-retry").hidden, false);
  // Outra localização, sem nada guardado, não recebe os dados de Lisboa.
  input.value = "Recife";
  await env.context.buscarCidade();
  await settle();
  assert.match(env.document.getElementById("clima-desc-big").textContent, /^O Open-Meteo está limitando/);
});

test("sem nenhum dado anterior: limite do servidor mostra a próxima tentativa; sem prazo mantém \"Consulta indisponível.\"", async () => {
  const limited = environment({ fetcher:() => Promise.resolve({ ok:false, status:502, headers:{ get:() => "600" }, json:async () => ({}) }) });
  limited.context.initPrevisao();
  await settle();
  const message = limited.document.getElementById("clima-desc-big").textContent;
  assert.match(message, /^O Open-Meteo está limitando as consultas do servidor\. Nova tentativa a partir de \d{2}:\d{2}$/);
  const expected = [clock(Date.now() + 600000), clock(Date.now() + 660000), clock(Date.now() + 540000)];
  assert.ok(expected.includes(message.slice(-5)), message);
  for (const id of ["forecast-7", "horarios-list", "hora-vazia", "impacto-vazio"]) assert.equal(limited.document.getElementById(id).textContent, message);
  for (const status of [502, 500]) {
    const plain = environment({ fetcher:() => Promise.resolve({ ok:false, status, headers:{ get:() => null }, json:async () => ({}) }) });
    plain.context.initPrevisao();
    await settle();
    assert.equal(plain.document.getElementById("clima-desc-big").textContent, "Consulta indisponível.");
  }
  // O 429 do próprio servidor (limite de requisições) não é o limite do Open-Meteo.
  const own = environment({ fetcher:() => Promise.resolve({ ok:false, status:429, headers:{ get:() => "30" }, json:async () => ({}) }) });
  own.context.initPrevisao();
  await settle();
  assert.equal(own.document.getElementById("clima-desc-big").textContent, "Consulta indisponível.");
});

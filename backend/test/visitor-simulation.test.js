const test = require("node:test");
const assert = require("node:assert/strict");
const { environment, flush, response } = require("./frontend.test");
const { simulationReading } = require("../src/services/simulation");

const official = { origem:"real", instalacao_nome:"Paracambi", timezone:"America/Sao_Paulo",
  potencia_instalada:2800, potencia:210, dados_disponiveis:true, alertas:[], historico_hoje:[] };
function page(session, fetcher = (url, options) => {
  assert.ok(url.endsWith("/api/simulacao/previa"));
  const {cenario,hora,installedPowerW} = JSON.parse(options.body);
  return response({source:"simulated",temporary:true,...simulationReading(installedPowerW,cenario,hora)});
}) {
  const env = environment({session,fetcher});
  env.visit = env.context.EcoFlowVisit;
  env.text = id => env.document.getElementById(id).textContent;
  env.context.atualizarDashboard(official);
  return env;
}
function apply(env, name, panelCount) {
  env.visit.apply({name, panelCount, panelPowerWp:560, timezone:official.timezone, latitude:-20, longitude:-43,
    investment:10000, tariffPerKwh:1, performanceRatio:0.85}, {installedPowerW:2800});
}

test("simular na aba usa apenas a prévia sem credenciais e separa dois visitantes", async () => {
  const a = page(), b = page();
  apply(a,"Canoas",10);
  apply(b,"Recife",5);
  a.context.simulateVisit("ceu_limpo","12:00");
  b.context.simulateVisit("nublado","15:00");
  await flush();
  assert.equal(a.text("m-pot"),"5.600");
  assert.equal(b.text("m-pot"),"495");
  for (const env of [a,b]) {
    assert.equal(env.calls.length,1);
    assert.ok(env.calls[0].url.endsWith("/api/simulacao/previa"));
    assert.deepEqual(Object.keys(env.calls[0].options.headers),["Content-Type"]);
    assert.equal(env.document.getElementById("sim-auth-dialog"),null);
    assert.equal(env.values.size,0);
    assert.match(env.text("simulation-state"),/Simulação temporária — somente nesta sessão/);
    assert.doesNotMatch(env.text("data-source"),/última leitura|real|oficial/);
  }
  a.context.simulateVisit("falha_painel","12:00");
  await flush();
  assert.equal(a.text("m-pot"),"560");
  assert.equal(b.text("m-pot"),"495");
  assert.equal(b.visit.simulation().hora,"15:00");
  assert.equal(official.potencia,210);
});

test("navegação e F5 recuperam os dois estados, encerrar preserva a instalação e restaurar encerra ambos", async () => {
  const a = page();
  apply(a,"Canoas",10);
  a.context.simulateVisit("nublado","12:00");
  await flush();
  const reload = page(a.session);
  await flush();
  assert.equal(reload.text("m-pot"),"1.400");
  assert.match(reload.text("monitoring-scope"),/Canoas/);
  reload.context.simulateVisit("encerrar");
  assert.equal(reload.text("m-pot"),"210");
  assert.equal(reload.visit.current().installedPowerW,5600);
  assert.equal(reload.visit.simulation(),null);
  reload.context.simulateVisit("ceu_limpo","12:00");
  reload.visit.restore();
  const restored = page(a.session);
  assert.equal(restored.visit.current(),null);
  assert.equal(restored.visit.simulation(),null);
  assert.equal(restored.calls.length,0);
  assert.equal(restored.text("installed-power"),"2.800 W");
});

test("evento oficial não recalcula prévia nem substitui cenário, encerramento mostra a última telemetria", async () => {
  const a = page();
  a.context.simulateVisit("ceu_limpo","00:00");
  await flush();
  for (let i=1;i<=5;i++) a.context.atualizarDashboard({...official,potencia:300+i});
  assert.equal(a.text("m-pot"),"0");
  assert.equal(a.calls.length,1);
  assert.equal(a.text("eff-pct"),"0%");
  a.context.simulateVisit("encerrar");
  assert.equal(a.text("m-pot"),"305");
  assert.equal(a.calls.length,1);
  assert.equal(page().visit.simulation(),null);
});

test("respostas atrasadas e falhas não restauram cenário encerrado nem apresentam leituras reais como artificiais", async () => {
  let release;
  const a = page(undefined, () => new Promise(resolve => { release = resolve; }));
  a.context.simulateVisit("ceu_limpo","12:00");
  const first = release;
  a.context.simulateVisit("falha_painel","13:00");
  release(response({},429));
  await flush();
  first(response({temporary:true,source:"simulated",...simulationReading(2800,"ceu_limpo","12:00")}));
  await flush();
  assert.equal(a.text("m-pot"),"—");
  assert.match(a.text("data-source"),/indisponível/);
  a.context.simulateVisit("nublado","14:00");
  a.context.simulateVisit("encerrar");
  release(response({temporary:true,source:"simulated",...simulationReading(2800,"nublado","14:00")}));
  await flush();
  assert.equal(a.text("m-pot"),"210");
  assert.equal(a.visit.simulation(),null);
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

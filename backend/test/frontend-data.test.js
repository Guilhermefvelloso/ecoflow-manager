const test = require("node:test");
const assert = require("node:assert/strict");
const { environment, flush, response, weather } = require("./frontend.test.js");

const deviceId = "11111111-1111-4111-8111-111111111111";
const installationId = "22222222-2222-4222-8222-222222222222";

function snapshot(overrides = {}) {
  return {
    ...weather(), installation_id:installationId, device_id:null, origem:"real", timestamp:null,
    dados_disponiveis:false, tensao:null, corrente:null, potencia:null, temperatura_painel:null,
    eficiencia:null, energia_hoje:null, energia_mes:null, potencia_instalada:2800, custo_kwh:0.95,
    paineis:[], alertas:[], historico_alertas:[], historico_hoje:[], heatmap:[], ...overrides
  };
}
function measurement(overrides = {}) {
  return {
    id:"reading-1", installationId, deviceId, source:"real", measuredAt:"2026-11-17T12:30:00.000Z",
    receivedAt:"2026-11-17T12:30:01.000Z", voltageV:24, currentA:2, powerW:48, temperatureC:32,
    ...overrides
  };
}
async function authorize(env, key = "test-admin-key") {
  const dialog = env.document.getElementById("sim-auth-dialog");
  assert.ok(dialog, "a gravação precisa solicitar autorização");
  env.document.getElementById("sim-admin-key").value = key;
  await dialog.querySelector("form").dispatch("submit");
}

function mostrarDashboardEGeracao(env, dados) {
  env.context.atualizarDashboard(dados);
  env.context.atualizarGeracao(dados);
}

test("dashboard vazio exibe ausência de dados sem transformar null em zero", () => {
  const env = environment();
  assert.doesNotThrow(() => mostrarDashboardEGeracao(env, snapshot()));
  for (const id of ["m-pot", "m-gen", "m-mes", "m-eco", "m-temp", "m-co2", "eff-pct"]) {
    assert.equal(env.document.getElementById(id).textContent, "—", id);
  }
  assert.equal(env.document.getElementById("v-val").textContent, "— V");
  assert.equal(env.document.getElementById("i-val").textContent, "— A");
  assert.match(env.document.getElementById("data-source").textContent, /aguardando medições/);
  assert.equal(env.activeCharts.get("genChart").data.datasets[0].data.length, 0);
  assert.doesNotMatch(env.document.body.textContent, /NaN|Infinity|Todos OK/);
});

test("dashboard preserva zero real e plota somente amostras da API", () => {
  const env = environment();
  mostrarDashboardEGeracao(env, snapshot({ dados_disponiveis:true, timestamp:"2026-11-17T12:30:00Z",
    tensao:0, corrente:0, potencia:0, temperatura_painel:0, eficiencia:0,
    historico_hoje:[{ hora:"09:30", real:0, estimado:null }, { hora:"09:31", real:0.048, estimado:null }] }));
  assert.equal(env.document.getElementById("m-pot").textContent, "0");
  assert.equal(env.document.getElementById("m-gen").textContent, "—");
  assert.deepEqual(Array.from(env.activeCharts.get("genChart").data.datasets[0].data), [0,0.048]);
  assert.match(env.document.getElementById("data-source").textContent, /Medições reais.*última leitura/);
  env.context.setView("semana");
  assert.equal(env.activeCharts.get("genChart").data.labels.length, 0);
  assert.match(env.document.getElementById("gen-empty").textContent, /Agregados.*não estão disponíveis/);
  env.context.setView("mes");
  assert.equal(env.activeCharts.get("genChart").data.labels.length, 0);
  env.context.setView("hoje");
  assert.equal(env.activeCharts.get("genChart").data.labels.length, 2);
});

test("mudança de origem rotula simulação e limpa séries ao voltar para real vazio", () => {
  const env = environment();
  mostrarDashboardEGeracao(env, snapshot({ origem:"simulated", dados_disponiveis:true, potencia:100,
    historico_hoje:[{ hora:"10:00", real:0.1 }] }));
  assert.match(env.document.getElementById("data-source").textContent, /SIMULAÇÃO/);
  assert.match(env.activeCharts.get("genChart").data.datasets[0].label, /simulada/);
  mostrarDashboardEGeracao(env, snapshot());
  assert.doesNotMatch(env.document.getElementById("data-source").textContent, /SIMULAÇÃO/);
  assert.equal(env.activeCharts.get("genChart").data.datasets[0].data.length, 0);
  assert.equal(env.document.getElementById("m-pot").textContent, "—");
});

test("painéis sem medição ficam vazios; falhas atualizam cards e contadores", async () => {
  let data = snapshot();
  const env = environment({ fetcher:url => response(url.endsWith("/api/dados") ? data : { data:[] }) });
  env.context.initPaineis();
  await flush();
  assert.equal(env.document.getElementById("p-ok").textContent, "—");
  assert.equal(env.document.getElementById("p-potencia").textContent, "—");
  assert.equal(env.activeCharts.get("painelBarChart").data.labels.length, 0);
  assert.equal(env.activeCharts.get("performanceChart").data.datasets.length, 0);
  assert.equal(env.document.getElementById("paineis-detalhe").querySelectorAll(".painel-detalhe").length, 0);
  data = snapshot({ dados_disponiveis:true, paineis:[{ id:"Painel real", device_id:deviceId, potencia:30, eficiencia:12, status:"erro" }] });
  env.intervals.find(item => item.delay === 5000).callback();
  await flush();
  assert.equal(env.document.getElementById("p-alerta").textContent, "1");
  assert.match(env.document.getElementById("status-txt").textContent, /alerta ou falha/);
  assert.match(env.document.getElementById("paineis-detalhe").textContent, /Painel real.*Falha/);
  data = snapshot();
  env.intervals.find(item => item.delay === 5000).callback();
  await flush();
  assert.equal(env.document.getElementById("p-alerta").textContent, "—");
  assert.equal(env.activeCharts.get("painelBarChart").data.datasets[0].data.length, 0);
  assert.doesNotMatch(env.document.getElementById("paineis-detalhe").textContent, /Painel real/);
});

test("manutenção usa dispositivos cadastrados e reaparece ao recarregar pelo servidor", async () => {
  const records = [];
  const fetcher = (url, options) => {
    if (url.endsWith("/api/dispositivos")) return response({ data:[{ id:deviceId, name:"Medidor real", source:"real" }, { id:"simulated-id", name:"Demo", source:"simulated" }] });
    if (options?.method === "POST") { records.push({ id:"maintenance-1", ...JSON.parse(options.body) }); return response(records[0], 201); }
    return response({ data:records });
  };
  const env = environment({ fetcher });
  env.context.initManutencoes();
  await flush();
  const select = env.document.getElementById("manut-painel");
  assert.equal(select.children.length, 2);
  assert.equal(select.children[1].value, deviceId);
  select.value = deviceId;
  env.document.getElementById("manut-desc").value = "Limpeza realizada";
  env.document.getElementById("manut-data").value = "2026-11-16";
  const pending = env.context.adicionarManutencao();
  await authorize(env);
  await pending;
  const post = env.calls.find(call => call.options?.method === "POST");
  assert.equal(post.options.headers["X-Admin-Key"], "test-admin-key");
  assert.deepEqual(JSON.parse(post.options.body), { description:"Limpeza realizada", performedAt:"2026-11-16", deviceId });
  assert.equal(env.values.size, 0);
  const second = environment({ fetcher });
  second.context.initManutencoes();
  await flush();
  assert.match(second.document.getElementById("manut-list").textContent, /16\/11\/2026.*Limpeza realizada/);
});

test("manutenção cancelada ou rejeitada por 401 preserva formulário e não cria registro", async () => {
  const env = environment({ fetcher:(url, options) => options?.method === "POST" ? response({}, 401) : response({ data:[] }) });
  env.context.initManutencoes();
  await flush();
  env.document.getElementById("manut-desc").value = "Registro em revisão";
  let pending = env.context.adicionarManutencao();
  await env.document.getElementById("sim-auth-dialog").dispatch("cancel");
  await pending;
  assert.equal(env.calls.filter(call => call.options?.method === "POST").length, 0);
  pending = env.context.adicionarManutencao();
  await authorize(env, "wrong-key");
  await pending;
  assert.equal(env.document.getElementById("manut-desc").value, "Registro em revisão");
  assert.match(env.document.getElementById("manut-status").textContent, /inválida|não autorizado/);
  assert.equal(env.document.getElementById("manut-list").querySelectorAll(".manut-item").length, 0);
  assert.equal(env.values.size, 0);
});

test("rascunho legado só preenche formulário por ação explícita e nunca é apagado", async () => {
  const raw = JSON.stringify([{ data:"16/11/2026", desc:"Inspeção antiga", painel:"P3" }]);
  const env = environment({ storage:{ manutencoes:raw }, fetcher:() => response({ data:[] }) });
  env.context.initManutencoes();
  await flush();
  assert.equal(env.document.getElementById("manut-desc").value, "");
  assert.equal(env.document.getElementById("manut-list").querySelectorAll(".manut-item").length, 0);
  await env.document.getElementById("manut-rascunhos").querySelector("button").click();
  assert.equal(env.document.getElementById("manut-desc").value, "Inspeção antiga");
  assert.equal(env.document.getElementById("manut-data").value, "2026-11-16");
  assert.equal(env.document.getElementById("manut-painel").value, "");
  assert.equal(env.calls.some(call => call.options?.method === "POST"), false);
  assert.equal(env.values.get("manutencoes"), raw);
});

test("relatórios vazios não inventam medições ou exportações", async () => {
  const env = environment({ fetcher:() => response({ data:[], limit:100, offset:0 }) });
  env.context.initRelatorios();
  await flush();
  assert.equal(env.document.getElementById("report-count").textContent, "0");
  assert.equal(env.activeCharts.get("geracaoMensalChart").data.datasets[0].data.length, 0);
  assert.equal(env.document.getElementById("report-csv").disabled,true);
  assert.equal(env.document.getElementById("report-pdf").disabled,true);
  env.context.exportarCSV(); env.context.exportarPDF();
  assert.equal(env.blobs.length, 0);
  assert.equal(env.pdfs.length, 0);
  assert.equal(env.alerts.every(message => /Nenhuma medição real/.test(message)), true);
});

test("CSV e PDF exportam medições reais brutas e identificam escopo e período", async () => {
  const rows = [measurement(), measurement({ id:"zero", powerW:0, measuredAt:"2026-11-17T12:29:00.000Z" }), measurement({ id:"simulation", source:"simulated", powerW:99999 })];
  const env = environment({ fetcher:() => response({ data:rows, limit:100, offset:0 }) });
  env.context.initRelatorios();
  await flush();
  assert.match(env.calls[0].url, /\/api\/medicoes\?source=real&limit=100$/);
  assert.deepEqual(Array.from(env.activeCharts.get("geracaoMensalChart").data.datasets[0].data), [0,48]);
  env.context.exportarCSV();
  const csv = await env.blobs[0].text();
  assert.match(csv, /Potência \(W\)/);
  assert.match(csv, /2026-11-17T12:30:00.000Z/);
  assert.match(csv, /"real"/);
  assert.doesNotMatch(csv, /simulated|99999|Geração Real \(kWh\)/);
  assert.equal(csv.trim().split("\n").length, 3);
  env.context.exportarPDF();
  assert.equal(env.pdfs[0].filename, "ecoflow_medicoes_reais_ate100.pdf");
  const pdfText = env.pdfs[0].texts.join("\n");
  assert.match(pdfText, /Origem: real.*2/);
  assert.match(pdfText, /Inicio: 2026-11-17T12:29:00.000Z/);
  assert.match(pdfText, /Fim: 2026-11-17T12:30:00.000Z/);
  assert.match(pdfText, /48,0 W/);
  assert.doesNotMatch(pdfText, /99999/);
});

test("calculadora de ROI usa premissas explícitas sem converter entrada zero em default", () => {
  const env = environment();
  env.context.initEconomia();
  for (const id of ["r-kwh-total", "r-eco-total", "r-co2", "r-meses", "env-arvores", "env-km", "env-casas"]) {
    assert.equal(env.document.getElementById(id).textContent, "—", id);
  }
  env.document.getElementById("inp-investimento").value = "10000";
  env.document.getElementById("inp-tarifa").value = "1";
  env.document.getElementById("inp-geracao").value = "100";
  env.context.calcularROI();
  assert.match(env.document.getElementById("roi-resultado").textContent, /Payback simples estimado100,0 meses/);
  assert.equal(env.document.getElementById("r-eco-total").textContent, "—");
  for (const invalid of ["0", "", "-1", "Infinity"]) {
    env.document.getElementById("inp-geracao").value = invalid;
    env.context.calcularROI();
    assert.match(env.document.getElementById("roi-resultado").textContent, /maiores que zero/);
    assert.equal(env.activeCharts.has("roiChart"), false);
  }
});

test("previsão e heatmap vazios removem dados antigos sem gerar histórico", async () => {
  let data = weather();
  const env = environment({ fetcher:() => response(data) });
  env.context.initPrevisao();
  await flush();
  assert.match(env.document.getElementById("heatmap-wrap-big").innerHTML, /<table/);
  data = snapshot({ clima:null, previsao:[], heatmap:[] });
  env.intervals.find(item => item.delay === 600000).callback();
  await flush();
  assert.match(env.document.getElementById("heatmap-wrap-big").textContent, /Nenhum histórico/);
  assert.match(env.document.getElementById("forecast-7").textContent, /não disponível/);
  assert.equal(env.document.getElementById("clima-temp-big").textContent, "—");
  assert.equal(env.document.getElementById("c-fator").textContent, "—");
  assert.equal(env.activeCharts.get("geracaoHoraChart").data.datasets[0].data.length, 0);
  assert.equal(env.activeCharts.get("climaGeracaoChart").data.labels.length, 0);
});

test("falha ao trocar de cidade limpa a previsão anterior e mantém a nova cidade para a tentativa seguinte", async () => {
  const env = environment({fetcher:url => url.includes("/api/buscar-cidade/") ? response({}, 502) : response(weather())});
  env.context.initPrevisao();
  await flush();
  env.document.getElementById("input-cidade").value = "Lisboa";
  await env.context.buscarCidade();
  assert.equal(env.document.getElementById("clima-cidade-nome").textContent, "Lisboa");
  assert.equal(env.document.getElementById("clima-temp-big").textContent, "—");
  assert.equal(env.activeCharts.get("climaGeracaoChart").data.labels.length, 0);
  assert.equal(env.document.getElementById("horas-valores").children.length, 0);
  assert.equal(env.document.getElementById("weather-retry").hidden, false);
  await env.document.getElementById("weather-retry").dispatch("click");
  await flush();
  assert.match(env.calls.at(-1).url, /buscar-cidade\/Lisboa$/);
});

test("dashboard consulta a API sem Socket.IO, trata HTTP 503 e recupera automaticamente", async () => {
  let indisponivel = true;
  const env = environment({ fetcher:() => indisponivel ? response({ erro:"Banco indisponível" }, 503)
    : response(snapshot({ dados_disponiveis:true, potencia:0 })) });
  env.context.initDashboard();
  await flush();
  assert.match(env.document.getElementById("status-txt").textContent, /Backend indisponível/);
  indisponivel = false;
  env.intervals.find(item => item.delay === 5000).callback();
  await flush();
  assert.equal(env.document.getElementById("m-pot").textContent, "0");
  assert.match(env.document.getElementById("status-txt").textContent, /consulta periódica/);
  indisponivel = true;
  env.intervals.find(item => item.delay === 5000).callback();
  await flush();
  assert.equal(env.document.getElementById("m-pot").textContent, "0");
  assert.match(env.document.getElementById("status-txt").textContent, /exibindo últimos dados/);
});

test("evento em tempo real prevalece sobre GET atrasado e reconexão busca novo estado", async () => {
  let resolveInitial;
  let subsequent = snapshot({ dados_disponiveis:true, potencia:75 });
  const env = environment({ fetcher:() => !resolveInitial ? new Promise(resolve => { resolveInitial = resolve; }) : response(subsequent) });
  const handlers = {};
  env.context.io = () => ({ on:(event, handler) => { handlers[event] = handler; } });
  env.context.initDashboard();
  handlers.connect();
  assert.equal(env.calls.length, 1, "consultas concorrentes não devem se acumular");
  handlers.atualizacao(snapshot({ dados_disponiveis:true, potencia:100 }));
  const graph = env.activeCharts.get("gaugeChart");
  resolveInitial(await response(snapshot({ dados_disponiveis:true, potencia:1 })));
  await flush();
  assert.equal(env.document.getElementById("m-pot").textContent, "100");
  assert.equal(env.activeCharts.get("gaugeChart"), graph);
  handlers.disconnect();
  await flush();
  assert.equal(env.document.getElementById("m-pot").textContent, "75");
  subsequent = snapshot({ dados_disponiveis:true, potencia:125 });
  handlers.connect();
  await flush();
  assert.equal(env.document.getElementById("m-pot").textContent, "125");
  assert.equal(env.activeCharts.get("gaugeChart"), graph, "gráfico deve ser atualizado sem recriação");
});

test("cliente da API aborta consulta travada e dashboard pode tentar novamente", async () => {
  let travado = true;
  const env = environment({ fetcher:(url, options) => travado ? new Promise((resolve, reject) => {
    options.signal.addEventListener("abort", () => reject(new Error("Abortado")), { once:true });
  }) : response(snapshot({ dados_disponiveis:true, potencia:12 })) });
  env.context.initDashboard();
  const timeout = [...env.timers.values()].find(timer => timer.delay === 15000);
  assert.ok(timeout);
  timeout.callback();
  await flush();
  assert.match(env.document.getElementById("status-txt").textContent, /indisponível/);
  travado = false;
  env.intervals.find(item => item.delay === 5000).callback();
  await flush();
  assert.equal(env.document.getElementById("m-pot").textContent, "12");
  assert.equal(env.timers.size, 0);
});

test("dashboard limpa clima indisponível sem conservar indicadores antigos", () => {
  const env = environment();
  env.context.atualizarDashboard(snapshot());
  assert.equal(env.document.getElementById("clima-temp").textContent, "28°C");
  env.context.atualizarDashboard(snapshot({ clima:null }));
  for (const id of ["clima-temp", "clima-umidade", "fator-badge", "clima-bar-pct"]) {
    assert.equal(env.document.getElementById(id).textContent, "—");
  }
  assert.equal(env.document.getElementById("clima-bar-fill").style.width, "0%");
});

test("relatório separa dispositivos, ignora outra instalação e preserva base temporal nos exports", async () => {
  const secondDevice = "33333333-3333-4333-8333-333333333333";
  const rows = [measurement({ timeBasis:"server", sequence:7 }),
    measurement({ id:"other-device", deviceId:secondDevice, measuredAt:"2026-11-17T12:29:00.000Z", powerW:80, timeBasis:"device" }),
    measurement({ id:"other-installation", installationId:"foreign", powerW:99999 })];
  const env = environment({ fetcher:() => response({ data:rows, installationId }) });
  env.context.initRelatorios();
  await flush();
  const datasets = env.activeCharts.get("geracaoMensalChart").data.datasets;
  assert.equal(datasets.length, 2);
  assert.deepEqual(Array.from(datasets.find(dataset => dataset.label.includes(deviceId)).data), [null,48]);
  assert.deepEqual(Array.from(datasets.find(dataset => dataset.label.includes(secondDevice)).data), [80,null]);
  assert.equal(datasets.every(dataset => dataset.showLine === false && dataset.spanGaps === false), true);
  env.context.exportarCSV();
  assert.match(await env.blobs[0].text(), /"server";7/);
  env.context.exportarPDF();
  const pdf = env.pdfs[0].texts.join("\n");
  assert.match(pdf, new RegExp("Instalacao: " + installationId));
  assert.match(pdf, /Base temporal: server/);
  assert.doesNotMatch(pdf, /99999|foreign/);
});

test("manutenção salva informa sucesso mesmo se atualização da lista falhar", async () => {
  let salvou = false;
  const env = environment({ fetcher:(url, options) => {
    if (options?.method === "POST") { salvou = true; return response({ id:"saved" }, 201); }
    return salvou && url.endsWith("/api/manutencoes") ? response({}, 503) : response({ data:[] });
  } });
  env.context.initManutencoes();
  await flush();
  env.document.getElementById("manut-desc").value = "Inspeção concluída";
  const pending = env.context.adicionarManutencao();
  await authorize(env);
  await pending;
  assert.equal(env.document.getElementById("manut-desc").value, "");
  assert.match(env.document.getElementById("manut-status").textContent, /Manutenção salva.*atualizar a lista/);
  assert.equal(env.calls.filter(call => call.options?.method === "POST").length, 1);
});

test("consulta inicial atrasada não apaga manutenção recém salva", async () => {
  let resolveInitial;
  let record;
  const env = environment({ fetcher:(url, options) => {
    if (url.endsWith("/api/dispositivos")) return response({ data:[] });
    if (options?.method === "POST") { record = JSON.parse(options.body); return response(record, 201); }
    if (!resolveInitial) return new Promise(resolve => { resolveInitial = resolve; });
    return response({ data:[record] });
  } });
  env.context.initManutencoes();
  await flush();
  env.document.getElementById("manut-desc").value = "Registro recente";
  const pending = env.context.adicionarManutencao();
  await authorize(env);
  await pending;
  resolveInitial(await response({ data:[] }));
  await flush();
  assert.match(env.document.getElementById("manut-list").textContent, /Registro recente/);
});

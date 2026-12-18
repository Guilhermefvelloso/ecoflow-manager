// ═══════════════════════════════════════════════════════
// EcoFlow Manager — app.js unificado
// Detecta a página atual e inicializa o módulo correto
// ═══════════════════════════════════════════════════════

const { baseURL:BACKEND, requestJSON } = window.EcoFlowAPI;
const visitor = window.EcoFlowVisit;
function iconeClima(codigo) {
  const simbolos = { "01d":"sun", "01n":"moon", "02":"weather", "03":"cloud", "04":"cloud",
    "09":"rain", "10":"rain", "11":"storm", "13":"snow", "50":"fog" };
  const nome = simbolos[codigo] || simbolos[String(codigo).slice(0,2)];
  return nome ? '<svg class="icon weather-symbol" aria-hidden="true"><use href="icons.svg#' + nome + '"/></svg>' : "";
}

// ── Detecção de página ────────────────────────────────
const pagina = window.location.pathname.split("/").pop() || "index.html";

// ── Inicialização ─────────────────────────────────────
document.addEventListener("DOMContentLoaded", () => {
  if (pagina === "index.html" || pagina === "")  initDashboard();
  if (pagina === "paineis.html")                 initPaineis();
  if (pagina === "previsao.html")                initPrevisao();
  if (pagina === "geracao.html") initEnergia(true);
  if (pagina === "economia.html") { initEnergia(false); initEconomia(); }
  if (pagina === "relatorios.html")              initRelatorios();
});

// ══════════════════════════════════════════════════════
// DASHBOARD (index.html)
// ══════════════════════════════════════════════════════
function initDashboard() {
  const statusTxt = document.getElementById("status-txt");
  let conectado = false;
  let carregando = false;
  let versaoSocket = 0;
  let recebeuDados = false;
  const dash = document.getElementById("dashboard");
  const retry = document.getElementById("dash-retry");
  const temporary = visitor?.current();
  retry.addEventListener("click", () => comEstadoDeCarregamento(retry, carregarDados));
  const weatherRetry = document.getElementById("dash-weather-retry");
  weatherRetry.onclick = async () => {
    weatherRetry.disabled = true;
    try {
      if (temporary) await carregarClimaTemporario(true);
      else {
        const dados = await requestJSON("/api/dados");
        atualizarClimaDash(dados.origem === "simulated" ? dados.clima_observado : dados.clima, dados.meteorologia);
      }
    }
    catch { textoEm("weather-observation","· atualização indisponível"); }
    finally { weatherRetry.disabled = false; }
  };
  async function carregarClimaTemporario(force = false) {
    try {
      const data = await visitor.load(force);
      atualizarClimaDash(data.clima, data.meteorologia, temporary.name);
    } catch (error) {
      const retryAt = error.retryAfter ? new Date(Date.now() + error.retryAfter * 1000).toISOString() : null;
      atualizarClimaDash(null, { stale: true, status: "failed", retryAt }, temporary.name);
    }
  }
  if (temporary) {
    atualizarClimaDash(null, { status: "awaiting_compatible", awaitingCompatible: true }, temporary.name);
    textoEm("site-name", temporary.name);
    void carregarClimaTemporario();
    window.addEventListener("ecoflow-visit-aged", () => carregarClimaTemporario());
  }
  initSimulationDialog(carregarDados);
  atualizarControlesSimulacao();
  function status(texto, erro = false) {
    dash.dataset.load = erro ? "error" : recebeuDados ? "ready" : "loading";
    retry.hidden = !erro;
    if (erro && !recebeuDados) {
      textoEm("d-pot", "Telemetria indisponível");
      textoEm("alert-list", "Consulta de alertas indisponível.");
      textoEm("clima-desc", "Consulta de clima indisponível.");
    }
    if (statusTxt.textContent !== texto) statusTxt.textContent = texto;
    dash.setAttribute("aria-busy", String(dash.dataset.load === "loading"));
    statusTxt.style.color = erro ? "var(--red)" : "var(--verde)";
  }
  async function carregarDados() {
    if (carregando) return;
    carregando = true;
    const versao = versaoSocket;
    try {
      const dados = await requestJSON("/api/dados");
      // Um GET iniciado antes de um evento não pode restaurar um estado antigo.
      if (versao !== versaoSocket) return;
      atualizarDashboard(dados);
      recebeuDados = true;
      status(conectado ? "Servidor conectado" : "Atualização por consulta periódica");
    } catch(e) {
      if (versao !== versaoSocket) return;
      status(recebeuDados ? "Falha na atualização • exibindo últimos dados" : "Backend indisponível • tentando novamente", true);
    } finally { carregando = false; }
  }
  if (typeof window.io === "function") {
    const socket = window.io(BACKEND);
    socket.on("connect", () => { conectado = true; status("Servidor conectado"); carregarDados(); });
    socket.on("disconnect", () => { conectado = false; status("Tempo real desconectado • consultando API", true); carregarDados(); });
    socket.on("connect_error", () => { conectado = false; carregarDados(); });
    socket.on("atualizacao", dados => {
      versaoSocket++;
      recebeuDados = true;
      atualizarDashboard(dados);
      status("Servidor conectado");
    });
  }
  atualizarGauge(null);
  carregarDados();
  setInterval(() => {
    if (!conectado) carregarDados();
    if (snapshotDashboard && !temporary) {
      if (!visitor?.simulation()) exibirOrigem(snapshotDashboard);
      const clima = snapshotDashboard.origem === "simulated" ? snapshotDashboard.clima_observado : snapshotDashboard.clima;
      if (climaAntigo(clima)) atualizarEstadoClimaDash(clima);
    }
  }, 5000);
}

// ── Valores e origem dos dados ──
function valorNumerico(valor) { return typeof valor === "number" && Number.isFinite(valor); }
function formatarValor(valor, casas = 0) {
  return valorNumerico(valor) ? valor.toLocaleString("pt-BR", { minimumFractionDigits:casas, maximumFractionDigits:casas }) : "—";
}
// Botão de nova tentativa: mostra "Tentando…" e fica desabilitado durante a chamada. Se a resposta for mais rápida
// que 400 ms, o estado de carregamento permanece até lá para o retorno ser visível; depois volta ao texto original.
async function comEstadoDeCarregamento(botao, acao, texto = "Tentando…") {
  if (!botao || botao.disabled) return;
  const original = botao.textContent, inicio = Date.now();
  botao.disabled = true;
  botao.textContent = texto;
  botao.setAttribute("aria-busy", "true");
  const restaurar = () => {
    botao.textContent = original;
    botao.disabled = false;
    botao.setAttribute("aria-busy", "false");
  };
  try { await acao(); }
  finally {
    const resto = 400 - (Date.now() - inicio);
    if (resto > 0) setTimeout(restaurar, resto); else restaurar();
  }
}
function textoEm(id, texto) {
  const elemento = document.getElementById(id);
  if (elemento && elemento.textContent !== texto) elemento.textContent = texto;
}
let fusoInstalacao = "America/Sao_Paulo";
function usarFuso(fuso) {
  if (!fuso) return;
  fusoInstalacao = fuso;
  window.EcoFlowSiteDate?.(visitor?.timezone(fuso) ?? fuso);
}
function exibirLocalNoMenu(official) {
  textoEm("shell-site", visitor?.siteName(official) || official || "Instalação solar");
}
function exibirOrigem(d) {
  usarFuso(d.timezone);
  const fontes = { real:"Medições reais", simulated:"SIMULAÇÃO global autorizada", estimated:"ESTIMATIVA — valores calculados" };
  const fonte = d.temporary ? "Simulação temporária — somente nesta sessão" : fontes[d.origem] || "Origem não informada";
  const horario = d.timestamp && !Number.isNaN(Date.parse(d.timestamp))
    ? " • última leitura: " + new Date(d.timestamp).toLocaleString("pt-BR", { timeZone:d.timezone }) : "";
  const meta = document.getElementById("data-source");
  if (!meta) return;
  // A amostra simulada da sessão é do horário escolhido, não de uma leitura recebida: nunca é "antiga".
  const simuladaDaSessao = Boolean(d.temporary && d.origem === "simulated");
  const antiga = !simuladaDaSessao && Boolean(d.dados_antigos || (d.timestamp && Date.now() - Date.parse(d.timestamp) > 60000));
  const resumo = document.getElementById("telemetry-summary");
  if (resumo) {
    resumo.hidden = !valorNumerico(d.potencia) || d.dados_disponiveis === false;
    if (!resumo.hidden) {
      const origem = nomeOrigem(d.origem).toLocaleLowerCase("pt-BR");
      textoEm("telemetry-summary", "Potência " + origem + " · " + formatarValor(d.potencia) + " W" + (antiga ? " · leitura antiga" : ""));
      resumo.title = fonte + horario;
    }
  }
  const relogio = { server:"horário do servidor", device:"horário do dispositivo" }[d.time_basis];
  meta.dataset.origem = d.origem || "";
  meta.dataset.antiga = String(antiga);
  if (d.temporary) {
    textoEm("data-source", fonte + " · " + d.simulacao.hora + " · sem gravação");
    return;
  }
  textoEm("data-source", fonte +
    (d.dados_disponiveis === false ? " • aguardando medições" : horario) +
    (horario && relogio ? " (" + relogio + ")" : "") + (antiga ? " • Leitura antiga" : ""));
}
function animarNumero(el, destino, casas = 0) {
  if (!el) return;
  // A ausência de medição deve permanecer explícita, sem transição por zero.
  const texto = formatarValor(destino, casas);
  if (el.textContent === texto) return;
  const recebido = Boolean(el.dataset.valor);
  el.textContent = texto;
  el.dataset.valor = valorNumerico(destino) ? String(destino) : "";
  if (recebido && el.animate && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    el.animate([{opacity:0.68},{opacity:1}], {duration:160,easing:"ease-out"});
  }
}

let snapshotDashboard = null;
let periodoGrafico = "hoje";
function atualizarDashboard(d) {
  const weatherChanged = d.weather_revision && JSON.stringify(d.weather_revision) !== JSON.stringify(snapshotDashboard?.weather_revision);
  snapshotDashboard = d;
  const site = visitor?.current();
  exibirLocalNoMenu(d.instalacao_nome);
  textoEm("site-name", site?.name || d.instalacao_nome || "");
  textoEm("history-zone", d.timezone || "");
  if (!site) {
    atualizarClimaDash(d.origem === "simulated" ? d.clima_observado : d.clima, d.meteorologia, d.instalacao_nome);
    if (weatherChanged) window.dispatchEvent?.(new Event("ecoflow-weather"));
  }
  renderMonitor();
}

// Alertas do Painel: a sessão personalizada não exibe ocorrências da instalação oficial,
// e a simulação mostra somente o alerta local da série.
function renderAlertasDashboard() {
  const active = visitor?.simulation(), site = visitor?.current(), d = snapshotDashboard;
  if (active) {
    const resultado = preview?.resultado;
    const local = resultado?.site || site;
    textoEm("alerts-scope", "Simulação temporária · " + (local?.installedPowerW ? rotuloSessao(local) : d?.instalacao_nome || ""));
    atualizarAlertas(resultado ? resultado.serie.summary.alerts : [],
      resultado ? "Nenhuma ocorrência na série simulada até " + active.hora + "." : preview?.error || "Calculando a série simulada…");
    return;
  }
  if (site) {
    textoEm("alerts-scope", rotuloSessao(site));
    atualizarAlertas([], "A sessão temporária não tem dispositivo físico. Ative Simular dia para ver uma demonstração.");
    return;
  }
  if (!d) return;
  textoEm("alerts-scope", (d.origem === "simulated" ? "Simulação global autorizada" : "Ocorrências da instalação oficial") +
    " · " + (d.instalacao_nome || ""));
  atualizarAlertas(Array.isArray(d.alertas) ? d.alertas : []);
}

// Sessão personalizada sem "Simular dia": sem dispositivo físico, sem leituras oficiais no medidor.
function renderSessaoSemSimulacao(site) {
  const layout = document.querySelector(".meter-layout");
  if (layout) layout.hidden = true;
  const summary = document.getElementById("telemetry-summary");
  if (summary) summary.hidden = true;
  const empty = document.getElementById("meter-empty");
  if (empty) empty.hidden = false;
  textoEm("meter-empty-title", "Sem dispositivo físico");
  textoEm("meter-empty-text", "Ative Simular dia para ver uma demonstração.");
  textoEm("monitoring-scope", rotuloSessao(site));
  textoEm("installed-power", formatarValor(site.installedPowerW) + " W");
  textoEm("data-source", "Instalação personalizada — sessão temporária · sem medições");
  ["m-pot", "m-temp", "eff-pct"].forEach(id => textoEm(id, "—"));
  textoEm("v-val", "— V");
  textoEm("i-val", "— A");
  textoEm("d-pot", "Sem dispositivo físico");
  textoEm("d-temp", "Sem medição de temperatura");
  atualizarComparacao({ timezone:site.timezone });
  atualizarGauge(null);
}

// A simulação substitui o medidor pela série da sessão. O snapshot oficial continua
// recebendo telemetria, alertas e clima, e volta a ser exibido ao encerrar a simulação.
let preview = null;
// Barra de simulação do cabeçalho (indicador, "Encerrar", "Alterar"). Depende só da sessão e do último snapshot,
// por isso também é aplicada na abertura da página, antes da primeira resposta da API.
function atualizarControlesSimulacao() {
  const official = snapshotDashboard;
  const active = visitor?.simulation();
  const globalActive = official?.origem === "simulated";
  const stop = document.getElementById("sim-stop");
  if (stop) stop.hidden = !active;
  const globalStop = document.getElementById("sim-global-stop");
  if (globalStop) globalStop.hidden = !globalActive;
  const simLabel = document.querySelector("#sim-toggle span");
  if (simLabel) simLabel.textContent = active ? "Alterar simulação" : "Simular dia";
  const indicator = document.getElementById("simulation-state");
  if (indicator) {
    indicator.hidden = !active && !globalActive;
    const selected = active || official?.simulacao;
    textoEm("simulation-state", indicator.hidden ? "" : [
      active ? "Simulação temporária — somente nesta sessão" : "Simulação global autorizada",
      visitor?.scenarios[selected?.cenario] || "Padrão", selected?.hora
    ].filter(Boolean).join(" · "));
  }
}
function renderMonitor() {
  const official = snapshotDashboard;
  const active = visitor?.simulation();
  const site = visitor?.current();
  const globalActive = official?.origem === "simulated";
  atualizarControlesSimulacao();
  renderAlertasDashboard();
  if (site && !active) {
    renderSessaoSemSimulacao(site);
    return;
  }
  textoEm("meter-empty-title", "Aguardando o ESP32");
  textoEm("meter-empty-text", "A primeira leitura do dispositivo aparecerá aqui.");
  if (!official && !active) {
    const layout = document.querySelector(".meter-layout");
    if (layout) layout.hidden = true;
    const summary = document.getElementById("telemetry-summary");
    if (summary) summary.hidden = true;
    const empty = document.getElementById("meter-empty");
    if (empty) empty.hidden = false;
    textoEm("monitoring-scope", "Telemetria da instalação");
    textoEm("installed-power", "— W");
    textoEm("data-source", "Aguardando dados da instalação oficial.");
    return;
  }
  if (active && preview?.chave !== chaveSimulacao()) void calcularPrevia();
  const resultado = active ? preview?.resultado : null;
  const d = active ? (resultado ? snapshotSimulado(resultado) : {
    temporary: true, origem: "simulated", simulacao: active, potencia: null, tensao: null, corrente: null, temperatura_painel: null,
    eficiencia: null, potencia_instalada: site?.installedPowerW ?? official?.potencia_instalada, timezone: site?.timezone || official?.timezone,
  }) : official;
  if (!d) return;
  textoEm("monitoring-scope", active
    ? (visitor.scenarios[active.cenario] + " · " + active.hora + " · " + (resultado?.site.name || site?.name || official?.instalacao_nome || ""))
    : (globalActive ? "Simulação global autorizada" : "Instalação oficial") + " · " + (d.instalacao_nome || ""));
  const semLeitura = !valorNumerico(d.potencia);
  const vazio = document.getElementById("meter-empty"), leituras = document.querySelector(".meter-layout");
  if (vazio) vazio.hidden = !semLeitura;
  if (leituras) leituras.hidden = semLeitura;
  atualizarComparacao(d);
  exibirOrigem(d);
  animarNumero(document.getElementById("m-pot"), d.potencia);
  animarNumero(document.getElementById("m-temp"), d.temperatura_painel, 1);
  textoEm("installed-power", formatarValor(d.potencia_instalada) + " W");
  textoEm("d-pot", valorNumerico(d.potencia) ? (d.origem === "simulated" ? "Cenário simulado" + (d.simulacao?.hora ? " · " + d.simulacao.hora : "") : "Última leitura recebida") : "Aguardando medição");

  textoEm("d-temp", active ? "Temperatura simulada" : valorNumerico(d.temperatura_painel) ? (d.temperatura_painel > 60 ? "⚠️ Acima do limite de referência" : "Última leitura recebida") : "Sem medição de temperatura");
  textoEm("v-val", formatarValor(d.tensao, 1) + " V");
  textoEm("i-val", formatarValor(d.corrente, 2) + " A");
  textoEm("eff-pct", formatarValor(d.eficiencia) + (valorNumerico(d.eficiencia) ? "%" : ""));
  if (active && semLeitura) {
    if (vazio) vazio.hidden = true;
    textoEm("data-source", preview?.error || "Calculando simulação temporária…");
  }
  atualizarGauge(d.eficiencia);
}

function atualizarComparacao(d) {
  const forecast = document.getElementById("compare-forecast");
  if (!forecast) return;
  const active = visitor?.simulation();
  const temporary = visitor?.current();
  const mostrar = (pronto, titulo, texto) => {
    document.getElementById("compare-values").hidden = !pronto;
    document.getElementById("compare-empty").hidden = pronto;
    textoEm("compare-empty-title", titulo);
    textoEm("compare-empty-text", texto);
  };
  if (active) {
    // Previsão horária do Open-Meteo × série simulada, ambas até o horário escolhido.
    const resultado = preview?.resultado;
    const pronto = Boolean(resultado) && valorNumerico(resultado.previsaoAteHora);
    mostrar(pronto, resultado ? "Sem previsão horária" : "Calculando a série simulada",
      resultado ? "A previsão horária desta instalação não está disponível para comparar." : "O comparativo usa a série simulada da sessão.");
    textoEm("compare-forecast-label", "Previsão até " + active.hora);
    textoEm("compare-measured-label", "Simulada até " + active.hora);
    textoEm("compare-forecast", pronto ? formatarValor(resultado.previsaoAteHora, 2) + " kWh" : "—");
    textoEm("compare-measured", pronto ? formatarValor(resultado.serie.summary.energyKWh, 2) + " kWh" : "—");
    textoEm("compare-coverage", pronto ? "Origem: Simulada · " + visitor.scenarios[active.cenario] + " · sem gravação." : "");
    return;
  }
  textoEm("compare-forecast-label", "Previsão do dia");
  textoEm("compare-measured-label", "Medição acumulada");
  if (forecast.dataset.dayText) textoEm("compare-forecast", forecast.dataset.dayText);
  if (temporary) {
    mostrar(false, "Sem medições na sessão", "Ative Simular dia para comparar a previsão com uma série simulada.");
    textoEm("compare-measured", "—");
    textoEm("compare-coverage", "");
    return;
  }
  const today = new Date().toLocaleDateString("en-CA", {timeZone:d.timezone || fusoInstalacao});
  const real = d.origem === "real" && valorNumerico(d.energia_hoje) && d.cobertura_segundos?.dia > 0;
  const simulating = d.origem === "simulated";
  const ready = !simulating && real && forecast.dataset.available === "true" && forecast.dataset.date === today;
  mostrar(ready, "Aguardando medições", "O comparativo usa energia integrada de leituras reais.");
  textoEm("compare-measured", ready ? formatarValor(d.energia_hoje,2) + " kWh" : "—");
  textoEm("compare-coverage", ready ? "Cobertura medida hoje: " + formatarValor(d.cobertura_segundos.dia / 3600,2) + " h." :
    simulating ? "Comparação pausada durante a simulação." : real ? "Aguardando previsão do mesmo dia." : "");
}

function climaAntigo(clima) {
  const status = clima?.meteorologia;
  return !!status?.stale || Date.now() >= Date.parse(status?.nextScheduledAt) ||
    Date.now() - Date.parse(clima?.observedAt) >= 1800000;
}

// Último resultado bom da consulta de uma cidade em Clima e previsão, por localização, só nesta aba (sessionStorage).
const chaveClimaSalvo = "ecoflow.clima.last.v1";
const limiteClimaSalvo = 3;
function climasSalvos() {
  try {
    const salvo = JSON.parse(sessionStorage.getItem(chaveClimaSalvo));
    return salvo && typeof salvo === "object" && !Array.isArray(salvo) ? salvo : {};
  } catch { return {}; }
}
const chaveLocalizacao = (nome, lat, lon) => JSON.stringify([String(nome ?? "").trim().toLowerCase(), Number.isFinite(lat) ? lat : null, Number.isFinite(lon) ? lon : null]);
function guardarClima(chaves, dados) {
  try {
    const salvos = climasSalvos(), registro = { salvoEm:new Date().toISOString(), dados };
    for (const chave of new Set(chaves)) { delete salvos[chave]; salvos[chave] = registro; }
    for (const antiga of Object.keys(salvos).slice(0, -limiteClimaSalvo)) delete salvos[antiga];
    sessionStorage.setItem(chaveClimaSalvo, JSON.stringify(salvos));
  } catch { /* Sem espaço na sessão: segue sem guardar. */ }
}
// Consulta a cidade e guarda o resultado; se a consulta falhar, devolve o último resultado da mesma localização marcado como antigo.
async function consultarCidadeComReserva(url, cidade) {
  const chave = chaveLocalizacao(cidade.nome, cidade.lat, cidade.lon);
  try {
    const dados = await requestJSON(url);
    if (dados?.clima && Array.isArray(dados.previsao)) guardarClima([chave, chaveLocalizacao(dados.cidade, dados.lat, dados.lon)], dados);
    return dados;
  } catch (erro) {
    const anterior = climasSalvos()[chave];
    if (!anterior?.dados?.clima || erro.status === 404 || erro.status === 400) throw erro;
    const limitado = erro.status === 502 && erro.retryAfter > 0;
    const status = { source:"Open-Meteo", fetchedAt:anterior.salvoEm, observedAt:anterior.dados.clima.observedAt, stale:true,
      status:limitado ? "rate_limited" : "failed", nextScheduledAt:null,
      retryAt:erro.retryAfter > 0 ? new Date(Date.now() + erro.retryAfter * 1000).toISOString() : null };
    return { ...anterior.dados, clima:{ ...anterior.dados.clima, meteorologia:status },
      solar:anterior.dados.solar && { ...anterior.dados.solar, stale:true } };
  }
}

function horarioClima(c) {
  const horario = c?.hora_local?.split("T");
  if (horario?.length === 2) return horario[0].split("-").reverse().join("/") + " às " + horario[1];
  if (c?.observedAt) {
    return new Date(c.observedAt).toLocaleString("pt-BR", { timeZone: fusoInstalacao });
  }
  return "horário da observação indisponível";
}

function atualizarEstadoClimaDash(c, status = c?.meteorologia) {
  const antigo = climaAntigo(c) || status?.stale;
  textoEm("weather-observation", c ? "· Observação: " + horarioClima(c) : "");
  const presentation = window.EcoFlowSolar?.scheduleText(status, visitor?.timezone(fusoInstalacao) ?? fusoInstalacao, "Última atualização", !c);
  textoEm("weather-schedule", presentation?.join(" · ") || (antigo ? "Dados antigos." : ""));
  document.getElementById("dash-weather-retry").hidden = (!c && status?.awaitingCompatible) || (!!c && !antigo);
}

function atualizarClimaDash(c, status, local = snapshotDashboard?.instalacao_nome) {
  atualizarEstadoClimaDash(c, status);
  const updating = !c && status?.status === "awaiting_compatible";
  const card = document.querySelector(".sky-glass");
  if (card) card.dataset.weatherLoading = String(updating);
  if (!c) {
    document.getElementById("clima-icon").replaceChildren();
    textoEm("dash-city", local || "");
    textoEm("clima-desc", updating ? "Atualizando condições locais…" : "Clima ainda não disponível");
    ["clima-temp", "clima-umidade", "clima-vento", "clima-nuvens", "clima-uv", "fator-badge", "clima-bar-pct"].forEach(id => textoEm(id, "—"));
    document.getElementById("clima-bar-fill").style.width = "0%";
    return;
  }
  textoEm("dash-city", c.cidade || "");
  textoEm("clima-uv", formatarValor(c.indice_uv,1));
  document.getElementById("clima-icon").innerHTML = iconeClima(c.icone);
  document.getElementById("clima-temp").textContent    = valorNumerico(c.temperatura) ? c.temperatura.toLocaleString("pt-BR") + "°C" : "—";
  document.getElementById("clima-desc").textContent    = c.descricao;
  document.getElementById("clima-umidade").textContent = `${formatarValor(c.umidade)}%`;
  document.getElementById("clima-vento").textContent   = `${formatarValor(c.vento)} km/h`;
  document.getElementById("clima-nuvens").textContent  = `${formatarValor(c.nebulosidade)}%`;
  const pct = valorNumerico(c.fator_geracao) ? Math.round(c.fator_geracao * 100) : null;
  const badge = document.getElementById("fator-badge");
  badge.textContent = valorNumerico(c.fator_geracao) ? pct + "%" : "—";
  badge.className   = "fator-badge " + (pct >= 80 ? "fator-alto" : pct >= 50 ? "fator-medio" : "fator-baixo");
  document.getElementById("clima-bar-fill").style.width      = (pct ?? 0) + "%";
  document.getElementById("clima-bar-fill").style.background = pct >= 80 ? "var(--verde)" : pct >= 50 ? "var(--amber)" : "var(--red)";
  document.getElementById("clima-bar-pct").textContent       = pct === null ? "—" : `Fator solar: ${pct}%`;
}

let ultimoNivelAlerta = "ok";
function tocarSomAlerta() {
  try {
    const ctx  = new (window.AudioContext || window.webkitAudioContext)();
    const osc  = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain); gain.connect(ctx.destination);
    osc.frequency.value = 880; osc.type = "sine";
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
    osc.onended = () => { void ctx.close().catch(() => {}); };
    osc.start(); osc.stop(ctx.currentTime + 0.3);
  } catch(e) {}
}

// O rótulo de severidade ("Falha · ") já vem do tipo; remove-o do começo da mensagem quando ela o repete
// ("Falha simulada: queda abrupta…" → "Queda abrupta…"), sem tocar em mensagens que apenas começam com a palavra.
function mensagemSemPrefixo(rotulo, mensagem) {
  const texto = String(mensagem ?? "").trim();
  const resto = texto.replace(new RegExp("^" + rotulo + "(?:\\s+simulad[ao])?\\s*[:\\-–—·]\\s*", "i"), "");
  return resto && resto !== texto ? resto.charAt(0).toLocaleUpperCase("pt-BR") + resto.slice(1) : texto;
}

function atualizarAlertas(alertas, vazio = "As ocorrências registradas aparecerão aqui.") {
  const total = alertas.filter(a => a.tipo === "erro" || a.tipo === "warn").length;
  const temErro = total > 0;
  const urgentes = document.getElementById("urgent-alerts");
  if (urgentes) {
    urgentes.hidden = total === 0;
    textoEm("urgent-alerts", total === 1 ? "1 alerta requer atenção" : total + " alertas requerem atenção");
  }
  if (temErro && ultimoNivelAlerta === "ok" && document.getElementById("alert-sound").checked) tocarSomAlerta();
  ultimoNivelAlerta = temErro ? "alerta" : "ok";
  const el = document.getElementById("alert-list");
  if (!el) return;
  el.replaceChildren();
  if (!alertas.length) {
    const glyph = document.createElement("span");
    glyph.innerHTML = '<svg class="icon empty-alert-icon" aria-hidden="true"><use href="icons.svg#check"/></svg>';
    el.append(glyph, criarTexto("", "Nenhum alerta ativo", "strong"), criarTexto("metric-delta", vazio));
  }
  const prioridade = { erro:0, warn:1, info:2, ok:3 };
  [...alertas].sort((a,b) => (prioridade[a.tipo] ?? 4) - (prioridade[b.tipo] ?? 4)).forEach(a => {
    const item = criarTexto("alert-item", "");
    const hora = a.timestamp ? new Date(a.timestamp).toLocaleString("pt-BR",{timeZone:snapshotDashboard?.timezone || fusoInstalacao}) : a.hora || "";
    const texto = criarTexto("", "");
    const rotuloAlerta = ({erro:"Falha",warn:"Atenção",info:"Informação"})[a.tipo] || "Alerta";
    texto.append(criarTexto("alert-msg", rotuloAlerta + " · " + mensagemSemPrefixo(rotuloAlerta, a.msg)),
      criarTexto("alert-time", (a.origem === "simulated" ? "Simulada · " : "") + hora));
    item.append(criarTexto("alert-dot " + (["ok","warn","erro","info"].includes(a.tipo) ? a.tipo : "info"), ""), texto);
    el.appendChild(item);
  });
}

// Gráfico baseado exclusivamente no histórico retornado pela API.
let genChart;
let consultaHistorico;
function historicoPeriodo(periodo) {
  if (periodo === "hoje") {
    return { rows:snapshotDashboard?.historico_hoje || [],
      note:snapshotDashboard?.sessao ? "Sem dispositivo físico na sessão · ative Simular dia para ver uma demonstração." : "" };
  }
  const d = snapshotDashboard;
  if (d?.temporary && d.origem === "simulated") return { rows:[], note:"A simulação da sessão cobre somente hoje." };
  if (d?.sessao) return { rows:[], note:"Sem dispositivo físico na sessão." };
  if (!d?.device_id || !d.installation_id || !d.origem) {
    return { rows:[], note:"Agregados deste período ainda não estão disponíveis. Aguardando um dispositivo com medições." };
  }
  const dias = periodo === "semana" ? 7 : 30;
  const chave = [periodo,d.installation_id,d.device_id,d.origem].join("/");
  const anterior = consultaHistorico;
  if (anterior?.chave === chave && (anterior.pendente || Date.now() - anterior.inicio < 30000)) return anterior;
  const consulta = { chave, inicio:Date.now(), pendente:true, note:"Consultando histórico…",
    rows:anterior?.chave === chave ? anterior.rows : [] };
  consultaHistorico = consulta;
  const query = new URLSearchParams({
    installation_id:d.installation_id, device_id:d.device_id, source:d.origem, limit:"1000",
    from:new Date(consulta.inicio - dias * 86400000).toISOString(), to:new Date(consulta.inicio).toISOString()
  });
  requestJSON("/api/medicoes?" + query).then(body => {
    if (!Array.isArray(body.data)) throw new Error("Histórico indisponível");
    consulta.rows = body.data.filter(m => m.deviceId === d.device_id && m.installationId === d.installation_id &&
      m.source === d.origem && valorNumerico(m.powerW) && Number.isFinite(Date.parse(m.measuredAt))).reverse().map(m => ({
        timestamp:m.measuredAt, hora:new Date(m.measuredAt).toLocaleString("pt-BR",{timeZone:d.timezone}),
        real:m.powerW / 1000, origem:m.source
      }));
    consulta.note = "";
  }).catch(() => { consulta.note = consulta.rows.length ? "Falha na atualização. Exibindo consulta anterior." : "Não foi possível consultar o período."; })
    .finally(() => {
      consulta.pendente = false;
      if (consultaHistorico === consulta && periodoGrafico === periodo) buildChart(periodo);
    });
  return consulta;
}

// Marcas do eixo de tempo nas horas cheias do fuso informado (06:00, 07:00…), em passo de 1, 2, 3, 4, 6, 12 ou 24 h
// (ou de dias inteiros em séries longas) para caber em até 5 marcas. Sem hora cheia no intervalo, devolve [].
function horasCheias(min, max, timezone) {
  if (!Number.isFinite(min) || !Number.isFinite(max) || max < min) return [];
  const formato = new Intl.DateTimeFormat("en-GB", { timeZone:timezone, hourCycle:"h23", hour:"2-digit", minute:"2-digit", second:"2-digit" });
  const hora = instante => Number(formato.formatToParts(instante).find(parte => parte.type === "hour").value);
  const inicioDaHora = instante => {
    const partes = Object.fromEntries(formato.formatToParts(instante).map(parte => [parte.type, parte.value]));
    return instante - ((Number(partes.minute) * 60 + Number(partes.second)) * 1000 + ((instante % 1000) + 1000) % 1000);
  };
  let primeira = inicioDaHora(min);
  if (primeira < min) primeira += 3600000;
  const todas = [];
  for (let instante = primeira; instante <= max && todas.length < 2000; instante += 3600000) todas.push(instante);
  if (!todas.length) return [];
  const horas = (max - min) / 3600000;
  const passo = [1, 2, 3, 4, 6, 12, 24].find(valor => Math.ceil(horas / valor) + 1 <= 5) || 0;
  if (passo) return todas.filter(instante => hora(instante) % passo === 0);
  const meiaNoite = todas.filter(instante => hora(instante) === 0);
  const dias = Math.ceil((horas / 24 + 1) / 5);
  return meiaNoite.filter((_, indice) => indice % dias === 0);
}

function eixoAmostras(instantes, timezone) {
  const temporal = instantes.length > 0 && instantes.every(Number.isFinite);
  if (!temporal) return { type:"category", ticks:{maxTicksLimit:6, maxRotation:0} };
  const duracao = instantes[instantes.length - 1] - instantes[0];
  const longa = duracao > 86400000;
  const hora = new Intl.DateTimeFormat("pt-BR", { timeZone:timezone, hour:"2-digit", minute:"2-digit" });
  const dia = new Intl.DateTimeFormat("pt-BR", { timeZone:timezone, day:"2-digit", month:"2-digit" });
  // Rótulos sem segundos: "06:00" em séries curtas; "17/12 06:00" (ou só "17/12" à meia-noite) nas longas.
  const rotulo = value => {
    const horaCheia = hora.format(value);
    return !longa ? horaCheia : horaCheia === "00:00" ? dia.format(value) : dia.format(value) + " " + horaCheia;
  };
  const min = instantes[0] - (duracao ? 0 : 1000), max = instantes.at(-1) + (duracao ? 0 : 1000);
  return { type:"linear", min, max, afterBuildTicks:escala => {
    const marcas = horasCheias(escala.min, escala.max, timezone);
    if (marcas.length) escala.ticks = marcas.map(value => ({ value }));
  }, ticks:{ maxTicksLimit:5, maxRotation:0, autoSkip:false, callback:rotulo } };
}

let limiteHistorico = 25;
function tabelaValores(id, linhas) {
  const body = document.getElementById(id);
  if (!body) return;
  body.replaceChildren(...linhas.map(valores => {
    const linha = document.createElement("tr");
    valores.forEach(valor => linha.appendChild(criarTexto("", valor, "td")));
    return linha;
  }));
}
function nomeOrigem(origem) {
  return ({real:"Real", simulated:"Simulada", estimated:"Estimada"})[origem] || "Não informada";
}
function buildChart(periodo) {
  if (!document.getElementById("genChart")) return;
  periodoGrafico = periodo;
  const { rows, note } = historicoPeriodo(periodo);
  const registros = rows.filter(item => valorNumerico(item.real) && (!item.origem || item.origem === snapshotDashboard?.origem));
  const datas = registros.map(item => Date.parse(item.timestamp));
  const eixo = eixoAmostras(datas, snapshotDashboard?.timezone);
  const labels = eixo.type === "linear" ? datas : registros.map(item => item.hora);
  textoEm("history-zone", [periodo === "hoje" ? "" : "Últimos " + (periodo === "semana" ? 7 : 30) + " dias · até 1.000 leituras",
    snapshotDashboard?.timezone, registros.length ? note : ""].filter(Boolean).join(" · "));
  textoEm("gen-empty", registros.length ? "" : note || "Nenhuma medição registrada neste período.");
  const origem = snapshotDashboard?.origem;
  const label = origem === "simulated" ? "Potência simulada (kW)" : origem === "estimated" ? "Potência estimada (kW)" : "Potência medida (kW)";
  textoEm("gen-legend", label);
  const mais = document.getElementById("history-more");
  mais.hidden = registros.length <= limiteHistorico;
  mais.onclick = () => { limiteHistorico += 25; buildChart(periodoGrafico); };
  textoEm("history-count", String(registros.length));
  tabelaValores("history-body", registros.slice(-limiteHistorico).reverse().map(item => [
    item.hora, formatarValor(item.real,3), nomeOrigem(item.origem || origem)
  ]));
  if (typeof Chart !== "function") {
    if (registros.length) textoEm("gen-empty", "Gráfico indisponível. Consulte a tabela de amostras.");
    return;
  }
  const marker = origem === "simulated" ? "rectRot" : origem === "estimated" ? "triangle" : "circle";
  if (genChart) {
    genChart.data.datasets[0].pointStyle = marker;
    genChart.data.labels = labels;
    if (genChart.options) genChart.options.scales.x = eixo;
    genChart.data.datasets[0].label = label;
    genChart.data.datasets[0].data = registros.map(item => item.real);
    genChart.update("none");
    return;
  }
  genChart = new Chart(document.getElementById("genChart"), {
    type:"line",
    data:{ labels, datasets:[{
      label, data:registros.map(item => item.real), borderColor:"#00D084",
      pointStyle:marker, backgroundColor:"#13835e", showLine:false, pointRadius:3, borderWidth:2
    }]},
    options:{ responsive:true, maintainAspectRatio:false, plugins:{legend:{display:false},tooltip:{callbacks:{title:items=>{
      const x = items[0]?.parsed.x;
      return items[0]?.chart.scales.x.type === "linear" ? new Date(x).toLocaleString("pt-BR",{timeZone:snapshotDashboard?.timezone}) : items[0]?.label;
    }}}}, scales:{ x:eixo, y:{ticks:{color:"#7A8FA0",font:{size:10}},grid:{color:"rgba(255,255,255,0.04)"},title:{display:true,text:"kW"}} }
    }
  });
}

function setView(periodo, btn) {
  limiteHistorico = 25;
  document.querySelectorAll(".tabs .tab").forEach(button => {
    button.classList.remove("active");
    button.setAttribute("aria-pressed", String(button === btn));
  });
  if (btn) btn.classList.add("active");
  buildChart(periodo);
}

let gaugeChart;
function atualizarGauge(pct) {
  if (typeof Chart !== "function") return;
  const disponivel = valorNumerico(pct);
  const percentual = disponivel ? Math.max(0, Math.min(100, pct)) : 0;
  const cor = disponivel ? "#27966c" : "#65857f40";
  if (!gaugeChart) {
    gaugeChart = new Chart(document.getElementById("gaugeChart"), {
      type:"doughnut",
      data:{ datasets:[{ data:[percentual,100-percentual], backgroundColor:[cor,"#65857f40"], borderWidth:0, circumference:270, rotation:225 }] },
      options:{ responsive:false, cutout:"76%", plugins:{legend:{display:false},tooltip:{enabled:false}} }
    });
  } else {
    gaugeChart.data.datasets[0].data = [percentual,100-percentual];
    gaugeChart.data.datasets[0].backgroundColor = [cor,"#65857f40"];
    gaugeChart.update("none");
  }
}

// ── Série simulada da sessão ──
// Somente "Simular dia" do visitante. A série é calculada no navegador a partir da previsão
// horária que a tela já usa; nada é gravado e as amostras não vão para o armazenamento da sessão.
const simulacaoSessao = { chave:null, tarefa:null };
const NOME_SIMULADOR = "Simulador de demonstração";
function rotuloSessao(site) {
  return site.name + " · " + (site.installedPowerW / 1000).toLocaleString("pt-BR", { maximumFractionDigits:4 }) + " kWp";
}
function chaveSimulacao() {
  return JSON.stringify([visitor?.current(), visitor?.simulation()]);
}
function temperaturaDoDia(previsao, data) {
  const dia = Array.isArray(previsao) ? previsao.find(item => item?.date_iso === data) : null;
  return dia && valorNumerico(dia.temp_min) && valorNumerico(dia.temp_max) ? { min:dia.temp_min, max:dia.temp_max } : null;
}
// Clima atual da instalação personalizada, se já carregado e ainda vigente; senão o gerador usa 25 °C.
function temperaturaAtual(clima) {
  return valorNumerico(clima?.temperatura) && !clima.meteorologia?.stale ? clima.temperatura : null;
}
async function montarSerieSimulada(site, ativa) {
  let solar = null, previsao = null, clima = null, oficial = null;
  try {
    if (site) ({ solar, previsao, clima } = await visitor.load());
    else solar = window.EcoFlowSolar ? await window.EcoFlowSolar.load() : await requestJSON("/api/estimativas");
  } catch { solar = null; }
  if (!site) {
    try { oficial = (await requestJSON("/api/instalacoes")).data?.[0] || null; } catch { oficial = null; }
  }
  const premissas = solar?.assumptions || {};
  const base = site || oficial || {};
  const dados = {
    name: base.name || snapshotDashboard?.instalacao_nome || "Instalação",
    timezone: base.timezone || solar?.timezone || fusoInstalacao,
    installedPowerW: base.installedPowerW ?? premissas.installedPowerW,
    performanceRatio: base.performanceRatio ?? premissas.ratio,
    latitude: base.latitude ?? premissas.latitude, longitude: base.longitude ?? premissas.longitude,
    panelCount: base.panelCount ?? null, panelPowerWp: base.panelPowerWp ?? null,
    tariffPerKwh: base.tariffPerKwh ?? solar?.tariffPerKwh,
  };
  const date = new Date().toLocaleDateString("en-CA", { timeZone:dados.timezone });
  const hourlyForecast = Array.isArray(solar?.hours) ? solar.hours : null;
  const serie = window.EcoFlowSimulation.buildSimulatedDay({ date, timezone:dados.timezone, installedPowerW:dados.installedPowerW,
    panelCount:dados.panelCount, panelPowerWp:dados.panelPowerWp, performanceRatio:dados.performanceRatio, scenario:ativa.cenario,
    time:ativa.hora, hourlyForecast, latitude:dados.latitude, longitude:dados.longitude, airTemperature:temperaturaDoDia(previsao, date),
    currentAirC:temperaturaAtual(clima) });
  return { site:dados, cenario:ativa.cenario, hora:ativa.hora, serie,
    previsaoAteHora: window.EcoFlowSimulation.forecastEnergyUntil({ hourlyForecast, date, timezone:dados.timezone, time:ativa.hora }) };
}
function obterSerieSimulada() {
  const ativa = visitor?.simulation();
  if (!ativa || !window.EcoFlowSimulation) return Promise.resolve(null);
  const chave = chaveSimulacao();
  if (simulacaoSessao.chave !== chave) {
    simulacaoSessao.chave = chave;
    simulacaoSessao.tarefa = montarSerieSimulada(visitor.current(), ativa);
    // Uma falha não fica memorizada: a próxima consulta tenta de novo.
    simulacaoSessao.tarefa.catch(() => { if (simulacaoSessao.chave === chave) simulacaoSessao.chave = null; });
  }
  return simulacaoSessao.tarefa;
}
// Formato do snapshot da API para reaproveitar os mesmos componentes, sempre com origem simulada.
function snapshotSimulado(resultado) {
  const { serie, site } = resultado;
  const ultima = serie.samples.at(-1);
  return {
    temporary:true, origem:"simulated", simulacao:{ cenario:resultado.cenario, hora:resultado.hora },
    instalacao_nome:site.name, timezone:site.timezone, installation_id:null, device_id:null, dados_disponiveis:true,
    potencia_instalada:site.installedPowerW, potencia:ultima.powerW, tensao:ultima.voltageV, corrente:ultima.currentA,
    temperatura_painel:ultima.temperatureC, timestamp:ultima.timestamp, eficiencia:Math.round(ultima.powerW / site.installedPowerW * 100),
    energia_hoje:serie.summary.energyKWh, energia_mes:null, cobertura_segundos:{ dia:serie.summary.coverageSeconds, mes:0 },
    custo_kwh:site.tariffPerKwh, alertas:serie.summary.alerts, historico_alertas:serie.summary.alerts,
    historico_hoje:serie.samples.map(amostra => ({ timestamp:amostra.timestamp, hora:amostra.time, real:amostra.powerW / 1000, origem:"simulated" })),
    site,
  };
}
// Sessão personalizada sem simulação: não há dispositivo físico nem medições.
function snapshotSessao(site) {
  return { sessao:true, origem:null, instalacao_nome:site.name, timezone:site.timezone, installation_id:null, device_id:null,
    energia_hoje:null, energia_mes:null, cobertura_segundos:{ dia:0, mes:0 }, custo_kwh:site.tariffPerKwh, historico_hoje:[], site };
}

async function calcularPrevia() {
  // Não repetir o cálculo a cada evento Socket.IO ou consulta de telemetria.
  const tarefa = { chave:chaveSimulacao() };
  preview = tarefa;
  try {
    tarefa.resultado = await obterSerieSimulada();
    if (!tarefa.resultado?.serie?.samples.length) throw new Error("Série indisponível");
  } catch {
    tarefa.resultado = null;
    tarefa.error = "Simulação indisponível. Reaplique o cenário para tentar novamente.";
  }
  if (preview === tarefa) renderMonitor();
}

function simulateVisit(cenario, hora) {
  try {
    if (cenario === "encerrar") visitor.stopSimulation();
    else visitor.selectSimulation(cenario, hora);
  } catch {
    alert("Não foi possível atualizar a simulação nesta aba. Verifique o armazenamento da sessão.");
    return;
  }
  preview = null;
  renderMonitor();
}

function initSimulationDialog(refresh) {
  const dialog = document.getElementById("simulation-dialog");
  const form = document.getElementById("simulation-form");
  const trigger = document.getElementById("sim-toggle");
  if (!dialog || !form?.elements || !trigger) return;
  const simulationNames = visitor.scenarios;
  const globalTrigger = document.getElementById("sim-global");
  let globalMode = false;
  const hour = document.getElementById("sim-hour");
  const submit = document.getElementById("simulation-start");
  const presets = dialog.querySelectorAll("[data-sim-time]");
  function update() {
    const time = visitor.validTime(hour.value);
    const scenario = simulationNames[form.elements.cenario.value];
    submit.disabled = !time || !scenario;
    textoEm("simulation-summary", time && scenario ? `${hour.value} · ${scenario}`
      : time ? "Escolha um cenário." : scenario ? "Selecione um horário." : "Selecione o horário e o cenário.");
    presets.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.simTime === hour.value)));
  }
  function open(global) {
    if (dialog.open || simulacaoEmAndamento) return;
    globalMode = global;
    const active = global ? snapshotDashboard?.simulacao : visitor.simulation();
    form.reset();
    hour.value = active?.hora ?? "";
    if (simulationNames[active?.cenario]) form.elements.cenario.value = active.cenario;
    textoEm("simulation-title", global ? "Simulação global" : active ? "Alterar simulação" : "Simular dia");
    submit.textContent = global ? "Autorizar simulação global" : active ? "Alterar simulação" : "Iniciar simulação";
    update();
    dialog.showModal();
    hour.focus();
  }
  trigger.addEventListener("click", () => open(false));
  globalTrigger.addEventListener("click", () => open(true));
  presets.forEach(button => button.addEventListener("click", () => { hour.value = button.dataset.simTime; update(); }));
  form.addEventListener("input", update);
  form.addEventListener("change", update);
  document.getElementById("simulation-close").addEventListener("click", () => dialog.close());
  document.getElementById("sim-stop").addEventListener("click", () => {
    simulateVisit("encerrar");
    trigger.focus();
  });
  document.getElementById("sim-global-stop").addEventListener("click", () => simular("encerrar", null, refresh));
  renderMonitor();
  dialog.addEventListener("close", () => { if (!simulacaoEmAndamento) (globalMode ? globalTrigger : trigger).focus(); });
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (submit.disabled) return;
    const time = hour.value;
    const scenario = form.elements.cenario.value;
    dialog.close();
    if (globalMode) void simular(scenario, time, refresh);
    else simulateVisit(scenario, time);
  });
}

function solicitarCredencial(opcoes = {}) {
  return new Promise(resolve => {
    const previousFocus = document.activeElement;
    const dialog = document.createElement("dialog");
    dialog.id = "sim-auth-dialog";
    dialog.setAttribute("aria-labelledby", "sim-auth-title");
    const form = document.createElement("form");
    const titulo = document.createElement("h2");
    titulo.id = "sim-auth-title";
    titulo.textContent = opcoes.titulo || "Autorizar simulação";
    const label = document.createElement("label");
    label.htmlFor = opcoes.simulacao ? "simulation-password" : "sim-admin-key";
    label.textContent = opcoes.simulacao ? "Senha da simulação" : "Chave de administrador";
    label.className = "input-label";
    const input = document.createElement("input");
    input.id = label.htmlFor;
    input.type = "password";
    input.className = "input-field";
    input.autocomplete = "off";
    input.required = true;
    const confirmar = document.createElement("button");
    confirmar.type = "submit";
    confirmar.className = "btn-primary";
    confirmar.textContent = opcoes.acao || "Aplicar cenário";
    const cancelar = document.createElement("button");
    cancelar.type = "button";
    cancelar.className = "tab";
    cancelar.textContent = "Cancelar";
    let encerrado = false;
    function concluir(chave) {
      if (encerrado) return;
      encerrado = true;
      input.value = "";
      dialog.close();
      dialog.remove();
      previousFocus?.focus();
      resolve(chave);
    }
    form.addEventListener("submit", event => {
      event.preventDefault();
      const chave = opcoes.simulacao ? input.value : input.value.trim();
      if (chave) concluir(chave);
    });
    cancelar.addEventListener("click", () => concluir(null));
    dialog.addEventListener("cancel", event => { event.preventDefault(); concluir(null); });
    dialog.addEventListener("close", () => concluir(null));
    form.append(titulo, label, input, confirmar, cancelar);
    dialog.appendChild(form);
    document.body.appendChild(dialog);
    dialog.showModal();
    input.focus();
  });
}

let simulacaoEmAndamento = false;
async function simular(cenario, hora, refresh) {
  if (simulacaoEmAndamento || (cenario !== "encerrar" && (!Object.hasOwn(visitor.scenarios, cenario) || !visitor.validTime(hora)))) return;
  simulacaoEmAndamento = true;
  try {
    const senha = await solicitarCredencial({
      simulacao: true, titulo: "Autorizar simulação global",
      ...(cenario === "encerrar" ? { titulo: "Encerrar simulação global", acao: "Voltar ao monitoramento real" } : {})
    });
    if (!senha) return;
    await requestJSON(cenario === "encerrar" ? "/api/encerrar-simulacao" : "/api/simular", {
      method:"POST", headers:{"Content-Type":"application/json", "X-Simulation-Password":senha},
      body: JSON.stringify(cenario === "encerrar" ? {} : { cenario, hora })
    });
    await refresh?.();
  } catch(e) {
    if (e.status === 429) {
      alert(e.retryAfter > 0 ? `Muitas tentativas. Tente novamente em ${e.retryAfter} s.` : "Muitas tentativas. Aguarde antes de tentar novamente.");
    } else if (e.status === 401 || e.status === 403) {
      alert("Senha da simulação inválida ou acesso não autorizado.");
    } else {
      alert("Não foi possível aplicar o cenário. Verifique a conexão e tente novamente.");
    }
  } finally {
    simulacaoEmAndamento = false;
    document.getElementById("sim-toggle")?.focus();
  }
}

// ══════════════════════════════════════════════════════
// PAINÉIS (paineis.html)
// ══════════════════════════════════════════════════════
function normalizarManutencoes(registros) {
  if (!Array.isArray(registros)) return [];
  return registros.filter(registro => {
    if (!registro || typeof registro !== "object" || typeof registro.desc !== "string") return false;
    if (!registro.desc.trim() || registro.desc.length > 500) return false;
    if (!["Todos", "P1", "P2", "P3", "P4", "P5", "P6"].includes(registro.painel)) return false;
    if (typeof registro.data !== "string" || !/^\d{2}\/\d{2}\/\d{4}$/.test(registro.data)) return false;
    const [dia, mes, ano] = registro.data.split("/").map(Number);
    const data = new Date(Date.UTC(ano, mes - 1, dia));
    return ano >= 2000 && ano <= 2100 && data.getUTCFullYear() === ano
      && data.getUTCMonth() === mes - 1 && data.getUTCDate() === dia;
  }).map(({ data, desc, painel }) => ({ data, desc:desc.trim(), painel }));
}

function dataLocalISO() {
  return new Date().toLocaleDateString("en-CA", { timeZone:fusoInstalacao });
}
function dataISOValida(valor) {
  if (typeof valor !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
  const data = new Date(valor + "T00:00:00Z");
  return !Number.isNaN(data.getTime()) && data.toISOString().slice(0, 10) === valor;
}
function criarTexto(classe, texto, tag = "div") {
  const elemento = document.createElement(tag);
  elemento.className = classe;
  elemento.textContent = texto;
  return elemento;
}

function initPaineis() {
  let barChart, pieChart, perfChart;
  let deviceZone = "America/Sao_Paulo";
  let temTelemetria = false;
  let carregando = false;

  function conectarDispositivos(devices, installationId) {
    const registry = document.getElementById("op-registry");
    const select = document.getElementById("historico-dispositivo");
    // O simulador global não aparece para o visitante. O simulador local da sessão ("Simular dia")
    // fica só no seletor do histórico, para o gráfico por dispositivo: nunca em "Dispositivos cadastrados".
    devices = devices.filter(device => device.source !== "simulated");
    const cadastrados = devices;
    if (visitor?.simulation()) devices = [...devices, { id:"sessao-simulada", name:NOME_SIMULADOR, source:"simulated", local:true }];
    registry.replaceChildren();
    if (!cadastrados.length) registry.textContent = "Nenhum dispositivo cadastrado.";
    devices.forEach(device => {
      if (!device.local) {
        const card = document.createElement("button");
        card.type = "button";
        card.className = "inventory-select";
        card.dataset.deviceId = device.id;
        card.setAttribute("aria-pressed", "false");
        card.onclick = () => { select.value = device.id; select.dispatchEvent(new Event("change")); select.focus(); };
        card.append(criarTexto("", device.name, "strong"), criarTexto("", nomeOrigem(device.source) + (device.active === false ? " · Inativo" : ""), "small"));
        registry.appendChild(card);
      }
      const opt = criarTexto("", device.name + " · " + nomeOrigem(device.source), "option");
      opt.value = device.id;
      select.appendChild(opt);
    });
    let versao = 0;
    select.addEventListener("change", async () => {
      const atual = ++versao;
      const device = devices.find(item => item.id === select.value);
      for (const card of registry.querySelectorAll(".inventory-select")) {
        card.setAttribute("aria-pressed", String(card.dataset.deviceId === select.value));
      }
      const mostrar = (rows, mensagem) => {
        textoEm("performance-empty", mensagem);
        const ultima = rows[0];
        textoEm("device-summary", ultima ? "Última leitura do período · " + formatarValor(ultima.powerW, 1) + " W · " +
          nomeOrigem(ultima.source) + " · " + new Date(ultima.measuredAt).toLocaleString("pt-BR", {timeZone:deviceZone}) : "");
        tabelaValores("historico-valores", rows.map(m => [new Date(m.measuredAt).toLocaleString("pt-BR", {timeZone:deviceZone}),formatarValor(m.powerW,1),nomeOrigem(m.source)]));
        if (!perfChart && typeof Chart === "function") perfChart = chartHistorico();
        if (perfChart) {
          const serie = [...rows].reverse();
          const datas = serie.map(m => Date.parse(m.measuredAt));
          if (perfChart.options) perfChart.options.scales.x = eixoAmostras(datas, deviceZone);
          perfChart.data = { labels:datas, datasets:serie.length ? [{
            label:"Potência (W) · " + nomeOrigem(device.source), data:serie.map(m=>m.powerW), showLine:false,
            pointRadius:4, pointStyle:device.source === "simulated" ? "rectRot" : "circle", backgroundColor:"#198561"
          }] : [] };
          perfChart.update("none");
        }
      };
      mostrar([],device ? "Consultando leituras…" : "Selecione um dispositivo.");
      if (!device) return;
      if (device.local) {
        try {
          const resultado = await obterSerieSimulada();
          if (atual !== versao) return;
          if (!resultado) throw new Error("Simulação encerrada");
          deviceZone = resultado.site.timezone;
          const rows = resultado.serie.samples.slice(-100).reverse()
            .map(amostra => ({ measuredAt:amostra.timestamp, powerW:amostra.powerW, source:"simulated" }));
          mostrar(rows, typeof Chart === "function" ? "" : "Consulte os valores na tabela abaixo.");
        } catch { if (atual === versao) mostrar([], "Simulação indisponível. Reaplique o cenário no Painel energético."); }
        return;
      }
      const to = new Date(), from = new Date(to.getTime() - 7 * 86400000);
      const query = new URLSearchParams({source:device.source, device_id:device.id, limit:"100", from:from.toISOString(), to:to.toISOString()});
      try {
        const body = await requestJSON("/api/medicoes?" + query);
        if (atual !== versao) return;
        deviceZone = body.timezone || deviceZone;
        const rows = body.data.filter(m => m.deviceId === device.id && m.source === device.source && (!installationId || m.installationId === installationId));
        mostrar(rows, !rows.length ? "Nenhuma medição neste período." : typeof Chart === "function" ? "" : "Consulte os valores na tabela abaixo.");
      } catch { if (atual === versao) mostrar([], "Não foi possível consultar o histórico deste dispositivo."); }
    });
  }

  function chartHistorico() {
    return new Chart(document.getElementById("performanceChart"), {
      type:"line", data:{labels:[],datasets:[]}, options:{responsive:true, maintainAspectRatio:false,
        scales:{y:{title:{display:true,text:"W"}}}, plugins:{tooltip:{callbacks:{title:items=>new Date(items[0].parsed.x).toLocaleString("pt-BR",{timeZone:deviceZone})}}}}
    });
  }
  const SEM_PLACAS_OFICIAL = "A instalação oficial não tem placas cadastradas. Personalize a instalação para ver a telemetria por painel.";
  function renderDetalhes(paineis, semPlacas = false) {
    const lista = document.getElementById("paineis-detalhe");
    lista.replaceChildren();
    if (!paineis.length) {
      lista.appendChild(criarTexto("metric-delta", semPlacas ? SEM_PLACAS_OFICIAL
        : "Sem telemetria individual de painéis. Uma leitura da instalação não identifica cada painel."));
      return;
    }
    paineis.forEach(painel => {
      const card = criarTexto("painel-detalhe", "");
      card.dataset.estado = painel.status;
      const header = criarTexto("painel-header", "");
      header.append(criarTexto("painel-nome", painel.id), criarTexto("painel-badge badge-" + (["ok","alerta","erro"].includes(painel.status) ? painel.status : "alerta"),
        painel.dados_antigos ? "Leitura antiga" : painel.status === "ok" ? "Normal" : painel.status === "erro" ? "Falha" : painel.status === "alerta" ? "Alerta" : "Sem dados"));
      const stats = criarTexto("painel-stats", "");
      [["Potência", formatarValor(painel.potencia) + " W"], ["Utilização nominal", formatarValor(painel.eficiencia) + "%"]].forEach(([label, valor]) => {
        const stat = criarTexto("painel-stat", "");
        stat.append(criarTexto("ps-label", label), criarTexto("ps-value", valor));
        stats.appendChild(stat);
      });
      card.append(header, stats);
      if (painel.timestamp) card.appendChild(criarTexto("op-caption", nomeOrigem(painel.origem) + " · " + new Date(painel.timestamp).toLocaleString("pt-BR", {timeZone:fusoInstalacao})));
      lista.appendChild(card);
    });
  }

  function renderGraficos(paineis, semPlacas = false) {
    const total = paineis.length;
    const estados = ["ok","alerta","erro","sem_dados"].map(status => paineis.filter(p => p.status === status).length);
    const resumo = total ? estados.map((n,i) => n + " " + ["normais","em alerta","com falha","sem dados"][i]).join(" · ") : "";
    textoEm("estados-resumo", resumo);
    textoEm("estados-empty", total ? "" : semPlacas ? "Sem placas cadastradas." : "Sem telemetria individual.");
    textoEm("paineis-empty", paineis.some(p => valorNumerico(p.potencia)) ? "" : semPlacas ? "Sem placas cadastradas." : "Sem medições individuais para comparar.");
    if (typeof Chart !== "function") {
      if (total) textoEm("paineis-empty", "Consulte os valores na telemetria individual.");
      return;
    }
    if (barChart && pieChart) {
      barChart.data.labels = paineis.map(p => p.id);
      barChart.data.datasets[0].data = paineis.map(p => p.potencia);
      pieChart.data.labels = total ? ["Normal","Alerta","Falha","Sem dados"] : [];
      pieChart.data.datasets[0].data = total ? estados : [];
      barChart.update("none"); pieChart.update("none");
      return;
    }
    barChart = new Chart(document.getElementById("painelBarChart"), {
      type:"bar", data:{ labels:paineis.map(p => p.id), datasets:[{ label:"Potência (W)", data:paineis.map(p => p.potencia), backgroundColor:"rgba(0,208,132,0.6)", borderRadius:4 }] },
      options:{ responsive:true, maintainAspectRatio:false, plugins:{legend:{display:false}} }
    });
    pieChart = new Chart(document.getElementById("painelPieChart"), {
      type:"doughnut", data:{ labels:paineis.length ? ["Normal", "Alerta", "Falha", "Sem dados"] : [], datasets:[{
        data:paineis.length ? estados : [],
        backgroundColor:["#16885e","#c18121","#cc5358","#72888a"], borderWidth:0
      }] }, options:{ responsive:true, maintainAspectRatio:false, cutout:"69%", plugins:{legend:{position:"right",labels:{color:"#7A8FA0",font:{size:10},boxWidth:10}}} }
    });
    if (!perfChart) perfChart = chartHistorico();
  }

  async function carregarDados() {
    if (carregando) return;
    carregando = true;
    try {
      const ativa = visitor?.simulation(), sessao = visitor?.current();
      let dados;
      if (ativa) {
        // Barras por painel lidas do último instante da série simulada da sessão.
        const resultado = await obterSerieSimulada();
        if (!resultado) throw new Error("Simulação indisponível");
        dados = snapshotSimulado(resultado);
        const ultima = resultado.serie.samples.at(-1), nominal = resultado.site.panelPowerWp;
        dados.paineis = (ultima.panels || []).map(painel => ({ id:painel.id, device_id:null, origem:"simulated", timestamp:ultima.timestamp,
          dados_antigos:false, potencia:painel.powerW, eficiencia:valorNumerico(nominal) && nominal > 0 ? Math.round(painel.powerW / nominal * 100) : null,
          status:painel.status }));
        textoEm("panels-scope", "Simulação temporária · " + rotuloSessao(resultado.site) + " · Telemetria simulada e manutenção");
        exibirOrigem(dados);
      } else if (sessao) {
        dados = { ...snapshotSessao(sessao), paineis:[], historico_alertas:[] };
        textoEm("panels-scope", rotuloSessao(sessao) + " · Sem dispositivo físico · Telemetria individual e manutenção");
        textoEm("data-source", "Instalação personalizada — sessão temporária · sem medições");
      } else {
        dados = await requestJSON("/api/dados");
        exibirOrigem(dados);
      }
      exibirLocalNoMenu(dados.instalacao_nome);
      const paineis = Array.isArray(dados.paineis) ? dados.paineis : [];
      const ok = paineis.filter(p => p.status === "ok").length;
      const alerta = paineis.filter(p => p.status === "alerta" || p.status === "erro").length;
      const potencias = paineis.map(p => p.potencia);
      const eficiencias = paineis.map(p => p.eficiencia);
      const potencia = paineis.length && potencias.every(valorNumerico) ? potencias.reduce((a,b) => a+b, 0) : null;
      const eficiencia = paineis.length && eficiencias.every(valorNumerico) ? eficiencias.reduce((a,b) => a+b, 0) / paineis.length : null;
      textoEm("p-ok", paineis.length ? String(ok) : "—");
      textoEm("p-alerta", paineis.length ? String(alerta) : "—");
      textoEm("p-total-ok", paineis.length ? " / " + paineis.length : "");
      textoEm("p-total-alerta", paineis.length ? " / " + paineis.length : "");
      textoEm("p-potencia", formatarValor(potencia));
      textoEm("p-eficiencia", formatarValor(eficiencia));
      document.getElementById("bar-eficiencia").style.width = (valorNumerico(eficiencia) ? Math.max(0, Math.min(100, eficiencia)) : 0) + "%";
      // Simulação na instalação oficial sem placas cadastradas: explica o motivo em vez de "sem telemetria".
      const semPlacas = Boolean(ativa) && !sessao && !paineis.length;
      textoEm("status-txt", alerta ? `${alerta} em alerta ou falha` : sessao && !ativa ? "Sem dispositivo físico na sessão"
        : semPlacas ? SEM_PLACAS_OFICIAL : !ok ? "Sem telemetria individual" : ok === paineis.length ? (ativa ? "Painéis simulados com leituras normais" : "Painéis com leituras normais") : "Telemetria parcial de painéis");
      temTelemetria = true;
      renderDetalhes(paineis, semPlacas);
      renderGraficos(paineis, semPlacas);
      const historico = document.getElementById("hist-alertas");
      historico.replaceChildren();
      const alertas = Array.isArray(dados.historico_alertas) ? dados.historico_alertas : [];
      if (!alertas.length) historico.appendChild(criarTexto("metric-delta", ativa ? "Nenhum alerta na série simulada." : sessao ? "Nenhum alerta registrado na sessão." : "Nenhum alerta registrado."));
      alertas.forEach(alerta => {
        const item = criarTexto("hist-item", "");
        const hora = alerta.timestamp ? new Date(alerta.timestamp).toLocaleString("pt-BR", {timeZone:dados.timezone}) : alerta.hora || "";
        item.append(criarTexto("hist-msg", alerta.msg), criarTexto("hist-time", (alerta.origem === "simulated" ? "Simulada · " : "") + hora));
        historico.appendChild(item);
      });
    } catch(e) {
      textoEm("status-txt", "Não foi possível atualizar a telemetria." + (temTelemetria ? " Exibindo o último resultado." : ""));
      if (!temTelemetria) ["paineis-empty","estados-empty","paineis-detalhe","hist-alertas"].forEach(id=>textoEm(id,"Consulta indisponível."));
    } finally { carregando = false; document.getElementById("device-bento").setAttribute("aria-busy","false"); }
  }

  initManutencoes(conectarDispositivos);
  carregarDados();
  setInterval(carregarDados, 5000);
}

function initManutencoes(aoListarDispositivos) {
  const campo = document.getElementById("manut-desc");
  const campoData = document.getElementById("manut-data");
  campo.maxLength = 500;
  campoData.value = dataLocalISO();
  campo.addEventListener("input", () => campo.setCustomValidity(""));
  const scope = document.getElementById("manut-scope");
  const temporary = () => scope.value !== "official";
  const maxRecords = 50;
  const storageKey = "ecoflow.maintenance.v1";
  function localRecords() {
    const records = JSON.parse(sessionStorage.getItem(storageKey) || "[]");
    if (!Array.isArray(records)) throw new Error("Lista inválida");
    return records.slice(0, maxRecords).filter(item => typeof item?.id === "string" &&
      typeof item.description === "string" && item.description.length <= 500 &&
      dataISOValida(item.performedAt) && !item.deviceId);
  }
  function saveRecords(records) {
    if (records.length > maxRecords) throw new Error("Limite da aba");
    sessionStorage.setItem(storageKey, JSON.stringify(records));
  }
  let editando = null;
  const cancelar=document.getElementById("manut-cancel");
  const salvar=document.getElementById("manut-submit");
  function modoEdicao(id) {
    editando = id;
    cancelar.hidden = !id;
    salvar.textContent = temporary() ? (id ? "Salvar nesta aba" : "Registrar nesta aba")
      : (id ? "Salvar alterações oficiais" : "Registrar manutenção oficial");
  }
  cancelar.addEventListener("click",()=>{ if(salvando)return; modoEdicao(null); campo.value=""; campoData.value=dataLocalISO(); document.getElementById("manut-painel").value=""; });
  let salvando = false;
  let versaoManutencoes = 0;

  function updateScope() {
    const select = document.getElementById("manut-painel");
    select.value = "";
    select.disabled = temporary();
    modoEdicao(null);
    textoEm("manut-title", temporary() ? "Manutenções temporárias" : "Manutenções oficiais");
    textoEm("manut-dispositivos-status", temporary()
      ? "Demonstração para a instalação inteira. Os registros ficam somente nesta aba." : "");
    document.getElementById("manut-list").replaceChildren();
    void carregarManutencoes();
  }
  window.addEventListener("pageshow", event => { if (event.persisted) void carregarManutencoes(); });
  scope.addEventListener("change", () => {
    campo.value = "";
    campoData.value = dataLocalISO();
    updateScope();
  });

  async function carregarDispositivos() {
    try {
      const body = await requestJSON("/api/dispositivos");
      if (body.timezone && !editando && campoData.value === dataLocalISO()) {
        usarFuso(body.timezone);
        campoData.value = dataLocalISO();
      }
      if (!Array.isArray(body.data)) throw new Error("Resposta inválida");
      const seletor = document.getElementById("manut-painel");
      const selecionado = seletor.value;
      aoListarDispositivos?.(body.data, body.installationId);
      const dispositivos = body.data.filter(item => item.source === "real");
      seletor.replaceChildren();
      const instalacao = criarTexto("", "Instalação inteira", "option");
      instalacao.value = "";
      seletor.appendChild(instalacao);
      dispositivos.forEach(dispositivo => {
        const opcao = criarTexto("", dispositivo.name, "option");
        opcao.value = dispositivo.id;
        seletor.appendChild(opcao);
      });
      seletor.value = dispositivos.some(item => item.id === selecionado) ? selecionado : "";
      if (!temporary()) textoEm("manut-dispositivos-status", dispositivos.length ? "" : "Nenhum dispositivo real cadastrado; registre para a instalação inteira.");
    } catch(e) { textoEm("op-registry", "Não foi possível consultar os dispositivos cadastrados."); if (!temporary()) textoEm("manut-dispositivos-status", "Dispositivos indisponíveis. Você pode registrar para a instalação inteira."); }
  }

  async function carregarManutencoes(aposGravacao = false) {
    const versao = ++versaoManutencoes;
    try {
      const local = temporary();
      const body = local ? { data: localRecords() } : await requestJSON("/api/manutencoes");
      if (versao !== versaoManutencoes) return;
      if (!Array.isArray(body.data)) throw new Error("Resposta inválida");
      const lista = document.getElementById("manut-list");
      lista.replaceChildren();
      if (!body.data.length) lista.appendChild(criarTexto("metric-delta", local ? "Nenhuma manutenção registrada nesta aba." : "Nenhuma manutenção registrada no servidor."));
      body.data.forEach(registro => {
        const item = criarTexto("manut-item", "");
        const data = typeof registro.performedAt === "string" ? registro.performedAt.slice(0, 10).split("-").reverse().join("/") : "—";
        item.append(criarTexto("manut-data", data), criarTexto("manut-desc", registro.description || ""),
          criarTexto("manut-painel", registro.deviceId ? "Dispositivo" : "Instalação"));
        const editar=criarTexto("tab","Editar","button"), excluir=criarTexto("tab","Excluir","button");
        editar.onclick=()=>{ if(salvando)return; modoEdicao(registro.id);campo.value=registro.description;campoData.value=registro.performedAt;
          const select=document.getElementById("manut-painel"); select.value=registro.deviceId || "";
          if(registro.deviceId && select.value!==registro.deviceId){ const opt=criarTexto("","Dispositivo do registro","option");opt.value=registro.deviceId;select.appendChild(opt);select.value=registro.deviceId; } campo.focus(); };
        excluir.onclick=async()=>{ if(salvando || !window.confirm("Excluir o registro de "+data+"? "+registro.description))return;
          scope.disabled = salvando = true;
          try {
            if (local) saveRecords(localRecords().filter(item => item.id !== registro.id));
            else {
              const key = await solicitarCredencial({titulo:"Excluir manutenção",acao:"Confirmar exclusão"});
              if (!key) return;
              await requestJSON("/api/manutencoes/"+registro.id,{method:"DELETE",headers:{"X-Admin-Key":key}});
            }
            if(editando===registro.id){modoEdicao(null);campo.value="";} await carregarManutencoes();
          } catch {textoEm("manut-status","Não foi possível confirmar a exclusão. Consulte o registro e a autorização.");}finally{scope.disabled = salvando = false;} };
        item.append(editar,excluir);
        lista.appendChild(item);
      });
      textoEm("manut-status", local ? `Sessão temporária · até ${maxRecords} registros.` : "Registros salvos no servidor.");
    } catch(e) {
      if (versao !== versaoManutencoes) return;
      textoEm("manut-status", aposGravacao
        ? "Manutenção salva. Não foi possível atualizar a lista; recarregue a página para consultar."
        : "Não foi possível carregar as manutenções. Tente novamente.");
    }
  }

  // O legado permanece no navegador até uma ação explícita do usuário.
  const rascunhos = document.getElementById("manut-rascunhos");
  rascunhos.replaceChildren();
  try {
    const raw = localStorage.getItem("manutencoes");
    if (raw !== null) {
      const legado = JSON.parse(raw);
      const registros = normalizarManutencoes(legado);
      textoEm("manut-legado-status", registros.length
        ? "Revise os rascunhos e confira o destino antes de registrar. Os originais permanecem neste navegador."
        : Array.isArray(legado) && !legado.length ? "Nenhum rascunho local."
        : "Há dados locais em formato não reconhecido. O conteúdo original foi preservado.");
      registros.forEach(registro => {
        const item = criarTexto("manut-item", "");
        item.append(criarTexto("manut-data", registro.data), criarTexto("manut-desc", registro.desc), criarTexto("manut-painel", registro.painel));
        const revisar = criarTexto("tab", "Revisar e registrar", "button");
        revisar.type = "button";
        revisar.addEventListener("click", () => {
          if(salvando)return; modoEdicao(null);
          campo.value = registro.desc;
          campoData.value = registro.data.split("/").reverse().join("-");
          document.getElementById("manut-painel").value = "";
          campo.setCustomValidity("");
          campo.focus();
          textoEm("manut-status", "Rascunho preenchido. Confirme a instalação ou dispositivo antes de registrar.");
        });
        item.appendChild(revisar);
        rascunhos.appendChild(item);
      });
    }
  } catch(e) { textoEm("manut-legado-status", "Não foi possível ler os rascunhos locais. O conteúdo original foi preservado."); }

  window.adicionarManutencao = async function() {
    if (salvando) return;
    const description = campo.value.trim();
    const performedAt = campoData.value;
    const deviceId = temporary() ? "" : document.getElementById("manut-painel").value;
    if (!description || description.length > 500 || !dataISOValida(performedAt)
      || (deviceId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(deviceId))) {
      campo.setCustomValidity("Informe uma descrição de até 500 caracteres, data e dispositivo válidos.");
      campo.reportValidity();
      return;
    }
    campo.setCustomValidity("");
    if (temporary()) {
      try {
        const records = localRecords();
        const entry = { id: editando || crypto.getRandomValues(new Uint32Array(4)).join("-"), description, performedAt };
        saveRecords(editando ? records.map(item => item.id === editando ? entry : item) : [entry, ...records]);
        modoEdicao(null);
        campo.value = "";
        await carregarManutencoes();
      } catch {
        textoEm("manut-status", `Confira o armazenamento da sessão e o limite de ${maxRecords} registros nesta aba.`);
      }
      return;
    }
    scope.disabled = salvando = true;
    try {
      const chave = await solicitarCredencial({ titulo:editando?"Editar manutenção":"Registrar manutenção", acao:"Salvar no servidor" });
      if (!chave) return;
      await requestJSON("/api/manutencoes"+(editando?"/"+editando:""), {
        method:editando?"PUT":"POST", headers:{ "Content-Type":"application/json", "X-Admin-Key":chave },
        body:JSON.stringify({ description, performedAt, ...(deviceId ? { deviceId } : {}) })
      });
      modoEdicao(null); campo.value = "";
      await carregarManutencoes(true);
    } catch(e) { textoEm("manut-status", e.status === 401 || e.status === 403
      ? "Chave de administrador inválida ou acesso não autorizado."
      : "Não foi possível confirmar a gravação. O formulário foi preservado; confira os registros antes de tentar novamente."); }
    finally { scope.disabled = salvando = false; }
  };
  carregarDispositivos();
  updateScope();
}

// ══════════════════════════════════════════════════════
// PREVISÃO (previsao.html)
// ══════════════════════════════════════════════════════
function initPrevisao() {
  const temporary = visitor?.current();
  let cidadeSelecionada = null;
  let climaCarregado = false;
  let geracaoHoraChart, impactoChart, chartLocation;
  let requisicaoAtual = 0;
  let carregando = false;
  let weatherPending = false;
  let weatherRevision;
  let diasComparaveis = [];
  function compararDias() {
    const dia = id => diasComparaveis.find(d => d.data === document.getElementById(id).value);
    const a = dia("weather-from"), b = dia("weather-to");
    textoEm("weather-difference", valorNumerico(a?.geracao_est) && valorNumerico(b?.geracao_est)
      ? a.data + " → " + b.data + " · variação estimada de " + formatarValor(b.geracao_est-a.geracao_est,2) + " kWh."
      : "Cobertura insuficiente para comparar a geração.");
  }
  for (const id of ["weather-from","weather-to"]) document.getElementById(id).addEventListener("change", compararDias);

  async function carregarDados(cidade = cidadeSelecionada, atualizarSolar = false) {
    const requisicao = ++requisicaoAtual;
    carregando = true;
    const trocando = cidade !== cidadeSelecionada || Boolean(temporary && !climaCarregado);
    cidadeSelecionada = cidade;
    document.getElementById("weather-bento").setAttribute("aria-busy","true");
    const novaTentativa = document.getElementById("weather-retry");
    if (!novaTentativa.disabled) novaTentativa.hidden = true;
    if (trocando) {
      climaCarregado = false;
      geracaoHoraChart?.destroy(); impactoChart?.destroy();
      geracaoHoraChart = null; impactoChart = null; chartLocation = null;
      textoEm("clima-cidade-nome", cidade?.nome || temporary?.name || "Local da instalação");
      textoEm("header-cidade", cidade ? "Previsão para a cidade consultada." : "Condições meteorológicas da instalação.");
      textoEm("clima-origem", "Meteorologia · Open-Meteo");
      textoEm("solar-weather-method", "Consultando irradiância…");
      document.getElementById("clima-icon-big").replaceChildren();
      textoEm("clima-desc-big","Consultando meteorologia…");
      for (const id of ["clima-temp-big","c-nuvens","c-vento","c-umidade","c-fator","c-uv"]) textoEm(id,"—");
      document.getElementById("weather-bento").dataset.ceu = "";
      renderHorarios(null); renderPrevisao7([]); renderImpactoChart([]); renderGeracaoHora(null);
      document.getElementById("cidade-instalacao").hidden = !cidade;
    }
    let url = "/api/dados";
    if (cidade) {
      const coordenadas = Number.isFinite(cidade.lat) && Number.isFinite(cidade.lon)
        ? `?lat=${encodeURIComponent(cidade.lat)}&lon=${encodeURIComponent(cidade.lon)}` : "";
      url = `/api/buscar-cidade/${encodeURIComponent(cidade.nome)}${coordenadas}`;
      document.getElementById("ultima-atualizacao").textContent = `Buscando ${cidade.nome}...`;
    }
    try {
      let d;
      if (temporary) {
        let projection;
        if (cidade) {
          let selected = cidade;
          if (!Number.isFinite(cidade.lat) || !Number.isFinite(cidade.lon)) {
            const { data } = await requestJSON(`/api/buscar-cidade/${encodeURIComponent(cidade.nome)}?sugestoes=1`);
            if (!data?.length) throw Object.assign(new Error("Cidade não encontrada"), { status: 404 });
            selected = { ...data[0], nome: data[0].cidade };
          }
          projection = await visitor.project({ ...temporary, name: selected.nome, latitude: selected.lat, longitude: selected.lon,
            timezone: selected.timezone || temporary.timezone });
        } else projection = await visitor.load(atualizarSolar);
        const site = projection.installation;
        d = { ...projection, timezone: site.timezone, instalacao_nome: site.name, cidade: site.name, lat: site.latitude, lon: site.longitude };
      } else d = cidade ? await consultarCidadeComReserva(url, cidade) : await requestJSON(url);
      if (requisicao !== requisicaoAtual) return;
      if (!Array.isArray(d.previsao)) throw new Error("Resposta de clima inválida");
      if (!cidade || temporary) usarFuso(d.timezone);
      if (!cidade) exibirLocalNoMenu(d.instalacao_nome);
      const clima = d.origem === "simulated" && !cidade ? d.clima_observado : d.clima;
      const local = clima?.cidade || d.cidade || cidade?.nome || d.instalacao_nome || "Local da instalação";
      weatherPending = Boolean(d.meteorologia?.awaitingCompatible || d.previsao_meteorologia?.awaitingCompatible);
      const locationKey = JSON.stringify([local, d.lat, d.lon]);
      const mudouLocal = chartLocation !== locationKey;
      if (mudouLocal) {
        geracaoHoraChart?.destroy(); impactoChart?.destroy();
        geracaoHoraChart = null; impactoChart = null; chartLocation = locationKey;
      }
      textoEm("clima-cidade-nome", local);
      textoEm("header-cidade", cidade ? "Previsão para a cidade consultada." : "Condições meteorológicas da instalação.");
      textoEm("clima-origem", "Meteorologia · Open-Meteo");
      document.getElementById("cidade-instalacao").hidden = !cidade;
      if (!cidade) textoEm("mapa-origem", temporary ? "Instalação personalizada sem histórico próprio."
        : "Instalação · " + nomeOrigem(d.origem) + (d.timezone ? " · " + d.timezone : ""));
      document.getElementById("weather-bento").dataset.ceu = clima?.icone || "";
      if (clima) renderClima(clima);
      else {
        document.getElementById("clima-icon-big").replaceChildren();
        textoEm("clima-desc-big", "Clima ainda não disponível");
        ["clima-temp-big", "c-umidade", "c-vento", "c-nuvens", "c-fator", "c-uv"].forEach(id => textoEm(id, "—"));
      }
      // O histórico continua pertencendo à instalação, independentemente da cidade consultada.
      if (!cidade && temporary) textoEm("heatmap-wrap-big", "A sessão temporária não possui medições.");
      else if (!cidade) renderHeatmap(d.heatmap);
      const applySolar = solar => {
        if(requisicao !== requisicaoAtual) return;
        document.getElementById("weather-retry").hidden = !!clima && !climaAntigo(clima) && !!solar && !solar.stale;
        const daily=(solar?.days || []).map(day=>({label:day.date.slice(8)+"/"+day.date.slice(5,7),kWh:day.energyKWh}));
        const forecast=d.previsao.map(p=>({...p,geracao_est:daily.find(day=>day.label===p.data)?.kWh ?? null}));
        renderPrevisao7(forecast); renderImpactoChart(forecast); renderGeracaoHora(solar); renderHorarios(solar);
        weatherPending ||= Boolean(solar?.meteorologia?.awaitingCompatible);
        textoEm("solar-weather-method",solar ? [
          ...(window.EcoFlowSolar?.scheduleText(solar.meteorologia, solar.timezone) || []),
          formatarValor(solar.assumptions.installedPowerW/1000,2)+" kWp · desempenho "+formatarValor(solar.assumptions.ratio*100)+"% · "+solar.timezone,
        ].join(" · ") : "Irradiância horária indisponível.");
      };
      if (temporary) applySolar(d.solar);
      else if (!cidade && window.EcoFlowSolar) {
        if (mudouLocal) applySolar(null);
        const key = JSON.stringify(d.weather_revision);
        const changed = weatherRevision !== undefined && key !== weatherRevision;
        weatherRevision = key;
        window.EcoFlowSolar.load(atualizarSolar || changed).then(solar => {
          applySolar(solar.settingsRevision < d.weather_revision?.[0] ? null : solar);
        }).catch(()=>applySolar(null));
      } else {
        applySolar(cidade ? d.solar : null);
      }
      climaCarregado = true;
      cidadeSelecionada = cidade ? { nome:d.cidade || cidade.nome, lat:d.lat, lon:d.lon, timezone:d.timezone || cidade.timezone } : null;
      if (!clima) document.getElementById("weather-retry").hidden = false;
      const schedule = window.EcoFlowSolar?.scheduleText(cidade && !temporary ? clima?.meteorologia : d.meteorologia,
        fusoInstalacao, "Última atualização") || [];
      textoEm("ultima-atualizacao", [clima ? "Observação: " + horarioClima(clima) : "Clima indisponível.", ...schedule].join(" · "));
      textoEm("forecast-weather-schedule", cidade && !temporary ? "" : (window.EcoFlowSolar?.scheduleText(d.previsao_meteorologia,
        fusoInstalacao, "Previsão atualizada") || []).join(" · "));
    } catch(e) {
      if (requisicao === requisicaoAtual) {
        document.getElementById("weather-retry").hidden = false;
        const mensagem = e.retryAfter ? "Limite temporário do Open-Meteo. Aguarde " + e.retryAfter + " s." :
          e.status === 404 ? "Cidade não encontrada." : cidade ? `Não foi possível carregar ${cidade.nome}.` : "Não foi possível atualizar o clima.";
        textoEm("ultima-atualizacao", mensagem + (climaCarregado ? " Exibindo o último resultado." : " Tente novamente."));
        if (!climaCarregado) {
          // 502 com Retry-After é o servidor reportando o limite do Open-Meteo; sem prazo, mantém a mensagem de sempre.
          const limiteServidor = e.status === 502 && e.retryAfter > 0;
          const aviso = limiteServidor ? "O Open-Meteo está limitando as consultas do servidor. Nova tentativa a partir de " +
            new Intl.DateTimeFormat("pt-BR", { timeZone:fusoInstalacao, hour:"2-digit", minute:"2-digit" }).format(new Date(Date.now() + e.retryAfter * 1000))
            : "Consulta indisponível.";
          ["clima-desc-big","forecast-7","horarios-list","hora-vazia","impacto-vazio"].forEach(id=>textoEm(id,aviso));
        }
      }
    } finally {
      if (requisicao === requisicaoAtual) { carregando = false; document.getElementById("weather-bento").setAttribute("aria-busy","false"); }
    }
  }

  document.getElementById("cidade-instalacao").addEventListener("click", () => carregarDados(null));
  const botaoNovaTentativa = document.getElementById("weather-retry");
  botaoNovaTentativa.addEventListener("click", () => comEstadoDeCarregamento(botaoNovaTentativa, () => carregarDados(cidadeSelecionada, true)));

  function renderClima(c) {
    if (!c) return;
    document.getElementById("clima-icon-big").innerHTML = iconeClima(c.icone);
    textoEm("clima-temp-big", valorNumerico(c.temperatura) ? c.temperatura.toLocaleString("pt-BR") + "°C" : "—");
    document.getElementById("clima-desc-big").textContent = c.descricao;
    const nomeCidade = document.getElementById("clima-cidade-nome");
    if (nomeCidade && c.cidade) nomeCidade.textContent = c.cidade;


    textoEm("c-umidade", valorNumerico(c.umidade) ? formatarValor(c.umidade) + "%" : "—");
    textoEm("c-vento", valorNumerico(c.vento) ? c.vento.toLocaleString("pt-BR") + " km/h" : "—");
    textoEm("c-nuvens", valorNumerico(c.nebulosidade) ? formatarValor(c.nebulosidade) + "%" : "—");
    textoEm("c-uv", formatarValor(c.indice_uv,1));
    const pct = valorNumerico(c.fator_geracao) ? Math.round(c.fator_geracao * 100) : null;
    const fEl = document.getElementById("c-fator");
    fEl.textContent = pct === null ? "—" : `${pct}%`;
    fEl.style.color = pct >= 80 ? "var(--verde)" : pct >= 50 ? "var(--amber)" : "var(--red)";
  }

  function renderPrevisao7(prev) {
    const grid = document.getElementById("forecast-7");
    if (!prev || !prev.length) { grid.textContent = "Previsão meteorológica ainda não disponível."; return; }
    grid.replaceChildren();
    const dailyMax = Math.max(0, ...prev.map(day => day.geracao_est || 0));
    for (const dia of prev.slice(0,7)) {
      const card = criarTexto("forecast-card", "");
      const icone = criarTexto("fc-icon", "");
      icone.innerHTML = iconeClima(dia.icone);
      card.append(criarTexto("fc-dia", dia.dia), criarTexto("fc-data", dia.data), icone,
        criarTexto("fc-desc", dia.descricao), criarTexto("fc-temp", formatarValor(dia.temp_max) + "° / " + formatarValor(dia.temp_min) + "°"));
      if (dia.chuva > 0) card.appendChild(criarTexto("fc-data", formatarValor(dia.chuva,1) + " mm"));
      if (valorNumerico(dia.geracao_est)) {
        const track = criarTexto("day-energy", "");
        const bar = criarTexto("", "");
        bar.style.width = (dailyMax ? dia.geracao_est / dailyMax * 100 : 0) + "%";
        track.appendChild(bar); card.appendChild(track);
      }
      card.appendChild(criarTexto("fc-ger",formatarValor(dia.geracao_est,1) + " kWh estimados"));
      grid.appendChild(card);
    }
  }

  function renderGeracaoHora(solar) {
    const hours=solar?.hours || [];
    const labels=hours.map(h=>new Date(Date.parse(h.endAt)-3600000).toLocaleTimeString("pt-BR",{timeZone:solar.timezone,hour:"2-digit",minute:"2-digit"}));
    const estimada=hours.map(h=>valorNumerico(h.powerW) ? h.powerW/1000 : null);
    tabelaValores("horas-valores", labels.map((h,i) => [h,formatarValor(estimada[i],2),formatarValor(hours[i].energyKWh,2),hours[i].kind === "historical" ? "Estimativa histórica" : "Previsão"]));
    textoEm("hora-vazia", labels.length ? (typeof Chart === "function" ? "" : "Consulte os valores por hora abaixo.") : "Sem dados meteorológicos para esta estimativa.");
    if (typeof Chart !== "function") return;
    if (geracaoHoraChart) {
      geracaoHoraChart.data.labels = labels;
      geracaoHoraChart.data.datasets[0].data = estimada;
      geracaoHoraChart.update("none"); return;
    }
    geracaoHoraChart = new Chart(document.getElementById("geracaoHoraChart"), {
      type:"bar",
      data:{ labels, datasets:[{ label:"Potência estimada (kW)", data:estimada, backgroundColor:"rgba(0,208,132,0.6)", borderColor:"#00D084", borderWidth:1, borderRadius:4 }] },
      options:{ responsive:true, maintainAspectRatio:false, plugins:{legend:{display:false}},
        scales:{ x:{ticks:{color:"#7A8FA0",font:{size:10}},grid:{color:"rgba(255,255,255,0.04)"}}, y:{ticks:{color:"#7A8FA0",font:{size:10}},grid:{color:"rgba(255,255,255,0.04)"}} }
      }
    });
  }

  function renderHorarios(solar) {
    const list=document.getElementById("horarios-list");list.replaceChildren();
    const hours=(solar?.hours || []).filter(h=>h.powerW>0).sort((a,b)=>b.powerW-a.powerW).slice(0,3);
    if (!hours.length) list.textContent="Sem janelas de produção estimada disponíveis.";
    hours.forEach(h=>list.appendChild(criarTexto("",new Date(Date.parse(h.endAt)-3600000).toLocaleTimeString("pt-BR",{timeZone:solar.timezone,hour:"2-digit",minute:"2-digit"})+" · "+formatarValor(h.powerW)+" W médios")));
  }

  function renderImpactoChart(prev) {
    prev = Array.isArray(prev) ? prev : [];
    diasComparaveis = prev;
    ["weather-from","weather-to"].forEach((id, index) => {
      const select = document.getElementById(id), antes = select.value;
      select.replaceChildren(...prev.map(d => {
        const option = document.createElement("option");
        option.textContent = d.data; option.value = d.data;
        return option;
      }));
      select.value = prev.some(d => d.data === antes) ? antes : prev[index]?.data || "";
      select.disabled = prev.length < 2;
    });
    compararDias();
    const labels = prev.map(p=>p.dia);
    const ger    = prev.map(p=>p.geracao_est);
    const faixa = document.getElementById("cloud-days");
    faixa.replaceChildren();
    for (const dia of prev) {
      const item = criarTexto("cloud-day", "", "li");
      const pct = dia.nebulosidade;
      item.append(criarTexto("", dia.dia, "small"), criarTexto("", valorNumerico(pct) ? formatarValor(pct) + "%" : "—", "strong"));
      if (valorNumerico(pct)) {
        const medidor = document.createElement("meter");
        medidor.max = 100;
        medidor.value = pct;
        medidor.setAttribute("aria-hidden", "true");
        item.appendChild(medidor);
      }
      faixa.appendChild(item);
    }
    tabelaValores("impacto-valores", prev.map(p => [p.data || p.dia,formatarValor(p.geracao_est,2),formatarValor(p.nebulosidade)]));
    textoEm("impacto-vazio", ger.some(valorNumerico) ? (typeof Chart === "function" ? "" : "Consulte os valores diários abaixo.") : "Sem estimativa de energia para o período.");
    if (typeof Chart !== "function") return;
    if (impactoChart) {
      impactoChart.data.labels = labels;
      impactoChart.data.datasets[0].data = ger;
      impactoChart.update("none"); return;
    }
    impactoChart = new Chart(document.getElementById("climaGeracaoChart"), {
      type:"bar",
      data:{ labels, datasets:[
        { label:"Energia estimada", data:ger, backgroundColor:"#bc9142", borderRadius:5 }
      ]},
      options:{ responsive:true, maintainAspectRatio:false,
        plugins:{ legend:{display:false}, tooltip:{callbacks:{label:ctx=>formatarValor(ctx.raw,2)+" kWh estimados"}} },
        scales:{ y:{beginAtZero:true,title:{display:true,text:"kWh"}}, x:{grid:{display:false}} }
      }
    });
  }

  function renderHeatmap(dados) {
    if (!dados || !dados.length) { textoEm("heatmap-wrap-big", "Nenhum histórico de geração registrado. O mapa será preenchido com dados da instalação."); return; }
    const wrap  = document.getElementById("heatmap-wrap-big");
    const horas = [6,7,8,9,10,11,12,13,14,15,16,17,18];
    const max   = 2.6;
    const cor = v => { if(v<=0) return "var(--bg3)"; const t=Math.min(v/max,1); return `rgba(0,${Math.round(130+t*125)},${Math.round(80+t*50)},${0.2+t*0.8})`; };
    let html = `<div class="heatmap-wrap"><table class="heatmap-table"><thead><tr><th></th>`;
    horas.forEach(h => html += `<th>${h}h</th>`);
    html += `</tr></thead><tbody>`;
    dados.forEach(row => {
      html += `<tr><td class="hm-day">${String(row.dia).replace(/&/g,"&amp;").replace(/</g,"&lt;")}</td>`;
      horas.forEach(h => {
        const valor = row.horas?.[h];
        const disponivel = valorNumerico(valor);
        html += `<td style="background:${disponivel ? cor(valor) : "var(--bg3)"}" title="${h}h: ${disponivel ? valor.toFixed(2) + " kW" : "sem medição"}"></td>`;
      });
      html += `</tr>`;
    });
    html += `</tbody></table></div>`;
    wrap.innerHTML = html;
  }

  // ── Autocomplete de cidade ──────────────────────────
let timeoutBusca;
let versaoSugestoes = 0;

document.getElementById("input-cidade").addEventListener("input", function() {
  fecharSugestoes();
  const termo = this.value.trim();
  // O backend recusa termos com menos de 3 letras.
  if (termo.length < 3) { fecharSugestoes(); return; }

  timeoutBusca = setTimeout(() => buscarSugestoes(termo), 400);
});

document.getElementById("input-cidade").addEventListener("keydown", function(e) {
  if (e.key === "Enter") {
    e.preventDefault();
    clearTimeout(timeoutBusca);
    const primeira = document.querySelector(".sugestao-item");
    if (primeira) primeira.click();
    else window.buscarCidade();
  }
  if (e.key === "Escape") fecharSugestoes();
});

// Fecha sugestões ao clicar fora
document.addEventListener("mousedown", function(e) {
  if (!e.target.closest("#input-cidade") && !e.target.closest("#sugestoes-lista")) {
    fecharSugestoes();
  }
});

async function buscarSugestoes(termo) {
  const versao = versaoSugestoes;
  try {
    // Direto no Open-Meteo pelo navegador; se falhar por rede, CORS ou 5xx, usa a rota do backend.
    const data = window.EcoFlowOpenMeteo
      ? await window.EcoFlowOpenMeteo.searchCities(termo)
      : (await requestJSON("/api/buscar-cidade/" + encodeURIComponent(termo) + "?sugestoes=1")).data;
    if (versao !== versaoSugestoes || document.getElementById("input-cidade").value.trim() !== termo) return;
    if (!data?.length) { mostrarAvisoBusca("Nenhuma cidade encontrada."); return; }
    mostrarSugestoes(data);
  } catch(e) {
    if (versao !== versaoSugestoes || e.name === "AbortError") return;
    // Mesmos textos de "Minha instalação"; 404 é a busca sem resultados.
    mostrarAvisoBusca(e.status === 404 ? "Nenhuma cidade encontrada."
      : e.status === 429 || e.retryAfter ? "A busca está temporariamente limitada. Aguarde e tente novamente."
      : "Busca indisponível. Tente novamente.");
  }
}

// Aviso curto abaixo do campo, no mesmo contêiner das sugestões: some ao digitar de novo ou ao escolher uma cidade.
function mostrarAvisoBusca(mensagem) {
  const lista = obterListaSugestoes();
  const aviso = document.createElement("div");
  aviso.className = "sugestao-aviso";
  aviso.setAttribute("role", "status");
  aviso.style.cssText = "padding:10px 14px;font-size:13px;color:var(--text2);background:var(--bg2)";
  aviso.textContent = mensagem;
  lista.replaceChildren(aviso);
}

function mostrarSugestoes(resultados) {
  const lista = obterListaSugestoes();
  lista.replaceChildren();
  resultados.forEach(r => {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "sugestao-item";
    item.style.cssText = "width:100%;padding:10px 14px;cursor:pointer;font-size:13px;text-align:left;color:var(--text);background:var(--bg2);border:0;border-bottom:1px solid var(--border)";
    item.textContent = r.cidade + (r.country ? " · " + r.country : "");
    item.addEventListener("click", function() {
      fecharSugestoes();
      document.getElementById("input-cidade").value = "";
      selecionarCidade(r.cidade, r.lat, r.lon, r.timezone);
    });
    lista.appendChild(item);
  });
}

function obterListaSugestoes() {
  let lista = document.getElementById("sugestoes-lista");
  if (!lista) {
    lista = document.createElement("div");
    lista.id = "sugestoes-lista";
    lista.style.cssText = `
      position:absolute; top:100%; left:0; right:0;
      background:var(--bg2); border:1px solid var(--border);
      border-radius:10px; margin-top:4px; z-index:500;
      box-shadow:var(--shadow); overflow:hidden;
    `;
    document.getElementById("input-cidade").parentElement.style.position = "relative";
    document.getElementById("input-cidade").parentElement.appendChild(lista);
  }
  return lista;
}

function fecharSugestoes() {
  clearTimeout(timeoutBusca);
  versaoSugestoes++;
  const lista = document.getElementById("sugestoes-lista");
  if (lista) lista.remove();
}

async function selecionarCidade(nome, lat, lon, timezone) {
  await carregarDados({ nome, lat, lon, timezone });
}

window.buscarCidade = async function() {
  const nome = document.getElementById("input-cidade").value.trim();
  if (!nome) return;
  fecharSugestoes();
  document.getElementById("input-cidade").value = "";
  await selecionarCidade(nome);
};

  carregarDados();
  if (temporary) window.addEventListener("ecoflow-visit-aged", () => { if (!cidadeSelecionada) carregarDados(); });
  setInterval(() => { if (!temporary && !document.hidden && !cidadeSelecionada && !carregando) carregarDados(); }, 60000);
  setInterval(() => { if (!temporary && weatherPending && !document.hidden && !cidadeSelecionada && !carregando) carregarDados(); }, 5000);
}

// ══════════════════════════════════════════════════════
// RELATÓRIOS (relatorios.html)
// ══════════════════════════════════════════════════════
function criarCSVMedicoes(medicoes) {
  function celula(valor) {
    if (valor === null || valor === undefined) return "";
    if (valorNumerico(valor)) return String(valor);
    let texto = String(valor);
    if (/^[=+\-@\t\r]/.test(texto)) texto = "'" + texto;
    return '"' + texto.replace(/"/g, '""') + '"';
  }
  const linhas = [["Origem", "Instalação", "Dispositivo", "Data da medição (ISO)", "Recebido em (ISO)", "Tensão (V)", "Corrente (A)", "Potência (W)", "Temperatura (°C)", "Origem do horário", "Sequência"],
    ...medicoes.map(m => [m.source, m.installationId, m.deviceId, m.measuredAt, m.receivedAt, m.voltageV, m.currentA, m.powerW, m.temperatureC, m.timeBasis, m.sequence])];
  return linhas.map(linha => linha.map(celula).join(";")).join("\n");
}

function initRelatorios() {
  let medicoes = null;
  let erroMedicoes = false;
  let todas = [], installationId = null, installationName = null, chartMedicoes;
  // "real" para a instalação oficial; "simulated" para a série da sessão com "Simular dia" ativo;
  // "sessao" para a instalação personalizada sem simulação (sem dispositivo físico nem medições).
  let origemRelatorio = "real";
  const rotulos = () => origemRelatorio === "simulated"
    ? { plural:"medições simuladas", grafico:"Potência simulada (W)", arquivo:"ecoflow_medicoes_simuladas_ate100" }
    : origemRelatorio === "sessao"
      ? { plural:"medições na sessão", grafico:"Potência medida (W)", arquivo:"ecoflow_medicoes_sessao" }
      : { plural:"medições reais", grafico:"Potência medida (W)", arquivo:"ecoflow_medicoes_reais_ate100" };
  const filtro = document.getElementById("report-device");
  let reportZone="America/Sao_Paulo";
  const formatoData = value => new Date(value).toLocaleString("pt-BR", { timeZone:reportZone });
  const plot = document.getElementById("report-plot");
  const note = document.getElementById("report-plot-note");
  function plotStatus(estado, mensagem) {
    plot.dataset.state = estado;
    plot.setAttribute("aria-busy", String(estado === "loading"));
    note.textContent = mensagem;
    note.hidden = !mensagem;
  }
  filtro.addEventListener("change", () => {
    medicoes = filtro.value ? todas.filter(m => m.deviceId === filtro.value) : todas;
    renderGraficos(medicoes);
  });
  textoEm("data-source", "Instalação oficial · histórico de medições reais e exportações por dispositivo.");

  function renderGraficos(registros) {
    const serie = [...registros].sort((a,b) => Date.parse(a.measuredAt) - Date.parse(b.measuredAt));
    const instantes = serie.map(m => m.measuredAt);
    const dispositivos = [...new Set(serie.map(m => m.deviceId))];
    const conjuntos = dispositivos.map((deviceId,index) => {
      return {
        label:rotulos().grafico + " — " + deviceId,
        data:serie.map(m => m.deviceId === deviceId ? m.powerW : null),
        pointStyle:["circle","rectRot","triangle","rect"][index % 4], borderColor:["#158965","#4981bd","#af7638","#9562ac"][index % 4],
        backgroundColor:["#158965","#4981bd","#af7638","#9562ac"][index % 4],
        pointRadius:3, showLine:false, spanGaps:false
      };
    });
    const timestamps = instantes.map(Date.parse);
    const eixo = eixoAmostras(timestamps, reportZone);
    const data = { labels:timestamps, datasets:conjuntos.length ? conjuntos : [{ label:rotulos().grafico, data:[] }] };
    const hasChart = typeof Chart === "function";
    if (chartMedicoes) {
      chartMedicoes.data = data;
      if (chartMedicoes.options) {
        chartMedicoes.options.plugins.legend.display = dispositivos.length > 1;
        chartMedicoes.options.scales.x = eixo;
      }
      chartMedicoes.update("none");
    } else if (hasChart) {
      chartMedicoes = new Chart(document.getElementById("geracaoMensalChart"), {
        type:"line", data, options:{ responsive:true, maintainAspectRatio:false, scales:{x:eixo,y:{title:{display:true,text:"W"}}},
          plugins:{legend:{display:dispositivos.length > 1},tooltip:{callbacks:{title:items=>formatoData(items[0].parsed.x) + " "+reportZone}}} }
      });
    }
    textoEm("report-count", String(registros.length));
    textoEm("report-installation", installationName || installationId || serie[0]?.installationId || "—");
    textoEm("report-count-label", rotulos().plural);
    textoEm("report-first", serie.length ? formatoData(serie[0].measuredAt) : "—");
    textoEm("report-last", serie.length ? formatoData(serie[serie.length-1].measuredAt) : "—");
    textoEm("report-zone", reportZone);
    tabelaValores("report-rows", serie.slice().reverse().map(m => [
      formatoData(m.measuredAt), m.deviceId, formatarValor(m.powerW,1), formatarValor(m.voltageV,1),
      formatarValor(m.currentA,2), formatarValor(m.temperatureC,1), ({server:"Servidor",device:"Dispositivo",session:"Sessão simulada"})[m.timeBasis] || m.timeBasis || "—"
    ]));
    document.getElementById("report-csv").disabled = !serie.length;
    document.getElementById("report-pdf").disabled = !serie.length || !window.jspdf?.jsPDF;
    if (!window.jspdf?.jsPDF) document.getElementById("report-pdf").title = "Biblioteca de PDF indisponível";
    plotStatus("ready", !serie.length ? (origemRelatorio === "sessao" ? "Sem medições na sessão." : "Nenhuma medição real no recorte.") : hasChart ? "" : "Gráfico indisponível. Consulte a tabela de medições.");
    if (origemRelatorio === "sessao") {
      textoEm("relatorio-empty", "Sem dispositivo físico na sessão. Ative Simular dia para ver leituras simuladas. Os gráficos e totais permanecem vazios.");
      return;
    }
    if (origemRelatorio === "simulated") {
      textoEm("relatorio-empty", `${registros.length} medições simuladas da sessão exibidas (as 100 mais recentes até o horário escolhido). Horários em ${reportZone}. Leituras calculadas no navegador, sem gravação. Potência instantânea não é energia acumulada.`);
      return;
    }
    textoEm("relatorio-empty", registros.length ? `${registros.length} medições reais de ${dispositivos.length} dispositivo(s) exibidas (limite de 100 registros). Horários em ${reportZone}. Amostras individuais; sem interpolação ou soma entre dispositivos. Potência instantânea não é energia acumulada.`
      : "Nenhuma medição real registrada. Os gráficos e totais permanecem vazios.");
  }

  async function carregarSimulacao() {
    const resultado = await obterSerieSimulada();
    if (!resultado) throw new Error("Simulação indisponível");
    origemRelatorio = "simulated";
    reportZone = resultado.site.timezone;
    usarFuso(reportZone);
    installationId = null;
    installationName = "Simulação temporária · " + rotuloSessao(resultado.site);
    exibirLocalNoMenu(resultado.site.name);
    medicoes = resultado.serie.samples.slice(-100).map((amostra, indice) => ({
      id:"simulada-" + indice, installationId:null, deviceId:NOME_SIMULADOR, source:"simulated", measuredAt:amostra.timestamp,
      receivedAt:null, voltageV:amostra.voltageV, currentA:amostra.currentA, powerW:amostra.powerW, temperatureC:amostra.temperatureC,
      timeBasis:"session", sequence:null,
    }));
    todas = medicoes;
    const opt = criarTexto("", NOME_SIMULADOR, "option");
    opt.value = NOME_SIMULADOR;
    filtro.appendChild(opt);
    filtro.disabled = false;
    textoEm("data-source", "Simulação temporária — somente nesta sessão · leituras simuladas, sem gravação, com exportação por dispositivo.");
    renderGraficos(medicoes);
  }

  // Instalação personalizada sem "Simular dia": nada da instalação oficial é consultado ou exibido.
  function carregarSessao(site) {
    origemRelatorio = "sessao";
    reportZone = site.timezone;
    usarFuso(reportZone);
    installationId = null;
    installationName = rotuloSessao(site);
    exibirLocalNoMenu(site.name);
    medicoes = [];
    todas = medicoes;
    filtro.disabled = true;
    textoEm("data-source", "Instalação personalizada — sessão temporária · sem medições");
    renderGraficos(medicoes);
  }

  async function carregarDados() {
    try {
      if (visitor?.simulation()) return await carregarSimulacao();
      if (visitor?.current()) return carregarSessao(visitor.current());
      const body = await requestJSON("/api/medicoes?source=real&limit=100");
      if (!Array.isArray(body.data)) throw new Error("Resposta inválida");
      medicoes = body.data.filter(m => m.source === "real" && (!body.installationId || m.installationId === body.installationId)
        && valorNumerico(m.powerW) && typeof m.measuredAt === "string" && !Number.isNaN(Date.parse(m.measuredAt)));
      exibirLocalNoMenu(body.installationName);
      installationName = body.installationName || null;
      reportZone=body.timezone || reportZone;
      usarFuso(reportZone);
      todas = medicoes;
      installationId = body.installationId;
      const ids = [...new Set(todas.map(m => m.deviceId))];
      ids.forEach(id => { const opt = criarTexto("",id,"option"); opt.value = id; filtro.appendChild(opt); });
      filtro.disabled = !ids.length;
      renderGraficos(medicoes);
    } catch(e) {
      erroMedicoes = true;
      plotStatus("error","Consulta indisponível");
      tabelaValores("report-rows",[]);
      textoEm("report-count","—");
      textoEm("relatorio-empty", "Não foi possível carregar as medições. Recarregue a página para tentar novamente.");
    }
  }

  function podeExportar() {
    if (erroMedicoes) { alert("Não foi possível consultar as medições. Recarregue antes de exportar."); return false; }
    if (medicoes === null) { alert("Aguarde o carregamento das medições."); return false; }
    if (!medicoes.length) { alert(origemRelatorio === "simulated" ? "Nenhuma medição simulada disponível para exportar."
      : origemRelatorio === "sessao" ? "Sem medições na sessão. Ative Simular dia para exportar leituras simuladas." : "Nenhuma medição real disponível para exportar."); return false; }
    return true;
  }

  window.exportarCSV = function() {
    if (!podeExportar()) return;
    const blob = new Blob(["\uFEFF" + criarCSVMedicoes(medicoes)], { type:"text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url; link.download = rotulos().arquivo + ".csv"; link.click();
    URL.revokeObjectURL(url);
  };

  window.exportarPDF = function() {
    if (!podeExportar()) return;
    if (!window.jspdf?.jsPDF) { alert("Não foi possível carregar a exportação PDF."); return; }
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF();
    const serie = [...medicoes].sort((a,b) => Date.parse(a.measuredAt) - Date.parse(b.measuredAt));
    doc.setFillColor(0,168,102); doc.rect(0,0,210,34,"F");
    doc.setFontSize(20); doc.setTextColor(255,255,255); doc.text("EcoFlow Manager",15,16);
    doc.setFontSize(10); doc.text(origemRelatorio === "simulated" ? "Relatorio de medicoes simuladas da sessao — ate 100 registros, sem gravacao" : "Relatorio de medicoes reais — ate 100 registros",15,26);
    doc.setTextColor(40,40,40); doc.setFontSize(10);
    let y = 44;
    [
      "Origem: " + origemRelatorio + ". Registros nesta exportacao: " + serie.length,
      "Gerado em: " + new Date().toISOString(),
      "Inicio: " + serie[0].measuredAt,
      "Fim: " + serie[serie.length - 1].measuredAt,
      "Potencia instantanea em W. O arquivo contem amostras individuais.",
      "As estimativas da calculadora de ROI nao fazem parte das medicoes exportadas."
    ].forEach(linha => { doc.text(linha,15,y); y += 7; });
    serie.forEach(medicao => {
      if (y > 250) { doc.addPage(); y = 20; }
      doc.setFontSize(9);
      doc.text(medicao.measuredAt + " | " + formatarValor(medicao.powerW, 1) + " W",15,y);
      doc.setFontSize(7);
      doc.text("Dispositivo: " + String(medicao.deviceId || "—"),15,y + 5);
      doc.text("Instalacao: " + String(medicao.installationId || installationName || "—"),15,y + 10);
      doc.text("V: " + formatarValor(medicao.voltageV,1) + " | A: " + formatarValor(medicao.currentA,2) + " | Temp.: " + formatarValor(medicao.temperatureC,1),15,y + 15);
      doc.text("Base temporal: " + String(medicao.timeBasis || "nao informada") + " | Recebido: " + String(medicao.receivedAt || "—"),15,y + 20);
      y += 28;
    });
    doc.save(rotulos().arquivo + ".pdf");
  };

  carregarDados();
}

function renderEnergia(d) {
  // Na simulação, a série cobre somente hoje: economia e CO₂ usam a energia simulada do dia.
  const simulada = Boolean(d.temporary && d.origem === "simulated");
  // Somente em Economia (Geração não tem #impact-title): a simulação mede o dia, não o mês.
  const titulo = document.getElementById("impact-title");
  if (titulo) titulo.textContent = simulada ? "Economia hoje (simulada)" : "Impacto no mês";
  const base = simulada ? d.energia_hoje : d.energia_mes;
  animarNumero(document.getElementById("m-gen"), d.energia_hoje, 2);
  animarNumero(document.getElementById("m-mes"), d.energia_mes, 2);
  const economia = valorNumerico(base) && valorNumerico(d.custo_kwh) ? base * d.custo_kwh : null;
  animarNumero(document.getElementById("m-eco"), economia, 2);
  animarNumero(document.getElementById("m-co2"), valorNumerico(base) ? base * 0.475 : null, 1);
  if (simulada) {
    const cobertura = formatarValor(d.cobertura_segundos.dia / 3600, 2) + " h";
    textoEm("d-gen", "Simulada até " + d.simulacao.hora + " · cobertura: " + cobertura);
    textoEm("d-mes", "A simulação cobre somente hoje");
    textoEm("energy-source", "Simulação temporária — somente nesta sessão · " + rotuloSessao(d.site) + " · Origem: Simulada · " +
      visitor.scenarios[d.simulacao.cenario] + " · " + d.simulacao.hora + " · energia de hoje × tarifa da sessão, sem gravação.");
    return;
  }
  if (d.sessao) {
    textoEm("d-gen", "Sem medições na sessão");
    textoEm("d-mes", "Sem medições na sessão");
    textoEm("energy-source", rotuloSessao(d.site) + " · Sem dispositivo físico · ative Simular dia para ver uma demonstração.");
    return;
  }
  textoEm("d-mes", valorNumerico(d.cobertura_segundos?.mes) ? "Cobertura: " + formatarValor(d.cobertura_segundos.mes / 3600, 2) + " h" : "Sem intervalos medidos");
  textoEm("d-gen", valorNumerico(d.energia_hoje) ? "Cobertura: " + formatarValor((d.cobertura_segundos?.dia || 0)/3600,2)+" h" : "Energia ainda não consolidada");
  // Com uma sessão personalizada, a origem "Medições reais" continua sendo a da instalação oficial.
  textoEm("energy-source", (visitor?.current() ? "Instalação oficial · " + (d.instalacao_nome || "") + " · " : "") +
    "Origem: " + nomeOrigem(d.origem) + " · valores acumulados nos intervalos com cobertura.");
}

function atualizarGeracao(d) {
  snapshotDashboard = d;
  renderEnergia(d);
  buildChart(periodoGrafico);
}

function initEnergia(comHistorico) {
  const filtro = document.getElementById("generation-source");
  let revisao = 0;
  async function atualizar() {
    const versao = ++revisao;
    const origem = comHistorico ? filtro.value : "real";
    // "Modo ativo" (Geração) e Economia seguem a sessão do visitante; a escolha explícita
    // de "Medições reais" continua mostrando a instalação oficial.
    const sessao = visitor?.current(), ativa = visitor?.simulation();
    if ((!comHistorico || !origem) && (sessao || ativa)) {
      try {
        const resultado = ativa ? await obterSerieSimulada() : null;
        if (versao !== revisao) return;
        const d = resultado ? snapshotSimulado(resultado) : sessao ? snapshotSessao(sessao) : null;
        if (!d) throw new Error("Simulação indisponível");
        usarFuso(d.timezone);
        exibirLocalNoMenu(d.instalacao_nome);
        if (comHistorico) atualizarGeracao(d);
        else renderEnergia(d);
      } catch {
        if (versao !== revisao) return;
        textoEm("energy-source", "Simulação indisponível. Tentando novamente.");
      }
      return;
    }
    try {
      const d = await requestJSON("/api/dados" + (origem ? "?source=" + origem : ""));
      if (versao !== revisao) return;
      usarFuso(d.timezone);
      exibirLocalNoMenu(d.instalacao_nome);
      if (comHistorico) atualizarGeracao(d);
      else renderEnergia(d);
    } catch {
      if (versao !== revisao) return;
      textoEm("energy-source", "Consulta indisponível. Tentando novamente.");
      if (comHistorico && !snapshotDashboard) textoEm("gen-empty", "Histórico indisponível.");
    }
  }
  if (comHistorico) filtro.onchange = () => {
    snapshotDashboard = null;
    consultaHistorico = null;
    renderEnergia({});
    textoEm("energy-source","Consultando a origem selecionada…");
    buildChart(periodoGrafico);
    atualizar();
  };
  atualizar();
  setInterval(() => { if (!document.hidden) atualizar(); },10000);
}

// Campos decimais da projeção (type="text"): exibem pt-BR, sem separador de milhar e com poucas casas.
function campoDecimal(valor, casas) {
  return valorNumerico(valor) ? valor.toLocaleString("pt-BR", { useGrouping:false, minimumFractionDigits:0, maximumFractionDigits:casas }) : "";
}
function lerDecimal(texto) {
  const bruto = String(texto ?? "").replace(/\s/g, "");
  if (!bruto) return NaN;
  const normal = bruto.includes(",") ? bruto.replace(/\./g, "").replace(",", ".")
    : /^\d{1,3}(\.\d{3})+$/.test(bruto) ? bruto.replace(/\./g, "") : bruto;
  return /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(normal) ? Number(normal) : NaN;
}

function initEconomia() {
  document.getElementById("report-roi-form").addEventListener("submit", ev => {
    ev.preventDefault();
    window.calcularROI();
  });
  let roiChart;
  const idsTotais = ["r-kwh-total", "r-eco-total", "r-co2", "r-meses", "env-arvores", "env-km", "env-casas"];
  idsTotais.forEach(id => textoEm(id, "—"));
  window.calcularROI = function() {
    const investimento = lerDecimal(document.getElementById("inp-investimento").value);
    const tarifa = lerDecimal(document.getElementById("inp-tarifa").value);
    const entradaGeracao = document.getElementById("inp-geracao").value;
    const geracao = lerDecimal(entradaGeracao);
    const resultado = document.getElementById("roi-resultado");
    resultado.replaceChildren();
    if (![investimento, tarifa, geracao].every(valorNumerico) || investimento <= 0 || tarifa <= 0 || geracao <= 0) {
      const zero = entradaGeracao.trim() !== "" && geracao === 0 && investimento > 0 && tarifa > 0;
      resultado.appendChild(criarTexto("metric-delta", zero
        ? "Economia estimada de R$ 0,00. Sem payback neste cenário. O retorno exige tarifa e geração maiores que zero."
        : "Informe investimento, tarifa e geração estimada maiores que zero."));
      const note = document.getElementById("report-roi-note");
      note.hidden = false;
      note.textContent = zero ? "Sem retorno financeiro com geração zero." : "Aguardando premissas válidas.";
      if (roiChart) { roiChart.destroy(); roiChart = null; }
      return;
    }
    const economiaMensal = geracao * tarifa;
    const economiaAnual = economiaMensal * 12;
    const payback = investimento / economiaMensal;
    [["Economia estimada/mês", "R$ " + formatarValor(economiaMensal, 2)],
      ["Economia estimada/ano", "R$ " + formatarValor(economiaAnual, 2)],
      ["Payback simples estimado", formatarValor(payback, 1) + " meses"],
      ["Recuperação estimada em 3 anos", formatarValor(Math.min(100, economiaAnual * 3 / investimento * 100)) + "%"]
    ].forEach(([label, valor]) => {
      const item = criarTexto("roi-item", "");
      item.append(criarTexto("roi-label", label), criarTexto("roi-value", valor));
      resultado.appendChild(item);
    });
    const nota = document.getElementById("report-roi-note");
    nota.hidden = typeof Chart === "function";
    nota.textContent = "Gráfico indisponível. Consulte os resultados abaixo.";
    if (typeof Chart !== "function") return;
    const anos = Array.from({ length:16 }, (_,i) => i);
    const investido = anos.map(() => investimento), economizado = anos.map(ano => ano * economiaAnual);
    if (roiChart) {
      // Recalcular atualiza os valores sem recriar o gráfico, para não reiniciar a animação de entrada.
      roiChart.data.datasets[0].data = investido;
      roiChart.data.datasets[1].data = economizado;
      roiChart.update("none");
      return;
    }
    roiChart = new Chart(document.getElementById("roiChart"), {
      type:"line", data:{ labels:anos.map(ano => "Ano " + ano), datasets:[
        { label:"Investimento informado (R$)", data:investido, borderColor:"#FF5757", borderDash:[5,4], pointRadius:0 },
        { label:"Economia projetada (R$)", data:economizado, borderColor:"#00D084", backgroundColor:"rgba(0,208,132,0.08)", fill:true, pointRadius:2 }
      ] }, options:{ responsive:true, maintainAspectRatio:false, plugins:{legend:{labels:{color:"#7A8FA0",font:{size:10}}}} }
    });
  };

  window.calcularROI();
  const roiForm = document.getElementById("report-roi-form");
  const temporary = visitor?.current();
  if (temporary) {
    document.getElementById("inp-investimento").value = campoDecimal(temporary.investment, 2);
    document.getElementById("inp-tarifa").value = campoDecimal(temporary.tariffPerKwh, 4);
    textoEm("roi-base", "Consultando a projeção da instalação personalizada.");
  }
  let editouPremissas = false, ultimaProjecao;
  roiForm.addEventListener("input", () => {
    editouPremissas = true;
    textoEm("roi-base", "Premissas editadas manualmente.");
  });
  function atualizarPremissas() {
    if (editouPremissas || !window.EcoFlowSolar) return;
    window.EcoFlowSolar.load().then(data => {
    if (editouPremissas || data === ultimaProjecao) return;
    ultimaProjecao = data;
    const generation = Object.hasOwn(data, "monthlyProjectionKWh") ? data.monthlyProjectionKWh : data.monthlyKWh;
    for (const [id, value, casas] of [["inp-investimento", data.investment, 2], ["inp-tarifa", data.tariffPerKwh, 4], ["inp-geracao", generation, 1]]) {
      document.getElementById(id).value = campoDecimal(value, casas);
    }
    const reason = temporary && data.stale ? window.EcoFlowSolar.scheduleText(data.meteorologia, data.timezone, undefined, true).join(" · ") : "";
    textoEm("roi-base", temporary ? valorNumerico(generation)
      ? "Projeção de 30 dias pela média dos sete dias previstos para a instalação personalizada. A sessão não possui histórico próprio."
      : ["Informe a geração mensal estimada. A sessão precisa de uma previsão atualizada com sete dias completos.", reason].filter(Boolean).join(" ")
      : valorNumerico(generation) ? "Projeção com a configuração atual e a irradiância de " + data.previousMonth + ". O histórico original foi preservado."
        : "Informe a geração mensal. A irradiância do mês anterior não tem cobertura compatível com a configuração atual.");
    window.calcularROI();
    }).catch(() => {
      if (temporary && !editouPremissas) textoEm("roi-base", "Projeção meteorológica indisponível. Informe a geração mensal estimada para calcular o retorno.");
    });
  }
  atualizarPremissas();
  if (temporary) window.addEventListener("ecoflow-visit-aged", atualizarPremissas);
  setInterval(() => { if (!temporary && !document.hidden) atualizarPremissas(); }, 60000);
}

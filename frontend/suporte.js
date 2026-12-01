// ═══════════════════════════════════════════════════════
// EcoFlow Manager — Chatbot de Suporte
// ═══════════════════════════════════════════════════════

const WHATSAPP_NUMERO = "5521990080718"; // 

// ── Fluxo do chatbot ──────────────────────────────────
const fluxo = {
  inicio: {
    msg: "Olá! 👋 Sou a **Eva**, assistente virtual da **EcoTech Solutions**. Como posso te ajudar hoje?",
    opcoes: [
      { texto: "☀️ Problema com painel solar",     proximo: "painel" },
      { texto: "📊 Dúvida sobre geração de energia", proximo: "geracao" },
      { texto: "💰 Informações comerciais",          proximo: "comercial" },
      { texto: "🔧 Suporte técnico geral",           proximo: "tecnico" },
    ]
  },

  painel: {
    msg: "Entendido! Qual é o problema com o painel?",
    opcoes: [
      { texto: "⚡ Painel com eficiência baixa",    proximo: "painel_eficiencia" },
      { texto: "❌ Painel não está gerando energia", proximo: "painel_sem_geracao" },
      { texto: "🌡️ Temperatura muito alta",         proximo: "painel_temp" },
      { texto: "🔌 Problema de conexão elétrica",   proximo: "painel_conexao" },
    ]
  },

  painel_eficiencia: {
    msg: "Eficiência baixa pode ter várias causas. Há quanto tempo você percebeu isso?",
    opcoes: [
      { texto: "Hoje",           proximo: "fim", resumo: "Painel com baixa eficiência — ocorreu hoje" },
      { texto: "Essa semana",    proximo: "fim", resumo: "Painel com baixa eficiência — ocorreu essa semana" },
      { texto: "Faz mais tempo", proximo: "fim", resumo: "Painel com baixa eficiência — problema recorrente" },
    ]
  },

  painel_sem_geracao: {
    msg: "Painel sem geração é urgente! Você verificou se há sujeira ou sombreamento no painel?",
    opcoes: [
      { texto: "Sim, está limpo",      proximo: "fim", resumo: "Painel sem geração — sem sujeira aparente, requer inspeção técnica" },
      { texto: "Não verifiquei ainda", proximo: "fim", resumo: "Painel sem geração — limpeza não verificada" },
    ]
  },

  painel_temp: {
    msg: "Temperatura alta reduz a eficiência. O painel está exposto ao sol direto sem ventilação?",
    opcoes: [
      { texto: "Sim",        proximo: "fim", resumo: "Painel com temperatura elevada — possível problema de ventilação" },
      { texto: "Não tenho certeza", proximo: "fim", resumo: "Painel com temperatura elevada — requer inspeção" },
    ]
  },

  painel_conexao: {
    msg: "Problema elétrico requer atenção! Há alguma mensagem de erro no sistema?",
    opcoes: [
      { texto: "Sim, aparece erro",   proximo: "fim", resumo: "Problema de conexão elétrica — com mensagem de erro no sistema" },
      { texto: "Não, mas não gera",   proximo: "fim", resumo: "Problema de conexão elétrica — sem geração e sem erro aparente" },
    ]
  },

  geracao: {
    msg: "Qual é sua dúvida sobre geração de energia?",
    opcoes: [
      { texto: "📉 Geração abaixo do esperado",    proximo: "geracao_baixa" },
      { texto: "📈 Como aumentar a geração",        proximo: "fim", resumo: "Dúvida sobre como otimizar a geração de energia" },
      { texto: "🌤️ Impacto do clima na geração",   proximo: "fim", resumo: "Dúvida sobre impacto do clima na geração" },
      { texto: "💡 Entender o relatório mensal",    proximo: "fim", resumo: "Dúvida sobre interpretação do relatório mensal" },
    ]
  },

  geracao_baixa: {
    msg: "Geração baixa comparada a qual referência?",
    opcoes: [
      { texto: "Mês anterior",        proximo: "fim", resumo: "Geração abaixo do esperado comparada ao mês anterior" },
      { texto: "Meta do sistema",     proximo: "fim", resumo: "Geração não está atingindo a meta configurada" },
      { texto: "Dias ensolarados",    proximo: "fim", resumo: "Geração baixa mesmo em dias de sol" },
    ]
  },

  comercial: {
    msg: "Ótimo! O que você gostaria de saber?",
    opcoes: [
      { texto: "💰 Custo de instalação",          proximo: "fim", resumo: "Interesse em informações de custo de instalação" },
      { texto: "📋 Planos e serviços",             proximo: "fim", resumo: "Interesse nos planos e serviços da EcoTech" },
      { texto: "🏠 Instalação na minha residência", proximo: "fim", resumo: "Interesse em instalação residencial" },
      { texto: "🏢 Instalação empresarial",         proximo: "fim", resumo: "Interesse em instalação para empresa" },
    ]
  },

  tecnico: {
    msg: "Suporte técnico! Qual área está com problema?",
    opcoes: [
      { texto: "💻 Problema no dashboard",         proximo: "fim", resumo: "Problema técnico no dashboard EcoFlow Manager" },
      { texto: "📡 ESP32 / hardware não conecta",  proximo: "fim", resumo: "Problema de conexão com hardware ESP32" },
      { texto: "🌐 Sistema offline / sem dados",   proximo: "fim", resumo: "Sistema não exibe dados — possível problema de conexão" },
      { texto: "🔄 Outro problema técnico",        proximo: "fim", resumo: "Outro problema técnico — necessita diagnóstico" },
    ]
  },

  fim: {
    msg: null, // gerado dinamicamente
    opcoes: []
  }
};

// O histórico permanece no diálogo enquanto a pessoa navega pelas opções.
function initChatbot() {
  if (document.getElementById("chat-widget")) return;
  const icon = '<svg class="icon" aria-hidden="true"><use href="icons.svg#eva"/></svg>';
  document.body.insertAdjacentHTML("beforeend",
    '<button type="button" id="chat-btn" class="eva-launch" aria-haspopup="dialog" aria-controls="chat-widget" aria-label="Falar com Eva">' + icon + '<span>Eva</span></button>' +
    '<dialog id="chat-widget" class="eva-dialog" aria-labelledby="eva-name"><header class="eva-head">' +
    '<span class="eva-avatar">' + icon + '</span><div><h2 id="eva-name">Eva</h2><p>Triagem de suporte · EcoTech</p></div>' +
    '<button type="button" class="ef-iconbtn" id="eva-close" aria-label="Fechar conversa"><svg class="icon" aria-hidden="true"><use href="icons.svg#close"/></svg></button></header>' +
    '<div class="eva-messages" id="chat-msgs" role="log" aria-label="Conversa com Eva" aria-live="polite"></div>' +
    '<footer class="eva-footer"><button type="button" id="eva-reset">Recomeçar conversa</button></footer></dialog>');
  const dialog = document.getElementById("chat-widget");
  const messages = document.getElementById("chat-msgs");
  const reset = document.getElementById("eva-reset");
  const launch = document.getElementById("chat-btn");
  const tools = document.querySelector(".ef-tools");
  if (tools) tools.insertBefore(launch, tools.lastElementChild);
  let trigger = launch;
  function message(texto, tipo) {
    const bubble = document.createElement("p");
    bubble.className = "eva-bubble " + tipo;
    texto.split(/(\*\*[^*]+\*\*)/g).forEach(parte => {
      if (parte.startsWith("**") && parte.endsWith("**")) {
        const strong = document.createElement("strong");
        strong.textContent = parte.slice(2,-2);
        bubble.appendChild(strong);
      } else bubble.append(document.createTextNode(parte));
    });
    messages.appendChild(bubble);
  }
  function step(id, resumo) {
    const options = document.createElement("div");
    options.className = "eva-options";
    if (id === "fim") {
      message("Resumo para o atendimento\n" + resumo, "eva-bot");
      message("Destino: equipe EcoTech Solutions no WhatsApp (+" + WHATSAPP_NUMERO + "). Revise o resumo antes de continuar.", "eva-bot");
      const link = document.createElement("a");
      link.href = "https://wa.me/" + WHATSAPP_NUMERO + "?text=" + encodeURIComponent("Olá EcoTech Solutions! Preciso de suporte pelo EcoFlow Manager.\n\nProblema: " + resumo);
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "Continuar no WhatsApp ↗";
      options.appendChild(link);
    } else {
      const node = fluxo[id];
      message(node.msg, "eva-bot");
      node.opcoes.forEach(opcao => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = opcao.texto;
        btn.onclick = () => {
          options.remove();
          message(opcao.texto,"eva-user");
          step(opcao.proximo, opcao.resumo);
          messages.lastElementChild.firstElementChild?.focus({preventScroll:true});
        };
        options.appendChild(btn);
      });
    }
    messages.appendChild(options);
    messages.scrollTop = messages.scrollHeight;
  }
  window.abrirEva = function(origem) {
    if (dialog.open) return;
    trigger = origem || launch;
    dialog.showModal();
    if (!messages.children.length) step("inicio");
    document.getElementById("eva-close").focus();
  };
  launch.onclick = () => window.abrirEva(launch);
  document.getElementById("eva-close").onclick = () => dialog.close();
  dialog.addEventListener("close", () => trigger.focus());
  reset.onclick = () => {
    if (!window.confirm("Recomeçar a conversa com Eva e limpar este histórico?")) return;
    messages.replaceChildren();
    step("inicio");
    messages.lastElementChild.firstElementChild?.focus();
  };
}
document.addEventListener("DOMContentLoaded", initChatbot);

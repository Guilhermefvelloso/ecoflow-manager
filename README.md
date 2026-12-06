# 🌞 EcoFlow Manager

Plataforma inteligente de monitoramento de energia solar desenvolvida pela **EcoTech Solutions** como projeto de extensão universitária — Práticas Extensionistas V.

**EcoFlow Manager 4.0 — etapa 4:** servidor integrado à arquitetura modular e à persistência PostgreSQL, preservando HTML/CSS/JavaScript, Express, Socket.IO, ESP32 e as proteções da etapa 1. A execução normal exige banco configurado e migrations aplicadas; dados reais, simulados e estimados permanecem separados.

---

## 👥 Equipe

A equipe EcoTech Solutions desenvolveu o projeto para a disciplina Práticas Extensionistas V.

---

## 📋 Sobre o projeto

O EcoFlow Manager é uma plataforma web completa para monitoramento em tempo real de sistemas fotovoltaicos. O sistema integra coleta de dados por hardware (ESP32), processamento no backend e visualização no dashboard web, permitindo acompanhar a geração de energia, eficiência dos painéis, clima e retorno do investimento de qualquer lugar pelo navegador.

---

## 🗂️ Estrutura do projeto

```
ecoflow-manager/
├── backend/
│   ├── server.js          ← Servidor Node.js (API REST + WebSocket)
│   ├── src/               ← Configuração, rotas, serviços, validação e repositórios
│   ├── migrations/        ← Schema PostgreSQL versionado
│   ├── scripts/           ← Comandos separados para migrations locais e do Neon
│   ├── config.js          ← Compatibilidade com configuração modular
│   ├── security.js        ← Autenticação e validação de entrada
│   ├── weather.js         ← Consultas meteorológicas sem estado compartilhado
│   ├── .env.example       ← Exemplo sem credenciais
│   ├── test/              ← Testes automatizados com node:test
│   ├── package.json
│   └── package-lock.json
├── firmware/
│   ├── ecoflow_esp32.ino  ← Código do microcontrolador ESP32
│   └── config.example.h  ← Modelo da configuração local do dispositivo
├── frontend/
│   ├── index.html         ← Dashboard principal
│   ├── previsao.html      ← Clima e previsão 7 dias
│   ├── geracao.html       ← Energia e histórico de potência
│   ├── economia.html      ← Indicadores financeiros e ROI
│   ├── relatorios.html    ← Histórico, filtros e exportações
│   ├── configuracoes.html ← Preferências da interface
│   ├── paineis.html       ← Gestão dos painéis solares
│   ├── app.js             ← JavaScript unificado (todas as páginas)
│   ├── suporte.js         ← Chatbot de suporte ao cliente
│   └── style.css          ← Estilos globais + chatbot
└── README.md
```

---

## 🖥️ Telas do sistema

### 📊 Dashboard principal (`index.html`)
- Medições em tempo real: potência, tensão, corrente e temperatura, com origem e horário
- Potencial solar do dia, curva horária e previsão dos próximos sete dias
- Gauge de eficiência do sistema com tensão e corrente
- Comparativo entre previsão diária e energia medida, com indicação de cobertura
- Alertas automáticos gerados pelo sistema
- Menu lateral com acesso direto às sete telas
- Modo simulação de cenários (☁️ nublado, ☀️ céu limpo, ⚠️ falha no painel)
- Ausência de medição representada por “—”; zero medido é preservado

### 🌤️ Clima e Previsão (`previsao.html`)
- Clima atual em tempo real via API Open-Meteo (gratuita, sem key)
- Busca de qualquer cidade com autocomplete de sugestões
- Previsão dos próximos 7 dias com estimativa de geração
- Gráfico de impacto da nebulosidade na geração
- Estimativa de geração por hora do dia
- Área de mapa de calor preservada, sem histórico fictício; agregação energética ainda pendente

### Geração (`geracao.html`)
- Energia do dia e do mês, com cobertura das leituras
- Histórico de potência por origem e período, tabela de amostras e perfil horário previsto

### 📈 Relatórios (`relatorios.html`)
- Consulta das últimas 100 medições reais, identificadas por instalação, dispositivo e horário
- Gráfico de potência por dispositivo, sem somar medidores de topologia desconhecida
- Exportações CSV e PDF de medições e de previsões com origem identificada

### Economia (`economia.html`)
- Indicadores mensais calculados com a energia medida e a tarifa da instalação
- Calculadora de ROI interativa (investimento, tarifa, geração)
- Projeção de retorno em até 15 anos
- Projeções da calculadora identificadas como estimativas baseadas nas premissas informadas
- Impacto ambiental realizado permanece indisponível sem energia consolidada

### Configurações (`configuracoes.html`)
- Tema, apresentação do menu lateral e som de alertas, persistidos no navegador

### ☀️ Gestão dos Painéis (`paineis.html`)
- Painéis cadastrados com potência e estado conforme medições individuais disponíveis
- Gráficos existentes preservados, sem preencher ausência com valores aleatórios
- Histórico recente de alertas persistidos e separados por origem
- Registro de manutenções no PostgreSQL, autenticado por chave administrativa
- Rascunhos antigos do localStorage preservados para revisão e envio explícito

### 💬 Chatbot de Suporte
- Acesso pela barra superior das sete telas de gestão
- Atendente virtual "Eva" com fluxo de triagem automático
- Categorias: problema com painel, dúvida sobre geração, informações comerciais, suporte técnico
- Ao final redireciona para o WhatsApp com mensagem pré-formatada

---

## ⚙️ Tecnologias utilizadas

| Camada | Tecnologia |
|--------|-----------|
| Frontend | HTML5, CSS3, JavaScript puro |
| Gráficos | Chart.js 4.4 |
| Comunicação | Socket.io (WebSocket tempo real) |
| Backend | Node.js, Express, Socket.io |
| Persistência | PostgreSQL 17, pg, migrations SQL e Docker Compose |
| Clima | API Open-Meteo (gratuita, sem cadastro) |
| Hardware | ESP32 + sensor ACS712 + divisor de tensão |
| PDF | jsPDF |
| Deploy frontend | Vercel |
| Deploy backend | Render |

---

## ▶️ Como rodar localmente

### Pré-requisitos
- [Node.js](https://nodejs.org) instalado (v22 ou superior; utiliza carregamento nativo de `.env` e `node:test`)
- Extensão **Live Server** no VSCode
- PostgreSQL local com migrations aplicadas; Docker Compose é a opção documentada

Siga [Desenvolvimento local](docs/local-development.md) para preparar o banco, configurar a conexão e executar migrations antes de iniciar a API. Não sobrescreva arquivos `.env` existentes.

### 1. Backend
```powershell
cd backend
npm ci
if (!(Test-Path .env)) { Copy-Item .env.example .env }
```

Preencha `backend/.env` antes de iniciar. Gere duas chaves independentes, executando o comando abaixo duas vezes, e copie cada resultado para a variável correspondente. Não compartilhe nem versione os valores gerados.

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

| Variável | Configuração |
|----------|--------------|
| `DEVICE_API_KEY` | Chave exclusiva para receber telemetria do ESP32. |
| `ADMIN_API_KEY` | Chave administrativa para registrar, editar e excluir manutenções. |
| `SIMULATION_PASSWORD` | Frase exclusiva para iniciar, alterar e encerrar simulações. Use de 12 a 128 caracteres ASCII imprimíveis, com espaços apenas entre palavras. |
| `DATABASE_URL` | Conexão PostgreSQL obrigatória na execução normal. |
| `DEFAULT_SOURCE` | `real` por padrão; `simulated` habilita demonstração explícita. |
| `PORT` | Porta HTTP local; padrão `3001`. |
| `ALLOWED_ORIGINS` | Origens exatas do frontend, separadas por vírgula, sem barra final. O exemplo permite `http://localhost:5500` e `http://127.0.0.1:5500`. |

As chaves devem ser diferentes e ter 32–256 caracteres entre letras, números, `_` e `-`. O servidor recusa iniciar se a configuração for inválida. Variáveis já presentes no processo têm precedência sobre `backend/.env`; o arquivo é localizado independentemente do diretório de execução. O `.env.example` tem chaves vazias propositalmente.

```powershell
npm start
```

O terminal vai mostrar:
```
EcoFlow Manager 4.0 em escuta na porta 3001
```

### 2. Frontend
- Clique com botão direito no `frontend/index.html`
- Selecione **"Open with Live Server"**
- O dashboard abre automaticamente em `http://127.0.0.1:5500`

Em loopback, o frontend usa o backend local na porta 3001. Para outra porta ou host de desenvolvimento, defina `window.ECOFLOW_BACKEND` antes de carregar `api-client.js`. Na Vercel, o build recebe a origem HTTPS pública em `ECOFLOW_BACKEND_URL`. HTTP e Socket.IO usam esse mesmo endereço. Sirva o frontend por HTTP local ou HTTPS.

O botão de simulação pede a senha da simulação em um campo mascarado. O navegador envia o valor digitado em `X-Simulation-Password` e limpa o campo ao fechar o diálogo. A senha configurada fica no backend. A quinta tentativa incorreta em cinco minutos bloqueia as três rotas de simulação por cinco minutos no processo e retorna `429` com `Retry-After`. Os cadastros de manutenção continuam usando a chave administrativa.

> O backend inicia somente após confirmar o bootstrap no PostgreSQL. Sem hardware, o modo real permanece sem medições; simulação exige seleção explícita. Falha do banco nunca ativa armazenamento em memória.

---

## 🔌 Firmware ESP32

### Materiais necessários
| Componente | Quantidade |
|-----------|-----------|
| ESP32 (qualquer modelo com WiFi) | 1 |
| Sensor de corrente ACS712 (5A, 20A ou 30A) | 1 |
| Resistores para divisor de tensão (R1=47kΩ, R2=3.3kΩ) | 1 par |
| Sensor NTC 10kΩ (temperatura válida exigida pelo contrato atual) | 1 |

### Conexões
| Componente | Pino ESP32 |
|-----------|-----------|
| ACS712 (saída analógica) | GPIO 34 |
| Divisor de tensão | GPIO 35 |
| NTC temperatura | GPIO 32 |

### Configuração
Na raiz do projeto, crie sua configuração local a partir do exemplo:

```powershell
Copy-Item firmware/config.example.h firmware/config.h
```

Edite apenas `firmware/config.h`, ignorado pelo Git: preencha `WIFI_SSID`, `WIFI_PASSWORD`, `BACKEND_URL` e `DEVICE_API_KEY` (o mesmo valor configurado no backend). O firmware não lê `.env`: essas definições são incorporadas na compilação e devem permanecer na cópia local. Nunca use a chave administrativa no dispositivo.

Para HTTPS, preencha `API_ROOT_CA` com o certificado PEM da autoridade raiz do servidor. O firmware verifica o certificado e aguarda sincronização NTP do relógio; não usa `setInsecure`. Para ensaio em rede local, pode-se configurar a URL HTTP do computador e habilitar explicitamente `ALLOW_INSECURE_HTTP`; HTTP transporta a chave sem criptografia e deve ficar restrito a esse ensaio. O padrão é HTTPS com HTTP desabilitado.

O ESP32 envia `x-api-key` junto aos quatro números do contrato. Leituras inválidas, NTC aberto/em curto ou temperatura fora da faixa impedem o envio da amostra completa. O monitor serial informa `401` quando a chave não coincide, sem imprimir credenciais. A compilação e a validação física do hardware devem ser feitas com o core ESP32 e ArduinoJson 6.x.

> Para descobrir seu IP: Windows → `ipconfig` | Linux/Mac → `ifconfig`

### Instalar suporte ESP32 no Arduino IDE
1. File → Preferences → Additional Boards Manager URLs:
```
https://raw.githubusercontent.com/espressif/arduino-esp32/gh-pages/package_esp32_index.json
```
2. Tools → Board → Boards Manager → busca "esp32" → Install
3. Instala a biblioteca **ArduinoJson** pelo Library Manager
4. Seleciona: Tools → Board → **ESP32 Dev Module**
5. Clica em **Upload**

---

## ☁️ Deploy em produção

A branch `melhorias-v4` contém configuração para frontend estático na Vercel, API no Render (Virgínia) e PostgreSQL 17 no Neon (AWS us-east-1). O guia cobre a ordem de publicação, as duas conexões, a migration manual, as variáveis e os limites dos planos gratuitos. [Publicação e operação](docs/production.md)

Gere chaves novas para a publicação e para o firmware. Considere exposta a credencial antiga do histórico Git.

---

## 🧪 Modo de simulação

O dashboard possui um botão 🧪 que permite simular cenários sem hardware:

| Cenário | Efeito |
|---------|--------|
| ☁️ Dia nublado | Reduz geração para 25% |
| ☀️ Céu limpo | Geração em 100% |
| ⚠️ Falha no painel | Reduz a potência do cenário agregado para 10%, sem inventar sensor individual P3 |
| Encerrar simulação | Interrompe as amostras simuladas e volta ao monitoramento real |

---

## 📡 Rotas da API

| Método | Rota | Descrição |
|--------|------|-----------|
| GET | `/api/health` | Confirma inicialização e acesso atual ao banco |
| GET | `/healthz` | Sonda do Render após bootstrap, sem consulta periódica ao PostgreSQL |
| GET | `/api/instalacoes` | Lista somente a instalação configurada |
| GET | `/api/dispositivos` | Lista dispositivos cadastrados, sem hashes ou chaves |
| GET | `/api/medicoes` | Histórico paginado por origem, dispositivo e intervalo |
| GET | `/api/manutencoes` | Lista manutenções persistidas |
| POST | `/api/manutencoes` | Registra manutenção; exige `X-Admin-Key` |
| GET | `/api/dados` | Snapshot com origem, identidade, timestamps e ausência explícita |
| POST | `/api/dados` | Recebe dados do ESP32; exige `x-api-key` e JSON validado |
| GET | `/api/clima` | Retorna clima atual |
| GET | `/api/previsao` | Previsão meteorológica de sete dias com geração estimada quando disponível |
| GET | `/api/estimativas` | Irradiância, potência média, energia, projeções e premissas da instalação |
| PUT / DELETE | `/api/manutencoes/:id` | Edita ou exclui manutenção com credencial administrativa |
| POST | `/api/encerrar-simulacao` | Encerra a geração simulada com `X-Simulation-Password` |
| GET | `/api/alertas` | Retorna alertas ativos |
| GET | `/api/historico` | Até 1.000 amostras recentes do dispositivo selecionado, filtradas pelo dia da instalação |
| GET | `/api/historico-alertas` | Histórico recente de alertas da origem selecionada |
| GET | `/api/heatmap` | Retorna lista vazia até existir agregação energética validada |
| GET | `/api/buscar-cidade/:nome` | Retorna `{cidade, lat, lon, clima, previsao}` sem alterar a instalação |
| POST | `/api/simular` | Simula cenário com `X-Simulation-Password` e cenário em JSON, com `hora` opcional no formato HH:mm |
| POST | `/api/modo-simulado` | Retoma simulação automática com `X-Simulation-Password`, sem corpo obrigatório |

A busca aceita opcionalmente `?lat=...&lon=...` para preservar a seleção exata do autocomplete. As coordenadas devem ser fornecidas juntas e estar nos intervalos de latitude/longitude válidos. A cidade escolhida permanece somente na página de previsão, inclusive nas atualizações periódicas; não muda o dashboard ou o estado dos demais clientes. O heatmap continua pertencendo à instalação.

### Contrato de telemetria

`POST /api/dados` exige `Content-Type: application/json`, `x-api-key` e os quatro campos abaixo. O payload legado do ESP32 continua aceito:

```json
{ "tensao": 40.0, "corrente": 5.0, "potencia": 200, "temperatura": 35.5 }
```

| Campo | Unidade | Intervalo inclusivo |
|-------|---------|---------------------|
| `tensao` | V | 0–1500 |
| `corrente` | A | 0–100 |
| `potencia` | W | 0–150000 |
| `temperatura` | °C | -50–150 |

São limites de plausibilidade de entrada, não limites elétricos do circuito nem prova de calibração. Strings numéricas, `null`, campos ausentes, números não finitos e valores fora das faixas são rejeitados. Respostas: `400` para dados/JSON inválidos, `401` para chave ausente/incorreta, `403` para origem não permitida, `413` acima de 8 KB e `415` para formato/codificação inadequados. Uma rejeição não altera valores, modo de operação nem publica evento. Falhas meteorológicas retornam `404`, `502` ou `504` com mensagem genérica, sem detalhes internos do fornecedor.

Os únicos campos adicionais aceitos são `device_id` (UUID correspondente à credencial), `medido_em` (ISO 8601 com fuso) e `sequencia` (inteiro não negativo até 2.147.483.647). Sem `medido_em`, o horário é atribuído pelo servidor, com `time_basis: "server"`; reenvios do firmware legado não têm identidade temporal estável. Com timestamp estável, reenvio idêntico retorna `created: false`; conteúdo diferente no mesmo instante retorna `409`. A resposta mantém `status`/`modo` e acrescenta `created`/`measurementId`. Falha de persistência retorna `503`, sem aceitar a amostra em memória.

As consultas de monitoramento aceitam `source=real|simulated|estimated`. `/api/medicoes` usa `real` por padrão e aceita `device_id`, `from`, `to`, `limit` (1–1.000) e `offset` (0–1.000.000); datas exigem ISO com fuso. Leituras históricas retornam `{ data, installationId, source, limit, offset }`. `installation_id`, quando fornecido, deve corresponder à instalação configurada. As salas Socket.IO também ficam restritas a essa instalação; cada evento `atualizacao` identifica `origem`. O campo legado `real` no histórico do snapshot contém potência em kW da origem selecionada, identificada em cada amostra; não é uma conversão de simulação ou estimativa em medição real.

Manutenção recebe `{ "description": "Limpeza", "performedAt": "2026-11-22", "deviceId": "UUID opcional" }`, com descrição de até 500 caracteres e data civil válida. Sem dispositivo, o registro pertence à instalação inteira. A listagem retorna `{ data, installationId, limit, offset }`. A gravação exige chave administrativa; a leitura pública permanece limitada à instalação configurada.

## Testes das etapas 1 e 2

```powershell
cd backend
npm test
```

No Windows, se o PowerShell bloquear `npm.ps1`, use `npm.cmd test`, `npm.cmd ci` e `npm.cmd start`; não é necessário alterar a política de execução do sistema.

O `.gitignore` exclui dependências, `.env`, configuração local do firmware, chaves privadas, logs, cobertura, saída do build e artefatos do Playwright. O lockfile e os modelos `.env.example` fazem parte do repositório. Para conferir se algum arquivo ignorado ainda está rastreado, use `git ls-files -ci --exclude-standard`.

Os testes usam `node:test`. O driver `pg` já faz parte das dependências da etapa 2. A API é exercitada por HTTP em portas temporárias de loopback, com fornecedor meteorológico substituído por fixture: nenhuma rota publicada é acionada. A suíte cobre autenticação separada, configuração, validação/atomicidade de telemetria, cenários administrativos, origens HTTP/Socket.IO, busca de cidade sem efeitos globais e falhas externas. Os testes de frontend usam DOM simulado para manutenção com marcação maliciosa, dados locais legados, diálogo administrativo, busca e atualização de gráficos. Os testes do firmware são verificações estáticas do contrato e TLS; não substituem compilação nem ensaio no ESP32.

A integração com PostgreSQL 17 foi exercitada em um banco local descartável, incluindo migrations, persistência, manutenção e retomada após reabrir a conexão. Para repetir a suíte com SQL real, configure um banco dedicado terminado em `_test`. [Guia local](docs/local-development.md)

Evoluções posteriores: integração de energia com tratamento de lacunas, agregações diárias/mensais e heatmap, topologia de medidores, gestão do ciclo de vida dos alertas, provisionamento de dispositivos, contas e autorização por instalação. Energia e derivados não calculados permanecem `null`; não são substituídos por números demonstrativos. O redesign continua fora desta etapa.

---

*EcoFlow Manager — EcoTech Solutions — Práticas Extensionistas V*

## Inteligência solar

Consulte o [modelo fotovoltaico, as premissas e o contrato das estimativas](docs/inteligencia-solar.md).

# API e integração

O EcoFlow Manager oferece uma API REST e comunicação em tempo real com Socket.IO. Os dados são vinculados à instalação configurada. A origem `real`, `simulated` ou `estimated` identifica a natureza das informações e não deve ser confundida com a disponibilidade de sensores físicos.

## Rotas principais

| Método | Rota | Finalidade |
|---|---|---|
| GET | `/healthz` | Healthcheck do processo após bootstrap |
| GET | `/api/health` | Verificação da API e acesso ao banco |
| GET | `/api/instalacoes` | Instalação configurada |
| PUT | `/api/instalacoes` | Gravação oficial com `X-Admin-Key` ou autorização temporária `X-Installation-Session` |
| POST | `/api/admin/instalacao/sessao` | Valida `X-Admin-Key` e emite uma autorização de cinco minutos para a gravação da instalação |
| DELETE | `/api/admin/instalacao/sessao` | Revoga a autorização apresentada em `X-Installation-Session` |
| POST | `/api/estimativas/personalizadas` | Projeção da sessão pública com clima, previsão e estimativa solar |
| GET | `/api/admin/meteorologia` | Consumo das últimas 24 horas e bloqueios meteorológicos (`X-Admin-Key`) |
| GET | `/api/dispositivos` | Dispositivos cadastrados |
| GET | `/api/dados` | Snapshot de monitoramento |
| POST | `/api/dados` | Recepção autenticada de telemetria (`x-api-key`) |
| GET | `/api/medicoes` | Histórico paginado por origem, dispositivo e período |
| GET | `/api/clima` | Clima atual persistido |
| GET | `/api/previsao` | Previsão de sete dias |
| GET | `/api/estimativas` | Estimativas de potência e energia, cobertura e premissas |
| GET | `/api/buscar-cidade/:nome` | Consulta temporária de outra cidade |
| GET | `/api/alertas` | Alertas ativos |
| GET | `/api/historico` | Amostras recentes |
| GET | `/api/historico-alertas` | Histórico de alertas |
| GET | `/api/heatmap` | Reserva para agregação energética validada |
| GET | `/api/manutencoes` | Consulta de manutenções |
| POST | `/api/manutencoes` | Registro autenticado de manutenção (`X-Admin-Key`) |
| PUT / DELETE | `/api/manutencoes/:id` | Edição ou exclusão autenticada de manutenção |
| POST | `/api/simulacao/previa` | Prévia instantânea pública, sem gravação. O frontend atual não a utiliza |
| POST | `/api/simular` | Cenário global e horário `HH:mm` obrigatórios na seleção (`X-Simulation-Password`) |
| POST | `/api/modo-simulado` | Retomada da simulação global (`X-Simulation-Password`) |
| POST | `/api/encerrar-simulacao` | Encerramento global e retorno ao monitoramento real (`X-Simulation-Password`) |

## Parâmetros da instalação

O `PUT /api/instalacoes` recebe JSON com `name`, `timezone` (IANA), `latitude`, `longitude`, `panelCount`, `panelPowerWp`, `tiltDeg`, `azimuthDeg`, `performanceRatio` (fração de 0 a 1, exclusiva em 0), `tariffPerKwh`, `investment` e `settingsRevision`. Use os dois campos de placas como `null` para composição desconhecida, ou informe ambos e deixe a API calcular o total. A inclinação e o azimute também devem ser informados em par ou enviados como `null`. O servidor retorna `{ data: [instalacao] }` com a nova revisão. Em HTTP `409`, recarregue a instalação antes de editar novamente. As coordenadas são públicas.

A quantidade aceita de 1 a 100.000 placas inteiras e a potência nominal de 1 a 10.000 Wp por unidade, conforme os limites do esquema da instalação. As opções da interface são referências de preenchimento. Use o valor da ficha técnica para modelos personalizados. A composição desconhecida mantém a potência total já cadastrada. O formulário usa 85% como premissa de desempenho quando o campo permanece vazio.

O `POST /api/estimativas/personalizadas` usa os mesmos parâmetros físicos e financeiros do `PUT`, sem `settingsRevision`. A resposta traz `installation`, `clima`, `previsao`, `solar`, `meteorologia` e `previsao_meteorologia`. O servidor recalcula a potência. Quando a composição está em branco, a potência oficial é a referência. `solar.temporary` identifica o escopo da projeção e `solar.monthlyKWh` permanece `null`. `solar.monthlyProjectionKWh` representa 30 dias extrapolados da média dos sete dias previstos e exige cobertura integral e base vigente. Os estados podem retornar `retryAt` e `validUntil` em UTC. `nextScheduledAt` é `null` na sessão pública. O estado `public_limited` indica esgotamento do orçamento diário público.

O `POST /api/admin/instalacao/sessao` retorna `{ token, expiresInSeconds }`. A API valida a autorização somente em `PUT /api/instalacoes`. O navegador guarda o token em memória da página e solicita revogação ao encerrar o acesso. O servidor conserva apenas um resumo criptográfico do token em memória. A chave original continua válida para os clientes administrativos existentes. A senha de simulação e a credencial de dispositivo têm seus próprios escopos.

`GET /api/buscar-cidade/:nome?sugestoes=1` aceita um termo de 3 a 120 caracteres e retorna até cinco sugestões em `{ data: [{ cidade, lat, lon, timezone }] }`. O fuso pode ser `null`. Essa consulta usa apenas a geocodificação do Open-Meteo e aproveita o cache e o controle de requisições do backend. A seleção só altera os dados cadastrados após um `PUT` autorizado.

## Simulação por aba e comandos globais

`POST /api/simulacao/previa` aceita somente um objeto JSON com `cenario` (`ceu_limpo`, `nublado` ou `falha_painel`), `hora` (`HH:mm`, de 00:00 a 23:59) e `installedPowerW` (número positivo até 1 bilhão). Retorna `source` igual a `simulated`, `temporary` igual a `true`, `voltageV`, `currentA`, `powerW` e `temperatureC`. Não lê nem grava instalações, medições, clima ou alertas. Não emite eventos. Há um limite independente de 90 prévias por endereço de socket e 360 por instância a cada minuto. Exceder o limite retorna HTTP 429 com `Retry-After`. O encerramento temporário ocorre na aba, sem comando ao servidor.

A rota continua disponível e com o mesmo contrato, mas o frontend atual não a chama. A simulação do visitante (**Simular dia**) é calculada na própria aba por `frontend/simulation-series.js`, a partir da previsão horária já carregada. O servidor não recebe o cenário, o horário nem as amostras, e a sessão guarda somente o cenário e o horário.

As manutenções de demonstração usam somente a sessão do navegador. As rotas de manutenção continuam exclusivas para registros oficiais.

Na simulação global autenticada, `hora` define a posição do cenário ao longo do dia. Clientes legados podem enviar `reset` sem horário para reutilizar a hora anterior ou iniciar às 12h. A rota `/api/modo-simulado` também usa 12h se não houver horário selecionado.

## Contrato de telemetria

O endpoint de entrada de telemetria exige JSON válido com os campos numéricos `tensao`, `corrente`, `potencia` e `temperatura`, e uma credencial própria do dispositivo. Campos opcionais incluem `device_id`, `medido_em` e `sequencia`. O horário deve identificar o fuso; a resposta indica criação ou reenvio. O backend valida as faixas de plausibilidade, identifica a origem e rejeita amostras inválidas. Os limites de validação são propriedades do contrato de software, não especificações de segurança elétrica.

As consultas históricas usam `source`, `device_id`, `from`, `to`, `limit` e `offset`. Por padrão, `/api/medicoes` consulta registros reais. Os eventos Socket.IO `atualizacao` identificam a origem. A API diferencia ausência de registro de zero medido. A montagem física, calibração e validação prática do firmware ESP32 continuam pendentes.

## Meteorologia

Os endpoints da instalação consultam dados persistidos. A agenda de clima, previsão e irradiância é controlada no backend. Os campos `meteorologia`, `previsao_meteorologia` e `historico_meteorologia`, conforme o endpoint, e os cabeçalhos `X-Weather-Stale`, `X-Weather-Fetched-At`, `X-Weather-Next-At` e `X-Weather-Retry-At` informam estado, obtenção e próxima atualização quando aplicável. Veja [Inteligência solar](inteligencia-solar.md) e [Publicação e operação](production.md) para o contrato atual.

`awaitingCompatible` sinaliza uma base pendente após mudança administrativa. O estado `rate_limited` identifica bloqueio do provedor e `retryAt` informa a tentativa mais cedo conhecida. O resumo administrativo inclui `totals`, `categories`, `providerBackoff` e `nextAllowedAt` para trabalhos com estado persistido. Use `X-Admin-Key` para consultar o resumo. A categoria `reservation` da operação `public_budget` conta reservas de tentativas externas. `totals.requests` continua contando apenas tentativas HTTP registradas.

## Referência de implementação

O código de `backend/src/routes/api.js`, `backend/src/services/` e os testes em `backend/test/` documentam o comportamento executável. As instruções de desenvolvimento e produção estão nos respectivos guias. O README detalhado anterior pode ser consultado no [histórico do repositório](https://github.com/Guilhermefvelloso/ecoflow-manager/blob/c08c5b51387e44b4d6ca7a0a1d3b6e726f4b258b/README.md); por se tratar de uma referência histórica, utilize os guias atuais para agendamento, configuração e operação.

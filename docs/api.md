# API e integração

O EcoFlow Manager oferece uma API REST e comunicação em tempo real com Socket.IO. Os dados são vinculados à instalação configurada. A origem `real`, `simulated` ou `estimated` identifica a natureza das informações e não deve ser confundida com a disponibilidade de sensores físicos.

## Rotas principais

| Método | Rota | Finalidade |
|---|---|---|
| GET | `/healthz` | Healthcheck do processo após bootstrap |
| GET | `/api/health` | Verificação da API e acesso ao banco |
| GET | `/api/instalacoes` | Instalação configurada |
| PUT | `/api/instalacoes` | Atualização de parâmetros da instalação (`X-Admin-Key`) |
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
| POST | `/api/simular` | Cenário e horário `HH:mm` obrigatórios na seleção (`X-Simulation-Password`) |
| POST | `/api/modo-simulado` | Retomada da simulação automática |
| POST | `/api/encerrar-simulacao` | Retorno ao monitoramento real |

## Parâmetros da instalação

O `PUT /api/instalacoes` recebe JSON com `name`, `timezone` (IANA), `latitude`, `longitude`, `panelCount`, `panelPowerWp`, `tiltDeg`, `azimuthDeg`, `performanceRatio` (fração de 0 a 1, exclusiva em 0), `tariffPerKwh`, `investment` e `settingsRevision`. Use os dois campos de placas como `null` para composição desconhecida, ou informe ambos e deixe a API calcular o total. A inclinação e o azimute também devem ser informados em par ou enviados como `null`. O servidor retorna `{ data: [instalacao] }` com a nova revisão. Em HTTP `409`, recarregue a instalação antes de editar novamente. As coordenadas são públicas.

A quantidade aceita de 1 a 100.000 placas inteiras e a potência nominal de 1 a 10.000 Wp por unidade, conforme os limites do esquema da instalação. As opções da interface são referências de preenchimento. Use o valor da ficha técnica para modelos personalizados. A composição desconhecida mantém a potência total já cadastrada. O formulário usa 85% como premissa de desempenho quando o campo permanece vazio.

`GET /api/buscar-cidade/:nome?sugestoes=1` aceita um termo de 3 a 120 caracteres e retorna até cinco sugestões em `{ data: [{ cidade, lat, lon, timezone }] }`. O fuso pode ser `null`. Essa consulta usa apenas a geocodificação do Open-Meteo e aproveita o cache e o controle de requisições do backend. A seleção só altera os dados cadastrados após um `PUT` autorizado.

Na simulação, `hora` define a posição do cenário ao longo do dia. Clientes legados podem enviar `reset` sem horário para reutilizar a hora anterior ou iniciar às 12h. A rota `/api/modo-simulado` também usa 12h se não houver horário selecionado.

## Contrato de telemetria

O endpoint de entrada de telemetria exige JSON válido com os campos numéricos `tensao`, `corrente`, `potencia` e `temperatura`, e uma credencial própria do dispositivo. Campos opcionais incluem `device_id`, `medido_em` e `sequencia`. O horário deve identificar o fuso; a resposta indica criação ou reenvio. O backend valida as faixas de plausibilidade, identifica a origem e rejeita amostras inválidas. Os limites de validação são propriedades do contrato de software, não especificações de segurança elétrica.

As consultas históricas usam `source`, `device_id`, `from`, `to`, `limit` e `offset`. Por padrão, `/api/medicoes` consulta registros reais. Os eventos Socket.IO `atualizacao` identificam a origem. A API diferencia ausência de registro de zero medido. A montagem física, calibração e validação prática do firmware ESP32 continuam pendentes.

## Meteorologia

Os endpoints da instalação consultam dados persistidos. A agenda de clima, previsão e irradiância é controlada no backend. Os campos `meteorologia`, `previsao_meteorologia` e `historico_meteorologia`, conforme o endpoint, e os cabeçalhos `X-Weather-Stale`, `X-Weather-Fetched-At`, `X-Weather-Next-At` e `X-Weather-Retry-At` informam estado, obtenção e próxima atualização quando aplicável. Veja [Inteligência solar](inteligencia-solar.md) e [Publicação e operação](production.md) para o contrato atual.

`awaitingCompatible` sinaliza uma base pendente após mudança administrativa. O estado `rate_limited` identifica bloqueio do provedor e `retryAt` informa a tentativa mais cedo conhecida. O resumo administrativo inclui `totals`, `categories`, `providerBackoff` e `nextAllowedAt` para trabalhos com estado persistido. O acesso ao resumo usa o mesmo cabeçalho administrativo da edição da instalação e não inicia consultas externas.

## Referência de implementação

O código de `backend/src/routes/api.js`, `backend/src/services/` e os testes em `backend/test/` documentam o comportamento executável. As instruções de desenvolvimento e produção estão nos respectivos guias. O README detalhado anterior pode ser consultado no [histórico do repositório](https://github.com/Guilhermefvelloso/ecoflow-manager/blob/c08c5b51387e44b4d6ca7a0a1d3b6e726f4b258b/README.md); por se tratar de uma referência histórica, utilize os guias atuais para agendamento, configuração e operação.

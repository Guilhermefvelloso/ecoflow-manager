# API e integração

O EcoFlow Manager oferece uma API REST e comunicação em tempo real com Socket.IO. Os dados são vinculados à instalação configurada. A origem `real`, `simulated` ou `estimated` identifica a natureza das informações e não deve ser confundida com a disponibilidade de sensores físicos.

## Rotas principais

| Método | Rota | Finalidade |
|---|---|---|
| GET | `/healthz` | Healthcheck do processo após bootstrap |
| GET | `/api/health` | Verificação da API e acesso ao banco |
| GET | `/api/instalacoes` | Instalação configurada |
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
| POST | `/api/simular` | Seleção de cenário e horário opcional (`X-Simulation-Password`) |
| POST | `/api/modo-simulado` | Retomada da simulação automática |
| POST | `/api/encerrar-simulacao` | Retorno ao monitoramento real |

## Contrato de telemetria

O endpoint de entrada de telemetria exige JSON válido com os campos numéricos `tensao`, `corrente`, `potencia` e `temperatura`, e uma credencial própria do dispositivo. Campos opcionais incluem `device_id`, `medido_em` e `sequencia`. O horário deve identificar o fuso; a resposta indica criação ou reenvio. O backend valida as faixas de plausibilidade, identifica a origem e rejeita amostras inválidas. Os limites de validação são propriedades do contrato de software, não especificações de segurança elétrica.

As consultas históricas usam `source`, `device_id`, `from`, `to`, `limit` e `offset`. Por padrão, `/api/medicoes` consulta registros reais. Os eventos Socket.IO `atualizacao` identificam a origem. A API diferencia ausência de registro de zero medido. A montagem física, calibração e validação prática do firmware ESP32 continuam pendentes.

## Meteorologia

Os endpoints da instalação consultam dados persistidos. A agenda de clima, previsão e irradiância é controlada no backend. Os campos `meteorologia`, `previsao_meteorologia` e `historico_meteorologia`, conforme o endpoint, e os cabeçalhos `X-Weather-Stale`, `X-Weather-Fetched-At`, `X-Weather-Next-At` e `X-Weather-Retry-At` informam estado, obtenção e próxima atualização quando aplicável. Veja [Inteligência solar](inteligencia-solar.md) e [Publicação e operação](production.md) para o contrato atual.

## Referência de implementação

O código de `backend/src/routes/api.js`, `backend/src/services/` e os testes em `backend/test/` documentam o comportamento executável. As instruções de desenvolvimento e produção estão nos respectivos guias. O README detalhado anterior pode ser consultado no [histórico do repositório](https://github.com/Guilhermefvelloso/ecoflow-manager/blob/c08c5b51387e44b4d6ca7a0a1d3b6e726f4b258b/README.md); por se tratar de uma referência histórica, utilize os guias atuais para agendamento, configuração e operação.

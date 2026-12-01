# Modelo de dados — etapa 2

Este documento descreve a estrutura PostgreSQL implementada para instalações, dispositivos, medições, alertas e manutenções. A fonte de verdade do esquema é a migration [001_initial_schema.sql](../backend/migrations/001_initial_schema.sql). O modelo prepara o armazenamento de várias instalações; não implementa contas, organizações, permissões por usuário ou isolamento de um SaaS com múltiplos clientes.

O redesign está somente planejado em [redesign-plan.md](redesign-plan.md). A existência de uma tabela ou campo não significa que já exista uma tela de gestão correspondente.

## 1. Relações e escopo

```mermaid
erDiagram
    installations ||--o{ devices : contem
    installations ||--o{ measurements : recebe
    installations ||--o{ alerts : registra
    installations ||--o{ maintenances : possui
    devices ||--o{ measurements : origina
    devices o|--o{ alerts : pode_identificar
    devices o|--o{ maintenances : pode_receber
```

Todo registro de operação pertence a uma instalação. Medições sempre identificam seu dispositivo. Alertas e manutenções podem se referir à instalação inteira, deixando `device_id` nulo. IDs são UUIDs, fornecidos pela aplicação ou gerados pelo PostgreSQL com `gen_random_uuid()` quando omitidos.

As chaves estrangeiras impedem associações incompatíveis:

- `devices.installation_id` referencia `installations.id`.
- `measurements(device_id, installation_id, source)` referencia a combinação correspondente em `devices`. Um dispositivo de outra instalação ou origem não pode receber essa medição.
- `alerts(device_id, installation_id, source)` tem a mesma proteção quando o dispositivo está preenchido. Sem dispositivo, a FK direta para a instalação continua válida.
- `maintenances(device_id, installation_id)` exige que o dispositivo selecionado pertença à instalação da manutenção.
- As referências usam `ON DELETE RESTRICT`; excluir um cadastro não apaga silenciosamente o histórico relacionado. Não há rotina de exclusão em cascata ou limpeza automática nesta etapa.

Essas restrições são integridade de dados, não autorização de acesso. Uma API futura de múltiplos clientes terá de verificar usuário/instalação em cada operação, além das FKs existentes.

## 2. Dicionário das tabelas

### `installations`

Representa o local/sistema fotovoltaico e seus parâmetros de apresentação e cálculo.

| Campo | Tipo | Regra e significado |
| --- | --- | --- |
| `id` | `uuid` | Chave primária. |
| `name` | `varchar(120)` | Obrigatório; não pode ser vazio após remover espaços das extremidades. |
| `timezone` | `varchar(64)` | Obrigatório; padrão `America/Sao_Paulo`. Deve representar o fuso usado para agrupar/exibir períodos. A migration não valida o nome contra o catálogo de fusos. |
| `latitude`, `longitude` | `double precision` | Obrigatórias; limites respectivos de −90 a 90 e −180 a 180. |
| `installed_power_w` | `double precision` | Potência nominal em W, maior que zero e até 1.000.000.000. Não é potência medida nem energia. |
| `tariff_per_kwh` | `numeric(12,4)` | Tarifa por kWh, entre 0 e 10.000; padrão 0,95. Unidade monetária do produto atual: reais. |
| `investment` | `numeric(16,2)` | Investimento, entre 0 e 10.000.000.000.000; padrão 0. |
| `created_at` | `timestamptz` | Data de criação, padrão `now()`. |

Tarifa e investimento são parâmetros cadastrados, não prova de economia realizada. Os campos monetários usam decimal no banco; o adaptador atual os converte para `Number` em JavaScript. Regras futuras que exijam aritmética decimal exata deverão preservar essa precisão também na camada de cálculo.

### `devices`

Representa um sensor, inversor, painel, gateway, medidor agregado ou origem virtual/estimada. A existência de um ESP32 agregado não cria automaticamente sensores individuais para cada painel.

| Campo | Tipo | Regra e significado |
| --- | --- | --- |
| `id` | `uuid` | Chave primária. |
| `installation_id` | `uuid` | Obrigatório; FK para a instalação. |
| `name` | `varchar(120)` | Obrigatório e não vazio. |
| `kind` | `varchar(32)` | Um de `sensor`, `inverter`, `panel`, `gateway`, `aggregate`, `forecast`, `virtual`. |
| `source` | `varchar(12)` | Um de `real`, `simulated`, `estimated`. |
| `credential_hash` | `char(64)` | Nulo ou SHA-256 hexadecimal em minúsculas; valores não nulos são únicos. Só um dispositivo `real` pode ter credencial. |
| `active` | `boolean` | Obrigatório; padrão `true`. A consulta por credencial exige dispositivo ativo e real. |
| `created_at` | `timestamptz` | Data de criação. |

Além da chave primária, existem unicidades em `(id, installation_id)` e `(id, installation_id, source)` para permitir as FKs compostas. O tipo `kind` e a origem `source` descrevem coisas diferentes: um ativo pode ser agregado e real; um simulador pode ser virtual e simulado.

O hash existe para localizar uma chave de dispositivo de alta entropia sem persistir seu valor original no banco. Não é um modelo de senha de usuário. Nem a chave nem seu hash devem ser expostos nos objetos públicos, logs ou exportações. O repositório pode retornar o hash internamente; o contrato HTTP deve selecionar os campos públicos.

### `measurements`

Armazena amostras instantâneas. As quatro grandezas numéricas são obrigatórias; não há coluna de energia acumulada nesta tabela.

| Campo | Tipo | Regra e significado |
| --- | --- | --- |
| `id` | `uuid` | Chave primária. |
| `installation_id` | `uuid` | Instalação da amostra. |
| `device_id` | `uuid` | Dispositivo que originou a amostra; obrigatório. |
| `source` | `varchar(12)` | `real`, `simulated` ou `estimated`; deve coincidir com a origem do dispositivo. |
| `measured_at` | `timestamptz` | Instante atribuído à medição, finito e obrigatório. |
| `received_at` | `timestamptz` | Instante de recebimento, finito; padrão `now()`. |
| `time_basis` | `varchar(8)` | `server` ou `device`; padrão `server`. Declara de onde veio o horário atribuído. |
| `voltage_v` | `double precision` | Tensão, de 0 a 1.500 V. |
| `current_a` | `double precision` | Corrente, de 0 a 100 A. |
| `power_w` | `double precision` | Potência, de 0 a 150.000 W. |
| `temperature_c` | `double precision` | Temperatura, de −50 a 150 °C. |
| `sequence` | `integer` | Opcional; inteiro não negativo, até o limite de `integer` do PostgreSQL, 2.147.483.647. |

O validador compartilhado rejeita números não finitos e valores fora dessas faixas antes da persistência. As restrições do banco reforçam os limites. Esses intervalos são plausibilidade do contrato; não substituem calibração dos sensores ou limites elétricos do circuito físico.

`measured_at` e `received_at` não são intercambiáveis. Quando o firmware envia apenas as quatro medidas, sem relógio da amostra, a aplicação pode atribuir horário de servidor e deve marcar `time_basis = server`. Isso não comprova o instante exato da aquisição física. Um horário fornecido pelo dispositivo exige `time_basis = device` e a validação correspondente na entrada.

As datas com horário são normalizadas para ISO em UTC pelo adaptador. A instalação conserva seu fuso para apresentação e agregações de dia/mês. `timestamptz` representa um instante; não guarda o nome original do fuso.

### `alerts`

Armazena ocorrências com severidade, origem e estado. Sua presença no esquema não implica que todas as regras automáticas de alerta já tenham sido migradas para persistência.

| Campo | Tipo | Regra e significado |
| --- | --- | --- |
| `id` | `uuid` | Chave primária. |
| `installation_id` | `uuid` | Instalação obrigatória. |
| `device_id` | `uuid` | Dispositivo opcional, respeitando instalação e origem. |
| `source` | `varchar(12)` | Origem real, simulada ou estimada. |
| `severity` | `varchar(8)` | `warn`, `error` ou `info`. |
| `message` | `varchar(1000)` | Mensagem obrigatória e não vazia; tratar como texto na interface. |
| `status` | `varchar(8)` | `active` ou `resolved`; padrão `active`. |
| `created_at` | `timestamptz` | Finito; padrão `now()`. |
| `resolved_at` | `timestamptz` | Nulo para alerta ativo; obrigatório, finito e não anterior à criação para resolvido. |

O banco rejeita combinações contraditórias como alerta ativo com data de resolução ou resolvido sem data. Um fluxo futuro de reconhecimento/atribuição de responsável exigirá campos e operações próprios; não deve ser inferido do estado `resolved`.

### `maintenances`

Registra intervenções informadas por uma pessoa, na instalação inteira ou em um dispositivo específico.

| Campo | Tipo | Regra e significado |
| --- | --- | --- |
| `id` | `uuid` | Chave primária. |
| `installation_id` | `uuid` | Instalação obrigatória. |
| `device_id` | `uuid` | Opcional; deve pertencer à instalação. |
| `description` | `varchar(500)` | Obrigatória, não vazia. |
| `performed_at` | `date` | Data civil da intervenção, finita; sem horário nem conversão de fuso. |
| `created_at` | `timestamptz` | Instante de registro. |

Não existe coluna `source` em manutenção: ela descreve uma intervenção registrada, não uma medição. Quando houver dispositivo, sua origem pode ser obtida pelo relacionamento. A etapa atual não modela anexos, autor, custo, aprovação, revisão de manutenção ou vínculo direto com um alerta.

## 3. Separação entre real, simulado e estimado

| Valor persistido | Significado | Uso permitido |
| --- | --- | --- |
| `real` | Leitura enviada por dispositivo real ou registro associado a essa origem. | Base dos indicadores medidos, com seus limites de cobertura e qualidade. |
| `simulated` | Dados gerados para demonstração/teste. | Demonstrações identificadas e consultas separadas. Não preenche lacunas nem altera os totais reais. |
| `estimated` | Origem destinada a estimativas. | Previsões identificadas, sem apresentá-las como observações. A tabela por si só não implementa um modelo de previsão. |

Consultas de medições e alertas recebem instalação e origem; quando a origem é omitida no repositório, o padrão é `real`. Consultas de dispositivos podem listar uma origem específica ou todas as origens daquela instalação. Consultas de manutenção são delimitadas por instalação.

Uma comparação real × estimado requer buscar os recortes separadamente, alinhar período/unidade e rotular as séries. Não existe operação que converta histórico simulado em real. A FK composta impede gravar uma medição `real` associada a um dispositivo `simulated`.

Há uma limitação deliberada no esquema inicial: `measurements` exige tensão, corrente, potência e temperatura. Nem toda previsão meteorológica produz essas quatro grandezas. Uma evolução de previsão energética pode precisar de uma tabela específica de previsões com método/versão/horizonte/incerteza, em vez de inventar tensão ou temperatura para preencher o registro.

## 4. Reenvio, ordenação e consultas

A unicidade `(device_id, source, measured_at)` evita mais de uma amostra para a mesma identidade temporal. O repositório tenta inserir e, se já existir, compara instalação, dispositivo, origem, horário, medidas, sequência e base temporal:

- Conteúdo idêntico retorna o registro existente com `created: false`.
- Mesmo dispositivo/origem/horário com outro conteúdo é conflito, representado por status 409 na camada de repositório.
- `received_at` pode mudar entre tentativas sem transformar um reenvio idêntico em conflito. O registro original é preservado.

Essa proteção depende de o reenvio conservar `measured_at`. O firmware legado que só envia quatro medidas e recebe um novo horário de servidor em cada requisição não fornece identidade estável para deduplicar tentativas. A presença de `sequence` não altera isso: não há unicidade baseada apenas nesse campo, nem garantia de entrega exatamente uma vez.

O histórico aceita filtros de dispositivo, intervalo inicial/final e origem; os limites de intervalo são inclusivos no repositório atual. A paginação usa `limit` de 1 a 1.000, padrão 100, e `offset` inteiro não negativo. A ordem é data da medição decrescente e ID decrescente. Alertas usam criação decrescente; manutenções usam data da intervenção decrescente, ambos com desempate por ID.

A consulta de últimas medições retorna a amostra mais recente por dispositivo daquela instalação/origem. Não calcula automaticamente um total da instalação: somar simultaneamente um medidor agregado e seus submedidores pode duplicar a potência. A regra de agregação deve conhecer a topologia dos ativos antes de somá-los.

## 5. Índices e escala

| Índice | Objetivo |
| --- | --- |
| `devices_installation_source_idx` | Localizar dispositivos por instalação, origem e estado ativo. |
| `measurements_installation_source_time_idx` | Histórico da instalação/origem em ordem temporal, com desempate por ID. |
| `measurements_device_time_idx` | Histórico e última amostra de um dispositivo/origem. |
| `alerts_installation_source_time_idx` | Histórico de alertas por instalação/origem. |
| `alerts_active_idx` | Índice parcial dos alertas ativos por instalação, origem e severidade. |
| `maintenances_installation_date_idx` | Listagem temporal de intervenções da instalação. |

As chaves primárias e unicidades também criam seus índices de suporte. As consultas parametrizadas ficam em [postgres-repository.js](../backend/src/repositories/postgres-repository.js), evitando montagem de SQL com valores fornecidos pelo usuário.

Uma amostra a cada três segundos representa 28.800 registros/dia por dispositivo, aproximadamente 10,5 milhões em 365 dias. Isso é uma projeção de volume, não um benchmark. A etapa atual não implementa particionamento, retenção, compressão, agregados materializados ou exclusão automática. A evolução deve medir planos de consulta e crescimento antes de escolher essas políticas. Paginação por cursor pode substituir `offset` para históricos extensos.

Energia em kWh exige integrar potência no tempo com tratamento explícito de lacunas e fronteiras de período; não pode ser obtida somando watts ou fixando contadores. Esta modelagem conserva as amostras necessárias, mas não atribui automaticamente uma fórmula de integração, uma política de interpolação ou cobertura mínima aos relatórios.

## 6. Bootstrap e migrations

O bootstrap de repositório cria somente metadados padrão: instalação Paracambi, dispositivo real agregado “ESP32 principal” e dispositivo virtual “Simulador de demonstração”. A configuração da instalação contém valores iniciais de potência nominal, tarifa e investimento que precisam ser ajustados ao sistema monitorado. Não são semeadas medições, alertas históricos, manutenções ou indicadores já realizados.

A inicialização é repetível: não substitui os metadados já existentes e valida se os dispositivos padrão pertencem à instalação/origem esperadas. A chave de bootstrap atualiza apenas o hash do dispositivo real padrão. O dispositivo de demonstração usa identidade reservada; esse bootstrap não é um provisionador geral de várias instalações.

O runner [migrate.js](../backend/src/database/migrate.js) mantém a tabela auxiliar `schema_migrations` com `name`, checksum SHA-256 e `applied_at`. Arquivos numerados são aplicados em ordem numérica, dentro de transação e com lock transacional para serializar execuções. Versões duplicadas, inclusive com preenchimentos diferentes de zeros, são rejeitadas. Uma migration aplicada com conteúdo modificado ou uma migration nova inserida antes de uma versão já aplicada também é rejeitada; alterações posteriores devem ser uma nova migration ao final da sequência.

O comando local [db-migrate.js](../backend/scripts/db-migrate.js) aceita apenas URLs PostgreSQL de loopback e rejeita `NODE_ENV=production`. O utilitário para testes pode exigir nome de banco terminado em `_test`. Essas guardas estão no comando/validação local; a função reutilizável `migrate(pool)` não deve ser exposta como endpoint administrativo.

Nenhuma migration em produção é pressuposta por este documento. Ter SQL e testes de repositório não equivale a ter executado o schema em um servidor PostgreSQL real. O ambiente desta etapa não tem Docker disponível; a validação de integração com PostgreSQL deve ser reportada separadamente e só considerada realizada se houver execução efetiva em um banco local de teste.

## 7. Adaptadores e segurança de infraestrutura

O adaptador PostgreSQL utiliza o pool definido em [pool.js](../backend/src/database/pool.js). Ele configura limites de conexão/espera e, quando TLS é habilitado, mantém `rejectUnauthorized: true`, com CA opcional. Parâmetros SSL na URL são rejeitados para que não substituam silenciosamente a configuração explícita do driver.

O [adaptador em memória](../backend/src/repositories/memory-repository.js) existe para testes isolados. Não é persistência durável e não deve ser usado automaticamente como fallback diante de falha do banco: isso faria a aplicação parecer operacional enquanto perde gravações.

O adaptador mapeia nomes SQL `snake_case` para objetos JavaScript `camelCase`, datas com horário para ISO e valores numéricos para `Number`. A data civil `performed_at` das manutenções é retornada pelo PostgreSQL como texto ISO, evitando conversão pelo fuso local do processo e preservando o dia cadastrado. Não se deve confundir esse formato interno com garantia de que todos os campos, especialmente `credentialHash`, podem ser serializados publicamente.

O modelo não contém `users`, `organizations`, `memberships`, papéis ou políticas de Row Level Security. Chave de dispositivo identifica a origem de ingestão; chave administrativa não substitui login e autorização por usuário. Antes de expor múltiplas instalações privadas, será necessário definir autenticação, política de leitura/escrita, associação de pessoas às instalações e isolamento dos eventos em tempo real.

## 8. Invariantes a verificar

1. Não inserir medição, alerta ou manutenção com dispositivo pertencente a outra instalação.
2. Não inserir medição/alerta de origem diferente da origem do dispositivo.
3. Rejeitar números inválidos, payload conflitante para o mesmo instante e datas incompatíveis de resolução de alerta.
4. Manter reenvio idêntico idempotente quando seu timestamp for estável; não alegar essa proteção para requests sem identidade temporal estável.
5. Consultar histórico sempre com instalação/origem corretas e limites de paginação; manter dados reais separados da demonstração.
6. Preservar registros ao reiniciar a aplicação usando PostgreSQL, sem restaurar arrays de dados fictícios.
7. Não expor chave nem hash na API, interface, eventos, mensagens de erro ou logs.
8. Distinguir testes em memória de testes de migrations, constraints, TLS e reinício com PostgreSQL real.

Evoluções posteriores devem acrescentar somente os campos sustentados pelo produto: autoria/auditoria de manutenção, topologia de medidores, versão de calibração, qualidade da amostra, previsões específicas, retenção e agregações. A modelagem atual é a base de persistência, com essas limitações explicitadas.

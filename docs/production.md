# Publicação do EcoFlow Manager 4.0

O GitHub fornece o código da branch `main`. A Vercel serve arquivos estáticos, o Render hospeda uma instância Node com Express e Socket.IO na Virgínia, e o Neon guarda os dados no PostgreSQL 17 em AWS US East 1. O ambiente Docker continua com seu volume, comandos e credenciais próprios. [Desenvolvimento local](local-development.md)

Antes de enviar a versão ao GitHub, revise `git status --short --branch`. O checkout usado pelos provedores precisa incluir as migrations, as sete telas, os assets do redesign, os scripts e os dois manifestos de publicação. `git ls-files -ci --exclude-standard` deve retornar vazio. Os arquivos `.env.example` contêm os modelos públicos. As credenciais reais ficam no gerenciador de segredos ou na sessão indicada abaixo.

## 1. Escolher o destino no Neon

No projeto existente, abra **Connect** e confira branch **do Neon**, região, versão, banco e role. A branch do banco tem um endpoint próprio, independente da branch Git. Registre separadamente o hostname direto e o nome do banco para a confirmação. Se o destino já contém dados, confira o ponto de restauração ou backup disponível antes de aplicar DDL.

| Uso | Credencial e endpoint |
| --- | --- |
| Migration manual | Role proprietária do schema, endpoint direto. A URL fica apenas na sessão do operador. |
| API no Render | Role de aplicação com os privilégios abaixo. Selecione **Connection pooling** para obter o hostname com `-pooler`. A URL direta também funciona com o pool pequeno do processo. |

Mantenha usuário e senha com o percent-encoding fornecido pelo Neon. Para o **driver JavaScript deste projeto**, preserve o trecho anterior a `?` e use apenas `?sslmode=verify-full` no final das duas URLs. O host deve ser o endpoint da Virgínia, com eventual segmento `c-N`, e a porta é 5432. O nome do banco aceita letras ASCII, dígitos, hífen e sublinhado.

O `pg` 8.23.1 aceita `enableChannelBinding: true` e prefere SCRAM-SHA-256-PLUS quando o servidor oferece o mecanismo. Essa API não impõe a semântica de `channel_binding=require` do libpq. Por isso o EcoFlow recusa uma URL que ainda declare esse requisito. Na conexão Neon, tanto `sslmode=verify-full` como `sslmode=require` resultam em validação da cadeia e do hostname. O código passa os campos ao driver separadamente para que parâmetros da URL não substituam a CA ou a política TLS. A cadeia pública normalmente usa as raízes confiáveis do Node. `DATABASE_CA` admite uma CA PEM confiável específica quando necessária. [TLS no node-postgres](https://node-postgres.com/features/ssl) · [Conexões seguras no Neon](https://neon.com/docs/connect/connect-securely)

## 2. Aplicar migrations somente na janela autorizada

Em um checkout revisado da branch e **em uma nova sessão PowerShell**, prepare as dependências do lockfile em `backend` com `npm.cmd ci --omit=dev` se estiverem ausentes. O exemplo abaixo é para a execução futura. Digite o host e o banco conferidos no console do Neon de forma independente da URL. O comando lê a URL com entrada oculta.

```powershell
cd backend
$env:NODE_ENV = 'production'
$direto = Read-Host 'Hostname DIRETO do endpoint autorizado'
$banco = Read-Host 'Nome do banco autorizado'
$segredo = Read-Host 'URL direta do proprietário, adaptada para pg' -AsSecureString
try {
    $env:MIGRATION_DATABASE_URL = [System.Net.NetworkCredential]::new('', $segredo).Password
    npm.cmd run db:migrate:production -- --confirm "$direto/$banco"
    if ($LASTEXITCODE -ne 0) { throw 'Migration não confirmada. Interrompa a publicação.' }
} finally {
    Remove-Item Env:MIGRATION_DATABASE_URL -ErrorAction SilentlyContinue
    $segredo.Dispose()
    Remove-Item Env:NODE_ENV -ErrorAction SilentlyContinue
}
```

A CLI verifica o destino antes de abrir a conexão. Na mesma transação que executará o SQL, confere banco, role, schema `public`, versão 17 e permissão de sessão para escrita. Reutiliza o lock transacional, ordem numérica, checksums e rollback das migrations locais. Uma segunda execução autorizada só aplica versões pendentes. A API faz bootstrap de metadados depois da migration. O comando local `npm run db:migrate` conserva a guarda contra hosts remotos e `NODE_ENV=production`.

### Permissões da API

No destino migrado, como proprietário, crie uma role dedicada **via SQL**. O exemplo usa `ecoflow_app` e pressupõe um banco exclusivo da aplicação, com os privilégios padrão do PostgreSQL 17 para o schema público. Execute o bloco de criação uma vez. Defina a senha por entrada oculta com `\password ecoflow_app` no psql conectado por TLS ao mesmo destino.

```sql
CREATE ROLE ecoflow_app LOGIN;
GRANT USAGE ON SCHEMA public TO ecoflow_app;
GRANT SELECT, INSERT ON public.installations, public.devices, public.measurements,
    public.alerts, public.maintenances, public.solar_estimates TO ecoflow_app;
GRANT UPDATE (credential_hash) ON public.devices TO ecoflow_app;
GRANT UPDATE (status, resolved_at) ON public.alerts TO ecoflow_app;
GRANT UPDATE, DELETE ON public.maintenances TO ecoflow_app;
GRANT UPDATE ON public.solar_estimates TO ecoflow_app;
GRANT SELECT, INSERT, UPDATE ON public.weather_snapshots, public.weather_provider_backoff, public.weather_jobs TO ecoflow_app;
ALTER ROLE ecoflow_app SET statement_timeout = '15s';
```

Para atualizar uma instalação existente, mantenha a role e a URL atuais. Em uma janela autorizada, verifique o ponto de restauração e execute as migrations pendentes pelo comando de produção acima. Se a `003_weather_cache.sql` já está aplicada, basta a `004_weather_schedule.sql` e, como proprietário, `GRANT SELECT, INSERT, UPDATE ON public.weather_jobs TO ecoflow_app;`. Confirme a permissão antes do deploy do backend. A migration acrescenta uma tabela sem reescrever as anteriores. Os snapshots da 003 continuam disponíveis como base anterior até cada novo ciclo bem-sucedido, e a versão anterior pode voltar a operar com o schema ampliado.

Com a migration `004_weather_schedule.sql` já aplicada, a personalização da instalação requer a migration aditiva `005_installation_settings.sql`. Ela mantém as potências e demais parâmetros existentes. A quantidade e a potência por placa começam como desconhecidas. Conceda somente a atualização das colunas que a operação autenticada precisa escrever:

```sql
GRANT UPDATE (name, timezone, latitude, longitude, installed_power_w, tariff_per_kwh,
    investment, tilt_deg, azimuth_deg, performance_ratio, panel_count, panel_power_wp,
    settings_revision, model_changed_at, weather_changed_at, geometry_changed_at)
ON public.installations TO ecoflow_app;
```

As atualizações meteorológicas extraordinárias requerem a migration aditiva `006_regional_weather.sql`. Ela preserva a tabela `weather_jobs` e copia o estado compatível para `weather_regions`. A role usa `DELETE` nas duas novas tabelas somente para a retenção do cache e dos agregados. Valide o grant com a conexão limitada antes do deploy:

```sql
GRANT SELECT, INSERT, UPDATE, DELETE ON public.weather_regions, public.weather_request_counts TO ecoflow_app;
```

Na janela autorizada, confirme ponto de restauração no Neon e deploys automáticos desativados. Aplique as migrations pendentes, incluindo 005 e 006, e valide as permissões. Publique o commit da `main` no GitHub e selecione esse hash no Render. Valide `/healthz`, `/api/health`, `/api/clima`, `/api/previsao`, `/api/estimativas` e `/api/admin/meteorologia`. Em seguida, publique o mesmo hash na Vercel. Valide as sete telas, as preferências, a simulação e a identificação de dados antigos. Uma troca de localização em produção requer uma alteração administrativa autorizada nos dados públicos da instalação. Os testes locais cobrem a troca e o retorno ao cache com respostas controladas.

Para consultar o resumo em uma sessão administrativa local que já tenha a chave disponível no ambiente, use PowerShell com `ECOFLOW_API_ORIGIN` apontando para a origem da API:

```powershell
Invoke-RestMethod -Uri "${env:ECOFLOW_API_ORIGIN}/api/admin/meteorologia" `
  -Headers @{ 'X-Admin-Key' = $env:ADMIN_API_KEY }
```

Ao diagnosticar HTTP 429, compare a contagem efetiva com as decisões adiadas, confirme `providerBackoff` e correlacione o horário com os logs `open_meteo`. Consulte a próxima tentativa prevista sem forçar uma nova busca. Os testes deste ciclo simulam o provedor, incluem reinício e usam schemas isolados em PostgreSQL local.

As consultas e transações de ingestão funcionam com PgBouncer em modo transacional. No endpoint com pooling o limite de execução do PostgreSQL vem da role. A API usa também um limite de leitura no cliente. Em uma conexão nova dessa role, confira `SELECT current_database(), current_user, current_schema();` e `SHOW statement_timeout;`. O valor esperado é `15s`. A aplicação dispensa acesso à tabela `schema_migrations`. [Pooling no Neon](https://neon.com/docs/connect/connection-pooling)

## 3. Configurar o Render

Quando houver autorização para publicar, conecte o repositório GitHub e use o Blueprint na raiz. O mesmo serviço pode ser criado manualmente com os valores abaixo. Aplicar o Blueprint cria ou atualiza serviços e pode iniciar o primeiro deploy. [render.yaml](../render.yaml) · [Blueprints do Render](https://render.com/docs/blueprint-spec)

| Campo | Valor |
| --- | --- |
| Tipo, região e plano | Web Service, Node, Virginia, Free, uma instância |
| Branch e diretório | `main`, `backend` |
| Build e Start | `npm ci --omit=dev --ignore-scripts` e `npm start` |
| Health Check Path | `/healthz` |
| Auto-deploy | Desligado. Aplique futuras migrations antes de liberar a versão correspondente. |

| Variável | Valor ou origem |
| --- | --- |
| `DATABASE_URL` | Segredo da role `ecoflow_app` no Neon, preferencialmente URL com pooling e `sslmode=verify-full`. |
| `DEVICE_API_KEY`, `ADMIN_API_KEY` | Dois segredos aleatórios independentes. Use um gerador de senhas para gerar 64 caracteres hexadecimais por chave. A chave do dispositivo vai também na configuração privada do ESP32. |
| `SIMULATION_PASSWORD` | Senha exclusiva de simulação global. Use uma frase de 12 a 128 caracteres ASCII imprimíveis, com espaços apenas entre palavras. |
| `ALLOWED_ORIGINS` | Origem HTTPS exata e estável do frontend, por exemplo `https://seu-projeto.vercel.app`. Separe domínios adicionais por vírgula. Curingas, caminhos e barra final são recusados. |
| `NODE_VERSION`, `NODE_ENV` | `24` e `production`, definidos no Blueprint. A versão principal corresponde à usada na suíte de preparação. |
| `DATABASE_SSL`, `DATABASE_POOL_MAX`, `DEFAULT_SOURCE` | `true`, `3`, `real`, definidos no Blueprint. |
| `DATABASE_CA` | Opcional. PEM de uma CA confiável, aceita quebras reais ou `\n`. |
| `DEFAULT_INSTALLATION_ID`, `DEFAULT_DEVICE_ID` | Opcionais. Os UUIDs de bootstrap constam em `backend/.env.example`. Mantenha os IDs estáveis após a primeira inicialização. |
| `PORT`, `RENDER` | Fornecidas pelo Render. A API escuta em `0.0.0.0:$PORT` e ignora o arquivo local de configuração nesse ambiente. |

Use a mesma origem permitida para HTTP e para o handshake Socket.IO. O firmware pode enviar telemetria sem o cabeçalho Origin e continua precisando de `x-api-key`. A leitura da instalação é pública, inclusive histórico e descrições de manutenção. Limite esses campos a informações adequadas para exibição pública. As gravações de manutenção exigem `X-Admin-Key` e os comandos de simulação global exigem `X-Simulation-Password`. [Web Services do Render](https://render.com/docs/web-services)

### Configurar a senha da simulação global

No serviço da API no Render, abra **Environment → Add Environment Variable**. Adicione a chave `SIMULATION_PASSWORD` e digite uma frase exclusiva, diferente da chave de manutenção e da chave do ESP32. Use **Save only** para gravá-la sem iniciar um deploy. A senha entra em vigor no próximo deploy autorizado do backend. Publique o backend antes do frontend e valide a prévia pública em `POST /api/simulacao/previa`. A opção **Simular dia** dispensa senha e não grava amostras. A atualização não exige novas migrations ou variáveis sobre a versão com a migration 006. O Blueprint declara a variável com `sync: false` e o valor fica apenas no Render. [Variáveis e segredos no Render](https://render.com/docs/configure-environment-variables)

O backend bloqueia as três rotas de simulação global por cinco minutos a partir da quinta tentativa incorreta dentro da janela de cinco minutos. Durante o bloqueio, solicitações autenticadas também recebem `429` com `Retry-After`. O limite é compartilhado pela instância, é independente de cabeçalhos de IP e reinicia com o processo.

Se o processo sair com status 1, procure a linha `[Inicialização]` nos logs. `etapa=config` e `etapa=setup` indicam a variável a conferir. `etapa=bootstrap` registra a operação e um código seguro. Por exemplo, `connect` com `28P01` indica falha de autenticação, `insert_installation` com `42P01` indica tabela ausente no esquema acessível e `read_device` com `42501` indica falta de permissão na leitura com bloqueio. `23505` sinaliza conflito de unicidade durante a operação indicada. `BOOTSTRAP_DEVICE_CONFLICT` e `BOOTSTRAP_DEMO_CONFLICT` indicam que o registro encontrado não corresponde à instalação e à origem esperadas. `etapa=listen` com `EADDRINUSE` indica que a porta já está ocupada.

## 4. Configurar a Vercel

Importe o mesmo repositório pela **raiz**, selecione **Other** e configure `main` como Production Branch. O arquivo de configuração define build `node scripts/build-frontend.js` e saída estática `dist`. Em **Production**, defina **somente** `ECOFLOW_BACKEND_URL` com a origem HTTPS efetiva do Render, sem barra final. O build insere essa origem pública no cliente compartilhado das sete telas. Alterar a origem exige novo build. Para usar Preview, configure uma API de teste e uma origem de preview estável autorizada nessa API. [vercel.json](../vercel.json) · [Configuração de build da Vercel](https://vercel.com/docs/builds/configure-a-build)

Os pushes em `main` têm deploy automático desativado no `vercel.json`. Essa proteção também consta em `frontend/vercel.json` para projetos antigos cuja raiz na Vercel seja `frontend/`. Inicie a publicação manualmente quando houver autorização, usando a configuração da raiz do repositório. [Configuração Git da Vercel](https://vercel.com/docs/project-configuration/git-configuration)

Para conferir a montagem local, execute o build na raiz de um checkout limpo.

```powershell
$env:ECOFLOW_BACKEND_URL = 'https://api.example.invalid'
node scripts/build-frontend.js
Remove-Item Env:ECOFLOW_BACKEND_URL
```

O comando apenas gera os arquivos. A origem de exemplo é reservada para testes. Para desenvolver, continue usando Live Server com `frontend/` e o backend Docker ou Node local.

## 5. Operação e limites

- **Saúde.** O Render consulta `/healthz`, que passa a responder após o bootstrap e não acorda o banco. Para diagnóstico de ponta a ponta, `GET /api/health` consulta a instalação e retorna 503 se a persistência falhar. Evite sondar essa segunda rota continuamente.
- **Suspensão.** No Free, o Render pode suspender após 15 minutos sem tráfego de entrada. A primeira requisição pode levar cerca de um minuto. O frontend publicado admite até 90 segundos por requisição. O Neon Free suspende o compute após cinco minutos ociosos. Páginas abertas, tráfego WebSocket e telemetria podem manter os serviços ativos. Confira CU-horas, armazenamento e transferência no projeto. [Render Free](https://render.com/docs/free) · [Neon Free](https://neon.com/docs/introduction/plans) · [Suspensão do Neon](https://neon.com/docs/introduction/scale-to-zero)
- **Tarefas.** O backend usa o fuso da instalação. O clima roda a cada 15 minutos e as consultas independentes de previsão e irradiância rodam às 00h, 06h, 12h e 18h. O histórico roda à meia-noite com recuperação de lacunas em lotes curtos. Leituras do site consultam o PostgreSQL. O salvamento administrativo inicia a atualização extraordinária quando a fila permite. Entre lotes que precisam de rede, vale um intervalo mínimo de 15 segundos, além dos bloqueios do provedor. Ao sair de suspensão, o backend usa as janelas vigentes. `weather_regions` guarda cache, janelas, leases e retentativas, e `weather_provider_backoff` mantém o `Retry-After` por host. Mantenha uma instância para a simulação e as salas Socket.IO.
- **Orçamento de chamadas.** Em 24 horas com o serviço acordado, uma instalação faz até 96 chamadas curtas de clima, 4 de previsão, 4 de irradiância e 0–2 de recuperação histórica, antes de retentativas. São até 106 chamadas HTTP, contra cerca de 168 (144 de clima combinado e 24 de irradiância) com demanda contínua na versão anterior, mais eventuais buscas históricas. O descanso do Render, falhas e buscas explícitas de outras cidades mudam esses números. O provedor pode ponderar consultas extensas de forma diferente da contagem HTTP.
- **Consultas públicas.** Previsões personalizadas, buscas de cidade e geocodificação compartilham um teto de 48 tentativas externas por dia UTC, reservado atomicamente em `weather_request_counts`. A cota se aplica a tentativas de rede, inclusive falhas. Cache e deduplicação não gastam a cota. Uma região sem cache usa até três chamadas de meteorologia. Uma mudança somente de potência ou tarifa reaproveita a base compatível. Com as 104–106 consultas oficiais habituais, o teto público soma até 152–154 tentativas no dia antes de retentativas e atualizações administrativas oficiais.
- **Proteção e prioridades.** A entrada pública limita 45 solicitações por minuto por endereço de socket e 120 por instância, com até seis handlers públicos em execução. Um proxy pode agrupar visitantes no mesmo endereço. Cabeçalhos de IP enviados pelo cliente não aumentam o limite. A fila reserva espaço e prioridade para a instalação oficial. Uma consulta pública já em trânsito termina dentro do timeout do transporte. Consultas públicas não geram retentativas automáticas de rede e respeitam o `Retry-After` ativo do Open-Meteo. Cache e métricas usam as tabelas e permissões da migration 006.
- **Autorização da interface.** A edição oficial emite um token restrito ao `PUT /api/instalacoes`, com duração de cinco minutos. O token desaparece da memória da página ao sair. O servidor mantém o resumo criptográfico em memória até revogação, expiração ou reinício. A API aplica limite próprio à abertura da autorização e mantém a `ADMIN_API_KEY` existente para clientes administrativos. A configuração temporária do visitante usa apenas armazenamento de sessão no navegador.
- **Meteorologia.** Na volta do processo, o backend recupera os últimos dados regionais válidos do PostgreSQL. A interface identifica a idade e a API expõe `meteorologia.stale`, `meteorologia.fetchedAt` e os cabeçalhos `X-Weather-Stale` e `X-Weather-Fetched-At`. Os logs `open_meteo` e `weather_schedule` distinguem rede, tempo limite, HTTP do provedor, payload e persistência.
- **Volume de dados.** Uma simulação global ou um ESP32 enviando a cada três segundos pode gerar cerca de 28.800 medições por dia. A aplicação conserva o histórico e seus índices. Encerre a simulação global na seção restrita do painel. A 0,25 CU contínua, 30 dias consomem cerca de 180 CU-horas, acima das 100 CU-horas mensais do projeto Free. Planeje a coleta contínua considerando também armazenamento, tráfego e períodos sem cobertura. [Cotas do Neon](https://neon.com/docs/introduction/plans)
- **Clima.** Open-Meteo continua atendendo clima, geocodificação e irradiância. O endpoint aberto é de uso não comercial, com limite publicado de 10.000 chamadas por dia. As buscas por cidade também consomem a cota. Atribuição e indicação de dados antigos continuam visíveis. [Planos Open-Meteo](https://open-meteo.com/en/pricing)
- **ESP32.** Configure a URL HTTPS completa de ingestão do Render, terminada em `/api/dados`, em `BACKEND_URL`. Configure também a CA raiz em `API_ROOT_CA`, sincronização NTP e a chave de dispositivo em `firmware/config.h`. O timeout HTTP do firmware é de cinco segundos. Durante uma partida a frio pode haver amostras perdidas, pois o firmware atual não mantém fila durável de reenvio.

Após o primeiro deploy autorizado, confira `/healthz` e `/api/health`, abra as sete telas no domínio permitido e verifique o evento `atualizacao` da instalação no dashboard. Confira a previsão, a origem `real` e o estado sem medições até chegar telemetria. Ensaios de simulação global, manutenção oficial e ESP32 gravam dados e devem usar uma instalação destinada a testes. Para a suíte automatizada, configure `TEST_DATABASE_URL` com um PostgreSQL local isolado cujo nome termine em `_test`. [Testes locais](local-development.md#testes)

Para a atualização meteorológica, publique primeiro o backend após a migration e o grant. Valide `/api/clima`, `/api/previsao` e `/api/estimativas`, o timestamp dos snapshots e a recuperação após reinício. Em seguida, publique o frontend na Vercel. Se as chamadas externas voltarem a falhar, confira no Render o evento `open_meteo` correspondente antes de ajustar timeout, limites ou infraestrutura.

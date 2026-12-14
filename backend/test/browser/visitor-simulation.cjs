const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID, randomBytes } = require("node:crypto");
const { chromium } = require("playwright");
const { Pool } = require("pg");
const { migrate, assertLocalDatabase } = require("../../src/database/migrate");
const { createPostgresRepository } = require("../../src/repositories/postgres-repository");
const { createWeatherClient } = require("../../src/services/weather-client");
const { createEcoflowServer } = require("../../server");
const { readConfig } = require("../../config");
const { visitorWeatherPayload } = require("../fixtures/visitor-weather");
const root = path.resolve(__dirname, "../../../frontend");
const output = path.resolve(root, "../output/visitor-simulation");
const files = { ".html":"text/html; charset=utf-8", ".js":"text/javascript; charset=utf-8", ".css":"text/css; charset=utf-8",
  ".webp":"image/webp", ".svg":"image/svg+xml", ".woff2":"font/woff2" };
const staticServer = http.createServer(async (req,res) => {
  const name = path.resolve(root, "." + new URL(req.url, "http://127.0.0.1").pathname.replace(/^\/$/, "/index.html"));
  if (!name.startsWith(root + path.sep)) return res.writeHead(403).end();
  try { res.writeHead(200, {"Content-Type":files[path.extname(name)]}).end(await fs.readFile(name)); }
  catch { if (!res.headersSent) res.writeHead(404).end(); else res.end(); }
});
const bind = server => new Promise(resolve => server.listen(0,"127.0.0.1",() => resolve("http://127.0.0.1:" + server.address().port)));
const screenshot = (page,name) => page.screenshot({ fullPage:true, path:path.join(output, name+".png"), animations:"disabled" });

async function main() {
  await fs.mkdir(output,{recursive:true});
  const connectionString = process.env.TEST_DATABASE_URL;
  assertLocalDatabase(connectionString,{testOnly:true});
  const schema = "browser_"+randomUUID().replaceAll("-", "");
  const control = new Pool({connectionString});
  await control.query("CREATE SCHEMA " + schema);
  const pool = new Pool({connectionString, options:"-c search_path="+schema});
  let browser, runtime;
  try {
    await migrate(pool);
    const origin = await bind(staticServer);
    const admin = randomBytes(32).toString("hex"), simulation = randomUUID();
    const config = readConfig({ ADMIN_API_KEY:admin, DEVICE_API_KEY:randomBytes(32).toString("hex"),
      SIMULATION_PASSWORD:simulation, ALLOWED_ORIGINS:origin });
    const repository = createPostgresRepository(pool), calls = [];
    const transport = async raw => { calls.push(new URL(raw).hostname); return visitorWeatherPayload(raw); };

    const weatherClient = createWeatherClient({requestJson:transport,repository,
      logger:{info(){},error(){}}});
    runtime = createEcoflowServer({config,repository,weatherClient:{...weatherClient,getSolarHistory:undefined},logger:{error(){}}});
    await runtime.initialize();
    const api = await bind(runtime.server);
    await runtime.refreshMeteorology();
    const official = () => fetch(api + "/api/instalacoes").then(r=>r.json()).then(r=>r.data[0]);
    const before = await official();
    const failures = [], external = [], writes = [];
    assert.equal(before.performanceRatio,0.85);
    assert.equal(before.installedPowerW,2800);
    const persisted = async () => Promise.all(["measurements","maintenances","alerts","solar_estimates"].map(
      async table => (await pool.query("SELECT * FROM "+table+" ORDER BY 1")).rows));
    const originalRows = await persisted();
    browser = await chromium.launch({channel:"chrome"});
    async function visitor(colorScheme,width,height) {
      const context=await browser.newContext({colorScheme,viewport:{width,height},isMobile:width<500,hasTouch:width<500,
        locale:"pt-BR",timezoneId:"America/Sao_Paulo",reducedMotion:"reduce"});
      await context.addInitScript(base => { window.ECOFLOW_BACKEND=base; },api);
      context.on("request",r=>{ if(new URL(r.url()).hostname.endsWith("open-meteo.com")) external.push(r.url()); });
      context.on("request", r => {
        if (r.url().startsWith(api+"/api/") && !["GET","OPTIONS"].includes(r.method()))
          writes.push(new URL(r.url()).pathname);
      });
      const page=await context.newPage();
      page.on("pageerror",e=>failures.push(e.message));
      page.setDefaultTimeout(12000);
      return {context,page};
    }
    const a=await visitor("light",1440,1000), b=await visitor("dark",390,844);
    const settings=origin+"/configuracoes.html", dashboard=origin+"/index.html";
    await Promise.all([a.page.goto(settings),b.page.goto(settings)]);
    for(const {page} of [a,b]) {
      await page.locator("#installation-power").getByText("2,80 kWp").waitFor();
      assert.equal(await page.locator("#installation-access-status").innerText(),"Visitante");
      assert.equal(await page.locator("#visit-banner").isVisible(),false);
    }

    async function customize(page,city,count,power,tariff,investment) {
      const cityField=page.locator("#installation-city-search");
      await cityField.fill(city);
      await page.getByRole("button",{name:new RegExp(city+",")}).click();
      await page.locator('[name="panelCount"]').fill(String(count));
      await page.locator('[name="powerOption"]').selectOption("custom");
      await page.locator('[name="panelPowerWp"]').fill(String(power));
      await page.locator('[name="tariffPerKwh"]').fill(String(tariff));
      await page.locator('[name="investment"]').fill(String(investment));
      await page.getByRole("button",{name:"Aplicar configuração temporária"}).click();
      await page.locator("#visit-banner").getByText(/sessão temporária/).waitFor();
      assert.equal(await page.locator("#installation-auth").isVisible(),false);
      const settings=await page.evaluate(()=>JSON.parse(sessionStorage.getItem("ecoflow.visit.v1")));
      assert.equal(settings.settings.panelCount,count);
      assert.equal(settings.installedPowerW,count*power);
      assert.equal(await page.evaluate(()=>localStorage.getItem("ecoflow.visit.v1")),null);
    }
    await Promise.all([customize(a.page,"Canoas",10,560,1.2,16000),customize(b.page,"Recife",5,560,0.9,12000)]);
    async function load(page,city) {
      await page.goto(dashboard);
      await page.locator("#dash-city").getByText(new RegExp(city)).waitFor();
      await page.locator("#forecast-total").getByText(/^[0-9]/).waitFor();
      await page.locator("#data-source").getByText(/Paracambi/).waitFor();
    }
    await Promise.all([load(a.page,"Canoas"),load(b.page,"Recife")]);
    async function check(page,hour,watts) {
      await page.locator("#simulation-state").getByText(/Simulação temporária — somente nesta sessão/).waitFor();
      assert.ok((await page.locator("#simulation-state").innerText()).includes(hour));
      await page.locator("#m-pot").getByText(watts,{exact:true}).waitFor();
      assert.equal(await page.locator("#sim-auth-dialog").count(),0);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
      assert.equal(await page.evaluate(()=>/ecoflow\.(simulation|visit|maintenance)|Canoas|Recife/.test(JSON.stringify(localStorage))),false);
    }
    async function simulate(page,scenario,hour,watts) {
      await page.locator("#sim-toggle").click();
      const modal = page.locator("#simulation-dialog");
      const box = await modal.boundingBox();
      assert.ok(box.width <= 440 && box.x >= 0 && box.x + box.width <= page.viewportSize().width);
      if (page===a.page) assert.equal(box.width,440);
      await page.locator("#sim-hour").fill(hour);
      await modal.getByText(scenario,{exact:true}).click();
      await page.locator("#simulation-start").click();
      await check(page,hour,watts);
    }
    const count = calls.length;
    await Promise.all([simulate(a.page,"Ensolarado","12:00","5.600"),simulate(b.page,"Nublado","15:00","495")]);
    assert.equal(await a.page.locator("html").getAttribute("data-theme"),"light");
    assert.equal(await b.page.locator("html").getAttribute("data-theme"),"dark");
    await screenshot(a.page,"canoas-claro");
    await screenshot(b.page,"recife-escuro");
    await simulate(a.page,"Falha no painel","12:00","560");
    await simulate(a.page,"Nublado","09:30","1.111");
    await simulate(a.page,"Ensolarado","22:13","0");
    await simulate(a.page,"Ensolarado","12:00","5.600");
    await check(b.page,"15:00","495");
    assert.equal(calls.length,count);
    assert.equal(runtime.getMode(),"real");
    await Promise.all([a.page.reload(),b.page.reload()]);
    await Promise.all([check(a.page,"12:00","5.600"),check(b.page,"15:00","495")]);
    for (const path of ["geracao","previsao","economia","relatorios","configuracoes","paineis"]) {
      await a.page.goto(origin+"/"+path+".html");
      await a.page.locator(".visit-simulation").getByText(/Ensolarado.*12:00/).waitFor();
      await a.page.locator(".visit-location").getByText(/Canoas/).waitFor();
    }
    const panels = a.page;
    await panels.locator("#manut-desc").fill("Revisão de teste");
    await panels.locator("#manut-submit").click();
    await panels.reload();
    await panels.locator("#manut-list").getByText("Revisão de teste").waitFor();
    await panels.locator("#manut-list").getByText("Editar").click();
    await panels.locator("#manut-desc").fill("Revisada");
    await panels.locator("#manut-submit").click();
    await panels.locator("#manut-list").getByText("Revisada").waitFor();
    panels.once("dialog",dialog=>dialog.accept());
    await panels.locator("#manut-list").getByText("Excluir").click();
    await panels.locator("#manut-list").getByText(/Nenhuma/).waitFor();
    await panels.locator("#manut-scope").selectOption("official");
    await panels.locator("#manut-desc").fill("Somente em teste");
    await panels.locator("#manut-submit").click();
    await panels.getByLabel("Chave de administrador").waitFor();
    await panels.keyboard.press("Escape");
    await a.page.goto(origin+"/apresentacao.html");
    await a.page.getByRole("button",{name:"Montagem"}).click();
    await a.page.goto(dashboard);
    await check(a.page,"12:00","5.600");
    await a.page.locator("#sim-stop").click();
    await a.page.locator("#simulation-state").waitFor({state:"hidden"});
    await a.page.reload();
    await a.page.locator(".visit-location").getByText(/Canoas/).waitFor();
    assert.equal(await a.page.evaluate(()=>EcoFlowVisit.simulation()),null);
    await simulate(a.page,"Nublado","12:00","1.400");
    await a.page.goto(settings);
    await a.page.locator('[name="panelCount"]').fill("5");
    await a.page.getByRole("button",{name:"Aplicar configuração temporária"}).click();
    await a.page.locator("#installation-power").getByText("2,80 kWp").waitFor();
    await a.page.goto(dashboard);
    await check(a.page,"12:00","700");
    await a.page.goto(settings);
    await a.page.locator("#installation-restore").click();
    await a.page.reload();
    await a.page.locator("#installation-power").getByText("2,80 kWp").waitFor();
    assert.deepEqual(await a.page.evaluate(()=>[EcoFlowVisit.current(),EcoFlowVisit.simulation()]),[null,null]);
    await check(b.page,"15:00","495");
    await b.page.close();
    const fresh = await b.context.newPage();
    fresh.on("pageerror",e=>failures.push(e.message));
    await fresh.goto(dashboard);
    await fresh.locator("#dash-city").getByText(/Paracambi/).waitFor();
    await fresh.locator("#installed-power").getByText("2.800 W").waitFor();
    await fresh.locator("#model-ratio").getByText(/85/).waitFor();
    assert.deepEqual(await fresh.evaluate(()=>[EcoFlowVisit.current(),EcoFlowVisit.simulation()]),[null,null]);
    await simulate(fresh,"Ensolarado","12:00","2.800");
    await fresh.reload();
    await check(fresh,"12:00","2.800");
    await fresh.locator("#sim-stop").click();
    await fresh.locator("#simulation-state").waitFor({state:"hidden"});
    await fresh.getByText("Simulação global · acesso restrito").click();
    await fresh.locator("#sim-global").click();
    await fresh.locator('[data-sim-time="12:00"]').click();
    await fresh.locator("#simulation-dialog").getByText("Ensolarado",{exact:true}).click();
    await fresh.locator("#simulation-start").click();
    await fresh.getByLabel("Senha da simulação").waitFor();
    await fresh.keyboard.press("Escape");
    assert.equal(await fresh.evaluate(()=>EcoFlowVisit.simulation()),null);
    assert.deepEqual(await persisted(),originalRows);
    assert.deepEqual(await official(),before);
    assert.equal(runtime.getMode(),"real");
    assert.deepEqual([...new Set(writes)].sort(),["/api/estimativas/personalizadas","/api/simulacao/previa"]);
    assert.equal(calls.length,count);
    assert.deepEqual(external,[]);
    assert.deepEqual(failures,[]);
    console.log(JSON.stringify({ok:true,mode:runtime.getMode(),providerCallsBefore:count,providerCallsAfter:calls.length,
      browserErrors:failures,official:[before.name,before.installedPowerW,before.performanceRatio],previewRequests:writes.filter(s=>s.endsWith("previa")).length}));
  } finally {
    if(browser) await browser.close();
    if(runtime) await runtime.close(); else await pool.end();
    await new Promise(resolve=>staticServer.close(resolve));
    await control.query("DROP SCHEMA "+schema+" CASCADE");
    await control.end();
  }
}
main().catch(e=>{console.error(e.stack);process.exitCode=1;});

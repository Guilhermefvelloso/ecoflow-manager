const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const series = require(path.join(__dirname, "../../frontend/simulation-series.js"));
const { integrate } = require("../src/services/solar");

const HOUR = 3600000;
const date = "2026-12-17", timezone = "America/Sao_Paulo";
// Previsão horária sintética no formato de /api/estimativas: geração de 06:00 a 19:00 local (UTC-3).
const hourlyForecast = Array.from({ length: 24 }, (_, hour) => {
  const end = Date.parse(date + "T03:00:00Z") + (hour + 1) * HOUR;
  const local = hour + 1;
  return { endAt: new Date(end).toISOString(), powerW: local >= 7 && local <= 19 ? 900 * Math.sin(Math.PI * (local - 6.5) / 13) : 0 };
});
function day(overrides = {}) {
  return series.buildSimulatedDay({ date, timezone, installedPowerW: 3920, panelCount: 7, panelPowerWp: 560,
    performanceRatio: 0.85, scenario: "ceu_limpo", time: "18:00", hourlyForecast, latitude: -29.9178, longitude: -51.1839, ...overrides });
}
const ratioAt = (a, b, time) => b.samples.find(s => s.time === time).powerW / a.samples.find(s => s.time === time).powerW;

test("mesma configuração, cenário e horário geram a mesma série; mudar a semente muda a série", () => {
  for (const scenario of series.SCENARIOS) assert.deepEqual(day({ scenario }), day({ scenario }));
  assert.notDeepEqual(day().samples.map(s => s.powerW), day({ latitude: -8.05 }).samples.map(s => s.powerW));
  assert.notDeepEqual(day().samples.map(s => s.powerW), day({ date: "2026-12-18" }).samples.map(s => s.powerW));
  // Avançar o horário só acrescenta amostras: o passado da série não muda.
  const short = day({ time: "11:00" }), long = day({ time: "15:00" });
  assert.deepEqual(long.samples.slice(0, short.samples.length), short.samples);
});

test("amostras a cada cinco minutos de 00:00 até o horário, com origem simulada", () => {
  const result = day({ time: "09:33" });
  assert.equal(result.samples[0].time, "00:00");
  assert.equal(result.samples.at(-1).time, "09:33");
  assert.equal(result.samples.length, 9 * 12 + 7 + 1);
  for (let i = 1; i < result.samples.length - 1; i++) {
    assert.equal(Date.parse(result.samples[i].timestamp) - Date.parse(result.samples[i - 1].timestamp), 5 * 60000);
  }
  assert.equal(result.samples.every(s => s.source === "simulated"), true);
  assert.equal(result.samples[0].timestamp, "2026-12-17T03:00:00.000Z");
});

test("potência nunca passa da nominal e o pico de céu limpo fica perto de nominal × desempenho", () => {
  const clear = day();
  assert.ok(clear.samples.every(s => s.powerW <= 3920));
  assert.ok(clear.summary.peakW >= 3920 * 0.85 * 0.95 && clear.summary.peakW <= 3920 * 0.85 * 1.03, String(clear.summary.peakW));
  // Desempenho 100% encosta no limite do inversor sem ultrapassá-lo.
  const clipped = day({ performanceRatio: 1 });
  assert.ok(clipped.samples.every(s => s.powerW <= 3920));
  assert.ok(clipped.samples.some(s => s.powerW === 3920));
  // A curva é um sino: sobe até o pico e desce depois dele.
  const powers = clear.samples.map(s => s.powerW), peak = powers.indexOf(Math.max(...powers));
  assert.ok(powers[peak - 24] < powers[peak] && powers[peak + 24] < powers[peak]);
});

test("janela solar vem da previsão horária; sem previsão usa 06h-18h e indica a origem", () => {
  const forecast = day({ time: "23:00" });
  assert.deepEqual(forecast.summary.window, { start: "06:00", end: "19:00", source: "forecast" });
  const before = forecast.samples.filter(s => s.time < "06:00"), after = forecast.samples.filter(s => s.time >= "19:00");
  assert.ok(before.length && after.length);
  // Zero fora da janela é medição válida, não ausência.
  assert.equal([...before, ...after].every(s => s.powerW === 0 && s.currentA === 0), true);
  for (const missing of [undefined, [], [{ endAt: "inválido", powerW: 10 }]]) {
    const fallback = day({ hourlyForecast: missing });
    assert.deepEqual(fallback.summary.window, { start: "06:00", end: "18:00", source: "default" });
    assert.equal(fallback.samples.find(s => s.time === "05:55").powerW, 0);
    assert.ok(fallback.samples.find(s => s.time === "12:00").powerW > 0);
  }
});

test("nublado fica entre 25% e 45% do céu limpo, com oscilação e quedas bruscas", () => {
  const clear = day(), cloudy = day({ scenario: "nublado" });
  const ratios = clear.samples.map((s, i) => s.powerW > 50 ? cloudy.samples[i].powerW / s.powerW : null).filter(r => r !== null);
  assert.ok(ratios.length > 100);
  assert.ok(ratios.every(r => r >= 0.25 - 0.03 && r <= 0.45 + 0.03), `${Math.min(...ratios)} ${Math.max(...ratios)}`);
  assert.ok(Math.max(...ratios) - Math.min(...ratios) > 0.1, "deve oscilar");
  const jumps = ratios.slice(1).map((r, i) => Math.abs(r - ratios[i]));
  assert.ok(jumps.some(jump => jump > 0.06), "deve ter quedas bruscas de nuvens");
  assert.ok(cloudy.summary.energyKWh < clear.summary.energyKWh * 0.46 && cloudy.summary.energyKWh > clear.summary.energyKWh * 0.24);
});

test("falha mantém geração normal até o início, cai para cerca de 10% e gera alerta local", () => {
  const clear = day({ time: "15:00" }), fault = day({ scenario: "falha_painel", time: "15:00" });
  const start = fault.summary.fault;
  assert.match(start.time, /^1[01]:[0-5][05]$/);
  assert.ok(start.time >= "10:30" && start.time <= "11:30");
  const before = fault.samples.filter(s => s.time < start.time && s.powerW > 0);
  const after = fault.samples.filter(s => s.time >= start.time);
  assert.ok(before.length > 20 && after.length > 20);
  for (const sample of before) {
    const reference = clear.samples.find(s => s.time === sample.time).powerW;
    assert.ok(Math.abs(sample.powerW - reference) <= reference * 0.03 + 0.2, sample.time);
  }
  for (const sample of after.filter(s => s.time <= "14:00")) assert.ok(Math.abs(ratioAt(clear, fault, sample.time) - 0.1) < 0.012, sample.time);
  assert.deepEqual(fault.summary.alerts, [{ tipo: "erro", msg: "Falha simulada: queda abrupta de geração às " + start.time,
    timestamp: start.timestamp, origem: "simulated" }]);
  assert.equal(after.every(s => s.panels.every(p => p.status === "erro")), true);
  assert.deepEqual(clear.summary.alerts, []);
  // Horário anterior ao intervalo preferido antecipa a falha para dentro do período simulado.
  const early = day({ scenario: "falha_painel", time: "09:00" });
  assert.equal(early.summary.fault.time, "08:30");
  // Sem sol antes do horário escolhido, não há queda nem alerta.
  const night = day({ scenario: "falha_painel", time: "05:00" });
  assert.equal(night.summary.fault, null);
  assert.deepEqual(night.summary.alerts, []);
});

test("painéis somam exatamente o total e variam no máximo 3% entre si", () => {
  const result = day({ scenario: "nublado" });
  for (const sample of result.samples) {
    assert.equal(sample.panels.length, 7);
    assert.equal(Math.round(sample.panels.reduce((sum, p) => sum + p.powerW, 0) * 10), Math.round(sample.powerW * 10));
  }
  const noon = result.samples.find(s => s.time === "12:00").panels.map(p => p.powerW);
  const mean = noon.reduce((a, b) => a + b, 0) / noon.length;
  assert.ok(noon.every(value => Math.abs(value / mean - 1) <= 0.0301 * 2));
  assert.ok(new Set(noon).size > 1);
  assert.equal(day({ panelCount: null }).samples[0].panels, undefined);
  assert.equal(day({ panelCount: series.MAX_PANELS + 1 }).summary.panelsIncluded, false);
});

test("tensão, corrente e temperatura seguem as regras físicas da série", () => {
  const result = day({ airTemperature: { min: 20, max: 30 } });
  for (const s of result.samples) {
    assert.ok(s.voltageV >= 220 * 0.985 - 0.05 && s.voltageV <= 220 * 1.015 + 0.05);
    assert.ok(Math.abs(s.currentA - s.powerW / s.voltageV) <= 0.005);
  }
  assert.equal(result.summary.temperatureSource, "forecast");
  const night = result.samples.find(s => s.time === "03:00");
  assert.equal(night.temperatureC, 20);
  const noon = result.samples.find(s => s.time === "12:00");
  assert.ok(noon.temperatureC > 40, String(noon.temperatureC));
  const fallback = day();
  assert.equal(fallback.summary.temperatureSource, "default");
  assert.equal(fallback.samples.find(s => s.time === "03:00").temperatureC, 25);
});

test("clima atual serve de base da temperatura quando não há previsão diária; a previsão tem prioridade e valores inválidos voltam a 25 °C", () => {
  const current = day({ currentAirC: 31 });
  assert.equal(current.summary.temperatureSource, "current");
  // Madrugada sem geração: a temperatura do painel é exatamente a do ar informada.
  assert.equal(current.samples.find(s => s.time === "03:00").temperatureC, 31);
  assert.ok(current.samples.find(s => s.time === "12:00").temperatureC > 31 + 10);
  // A temperatura não altera a potência: só a coluna temperatureC muda.
  assert.deepEqual(current.samples.map(s => s.powerW), day().samples.map(s => s.powerW));
  assert.equal(day({ currentAirC: 31, airTemperature: { min: 20, max: 30 } }).summary.temperatureSource, "forecast");
  assert.equal(day({ currentAirC: -4.5 }).samples.find(s => s.time === "03:00").temperatureC, -4.5);
  for (const invalid of [null, undefined, NaN, Infinity, "31", 120, -90]) {
    const result = day({ currentAirC: invalid });
    assert.equal(result.summary.temperatureSource, "default", String(invalid));
    assert.equal(result.samples.find(s => s.time === "03:00").temperatureC, 25);
  }
});

test("energia usa a mesma integração trapezoidal do backend e a previsão acumulada até o horário", () => {
  const result = day({ time: "16:20" });
  const backend = integrate(result.samples.map(s => ({ measuredAt: s.timestamp, powerW: s.powerW })), -Infinity, Infinity);
  assert.ok(Math.abs(backend.kWh - result.summary.energyKWh) < 1e-9);
  assert.equal(backend.seconds, result.summary.coverageSeconds);
  const total = hourlyForecast.reduce((sum, row) => sum + row.powerW / 1000, 0);
  assert.ok(Math.abs(series.forecastEnergyUntil({ hourlyForecast, date, timezone, time: "23:59" }) - total) < 0.02);
  const half = series.forecastEnergyUntil({ hourlyForecast, date, timezone, time: "12:30" });
  const expected = hourlyForecast.slice(0, 12).reduce((sum, row) => sum + row.powerW / 1000, 0) + hourlyForecast[12].powerW / 1000 / 2;
  assert.ok(Math.abs(half - expected) < 1e-9);
  assert.equal(series.forecastEnergyUntil({ hourlyForecast: [], date, timezone, time: "12:00" }), null);
});

test("entradas inválidas são recusadas", () => {
  for (const overrides of [{ scenario: "constructor" }, { time: "24:00" }, { installedPowerW: 0 }, { date: "2026-02-31" },
    { performanceRatio: 1.2 }, { timezone: "Lua/Base" }, { latitude: NaN }]) {
    assert.throws(() => day(overrides));
  }
});

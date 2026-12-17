/* Série simulada do visitante: função pura, sem DOM e sem rede.
   Carregada pelo navegador (window.EcoFlowSimulation) e pelos testes em Node (module.exports). */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.EcoFlowSimulation = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";
  const MINUTE = 60000, HOUR = 60 * MINUTE;
  const STEP_MINUTES = 5;
  // Mesmo limite de lacuna da integração do backend (solar.integrate).
  const MAX_SAMPLE_GAP = 5 * MINUTE;
  const MAX_PANELS = 200;
  const DEFAULT_WINDOW = Object.freeze({ start: 6 * 60, end: 18 * 60 });
  const DEFAULT_AIR_C = 25;
  // Faixa plausível para a temperatura do ar informada pelo clima atual.
  const AIR_LIMITS = Object.freeze({ min: -60, max: 60 });
  const SCENARIOS = Object.freeze(["ceu_limpo", "nublado", "falha_painel"]);

  // FNV-1a de 32 bits e mulberry32: reprodutíveis em qualquer navegador e no Node.
  function hash(text) {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
  }
  function generator(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  // Oscilação lenta em [-1, 1], função apenas do minuto do dia: amostras anteriores não
  // mudam quando o horário escolhido avança.
  function slowWave(random, minPeriod, maxPeriod) {
    const terms = [0, 1, 2].map(() => ({
      period: minPeriod + random() * (maxPeriod - minPeriod), phase: random() * 2 * Math.PI, weight: 0.5 + random(),
    }));
    const total = terms.reduce((sum, term) => sum + term.weight, 0);
    return minute => terms.reduce((sum, term) =>
      sum + term.weight * Math.sin(2 * Math.PI * minute / term.period + term.phase), 0) / total;
  }

  const formatters = new Map();
  function partsOf(timezone, timestamp) {
    let format = formatters.get(timezone);
    if (!format) {
      format = new Intl.DateTimeFormat("en-US", { timeZone: timezone, hourCycle: "h23", year: "numeric", month: "2-digit",
        day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
      formatters.set(timezone, format);
    }
    const parts = {};
    for (const part of format.formatToParts(timestamp)) parts[part.type] = part.value;
    return parts;
  }
  function offset(timezone, timestamp) {
    const p = partsOf(timezone, timestamp);
    const local = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
    return local - Math.floor(timestamp / 1000) * 1000;
  }
  // Instante UTC de um horário civil da instalação; refinado duas vezes para atravessar mudanças de offset.
  function localToUtc(date, minutes, timezone) {
    const [year, month, day] = date.split("-").map(Number);
    const guess = Date.UTC(year, month - 1, day, 0, minutes);
    const first = guess - offset(timezone, guess);
    return guess - offset(timezone, first);
  }
  function localClock(timestamp, timezone) {
    const p = partsOf(timezone, timestamp);
    return String(+p.hour % 24).padStart(2, "0") + ":" + p.minute;
  }
  function localDate(timestamp, timezone) {
    const p = partsOf(timezone, timestamp);
    return p.year + "-" + p.month + "-" + p.day;
  }
  const nextDate = date => new Date(Date.parse(date + "T00:00:00Z") + 24 * HOUR).toISOString().slice(0, 10);
  const minutesOf = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  const clockOf = minutes => String(Math.floor(minutes / 60)).padStart(2, "0") + ":" + String(minutes % 60).padStart(2, "0");

  // Cada linha do Open-Meteo é a média da hora que termina em endAt.
  function hourlyRows(hourlyForecast, date, timezone) {
    if (!Array.isArray(hourlyForecast)) return [];
    const from = localToUtc(date, 0, timezone), to = localToUtc(nextDate(date), 0, timezone);
    return hourlyForecast.map(row => ({ end: Date.parse(row?.endAt), powerW: row?.powerW }))
      .filter(row => Number.isFinite(row.end) && Number.isFinite(row.powerW) && row.powerW >= 0 && row.end - HOUR >= from && row.end <= to)
      .sort((a, b) => a.end - b.end);
  }

  function solarWindow(hourlyForecast, date, timezone) {
    const positive = hourlyRows(hourlyForecast, date, timezone).filter(row => row.powerW > 0);
    const midnight = localToUtc(date, 0, timezone);
    if (positive.length) {
      const start = Math.round((positive[0].end - HOUR - midnight) / MINUTE);
      const end = Math.round((positive.at(-1).end - midnight) / MINUTE);
      if (end > start) return { start, end, source: "forecast" };
    }
    return { ...DEFAULT_WINDOW, source: "default" };
  }

  // Energia prevista do início do dia até o horário escolhido, com a hora corrente proporcional.
  function forecastEnergyUntil({ hourlyForecast, date, timezone, time }) {
    const rows = hourlyRows(hourlyForecast, date, timezone);
    if (!rows.length) return null;
    const limit = localToUtc(date, minutesOf(time), timezone);
    let kWh = 0;
    for (const row of rows) {
      const start = row.end - HOUR;
      if (start >= limit) break;
      kWh += row.powerW / 1000 * (Math.min(row.end, limit) - start) / HOUR;
    }
    return kWh;
  }

  // Mesma integração trapezoidal do backend: lacunas acima de cinco minutos não contam.
  function integrate(samples, from = -Infinity, to = Infinity) {
    let kWh = null, seconds = 0;
    for (let i = 1; i < samples.length; i++) {
      const a = samples[i - 1], b = samples[i];
      const start = Date.parse(a.timestamp), end = Date.parse(b.timestamp), gap = end - start;
      const left = Math.max(from, start), right = Math.min(to, end);
      if (gap <= 0 || gap > MAX_SAMPLE_GAP || right <= left) continue;
      const at = instant => a.powerW + (b.powerW - a.powerW) * (instant - start) / gap;
      kWh = (kWh ?? 0) + (at(left) + at(right)) / 2 * (right - left) / HOUR / 1000;
      seconds += (right - left) / 1000;
    }
    return { kWh, seconds };
  }

  function validate(input) {
    const { date, timezone, installedPowerW, performanceRatio, scenario, time, latitude, longitude } = input || {};
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(date + "T00:00:00Z").toISOString().slice(0, 10) !== date) {
      throw new Error("Data inválida.");
    }
    new Intl.DateTimeFormat("pt-BR", { timeZone: timezone });
    if (!Number.isFinite(installedPowerW) || installedPowerW <= 0) throw new Error("Potência instalada inválida.");
    if (!Number.isFinite(performanceRatio) || performanceRatio <= 0 || performanceRatio > 1) throw new Error("Desempenho inválido.");
    if (!SCENARIOS.includes(scenario)) throw new Error("Cenário inválido.");
    if (typeof time !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error("Horário inválido.");
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) throw new Error("Coordenadas inválidas.");
  }

  // Divide a potência em décimos de watt para que a soma dos painéis seja exatamente o total.
  function splitPanels(totalTenths, weights) {
    const sum = weights.reduce((a, b) => a + b, 0);
    const raw = weights.map(weight => totalTenths * weight / sum);
    const parts = raw.map(Math.floor);
    let rest = totalTenths - parts.reduce((a, b) => a + b, 0);
    const order = raw.map((value, index) => [value - parts[index], index]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
    for (let i = 0; rest > 0; i = (i + 1) % order.length, rest--) parts[order[i][1]]++;
    return parts;
  }

  function airTemperature(input) {
    const range = input.airTemperature;
    if (Number.isFinite(range?.min) && Number.isFinite(range?.max) && range.max >= range.min) {
      // Mínima às 03:00 e máxima às 15:00.
      return { source: "forecast", at: minute => range.min + (range.max - range.min) * (1 + Math.cos(2 * Math.PI * (minute - 900) / 1440)) / 2 };
    }
    // Sem previsão diária, o clima atual já carregado serve de base constante do dia.
    const current = input.currentAirC;
    if (Number.isFinite(current) && current >= AIR_LIMITS.min && current <= AIR_LIMITS.max) return { source: "current", at: () => current };
    return { source: "default", at: () => DEFAULT_AIR_C };
  }

  function buildSimulatedDay(input) {
    validate(input);
    const { date, timezone, installedPowerW, performanceRatio, scenario, time, hourlyForecast, latitude, longitude } = input;
    const panelCount = Number.isInteger(input.panelCount) && input.panelCount > 0 ? input.panelCount : null;
    const seedText = [date, latitude.toFixed(4), longitude.toFixed(4)].join("|");
    const random = generator(hash(seedText + "|" + scenario));
    const sun = solarWindow(hourlyForecast, date, timezone);
    const span = sun.end - sun.start;
    const clearNoise = slowWave(random, 35, 140);
    const voltageWave = slowWave(random, 90, 300);
    const cloudWave = slowWave(random, 25, 95);
    // Nuvens passando: quedas bruscas fixadas para o dia inteiro, independentes do horário escolhido.
    const drops = Array.from({ length: 7 + Math.floor(random() * 5) }, () => {
      const start = sun.start + random() * span;
      return { start, end: start + 10 + random() * 25, level: 0.25 + random() * 0.04 };
    });
    let faultMinute = null;
    if (scenario === "falha_painel") {
      const preferred = 630 + STEP_MINUTES * Math.floor(random() * 13);
      const limit = minutesOf(time);
      faultMinute = preferred <= limit ? preferred : Math.floor((limit - 30) / STEP_MINUTES) * STEP_MINUTES;
      // A falha só é perceptível com geração: sem sol antes do horário escolhido, não há queda nem alerta.
      if (faultMinute < sun.start + 30 || faultMinute >= sun.end) faultMinute = null;
    }
    const panelRandom = generator(hash(seedText + "|paineis"));
    const panels = panelCount && panelCount <= MAX_PANELS
      ? Array.from({ length: panelCount }, () => 1 + 0.03 * (2 * panelRandom() - 1)) : null;
    const air = airTemperature(input);

    function clearSky(minute) {
      if (minute <= sun.start || minute >= sun.end) return 0;
      const shape = Math.sin(Math.PI * (minute - sun.start) / span) ** 1.3;
      return installedPowerW * performanceRatio * shape * (1 + 0.02 * clearNoise(minute));
    }
    function factor(minute) {
      if (scenario === "nublado") {
        let value = 0.385 + 0.065 * cloudWave(minute);
        for (const drop of drops) if (minute >= drop.start && minute < drop.end) value = Math.min(value, drop.level);
        return Math.min(0.45, Math.max(0.25, value));
      }
      if (faultMinute !== null && minute >= faultMinute) return 0.1 * (1 + 0.01 * clearNoise(minute + 17));
      return 1;
    }

    const limit = minutesOf(time);
    const minutes = [];
    for (let minute = 0; minute <= limit; minute += STEP_MINUTES) minutes.push(minute);
    if (minutes.at(-1) !== limit) minutes.push(limit);
    const samples = [];
    let previous = -Infinity;
    for (const minute of minutes) {
      const instant = localToUtc(date, minute, timezone);
      if (instant <= previous) continue;
      previous = instant;
      // Limite do inversor: a série nunca passa da potência nominal.
      const power = Math.min(installedPowerW, Math.max(0, clearSky(minute) * factor(minute)));
      const tenths = Math.round(power * 10);
      const powerW = tenths / 10;
      const voltageV = Math.round(220 * (1 + 0.015 * voltageWave(minute)) * 10) / 10;
      const sample = {
        timestamp: new Date(instant).toISOString(), time: localClock(instant, timezone), powerW, voltageV,
        currentA: Math.round(powerW / voltageV * 100) / 100,
        temperatureC: Math.round((air.at(minute) + 28 * powerW / installedPowerW) * 10) / 10,
        source: "simulated",
      };
      if (panels) {
        const failed = faultMinute !== null && minute >= faultMinute;
        sample.panels = splitPanels(tenths, panels).map((value, index) => ({ id: "P" + (index + 1), powerW: value / 10, status: failed ? "erro" : "ok" }));
      }
      samples.push(sample);
    }

    const energy = integrate(samples);
    const peak = samples.reduce((best, sample) => sample.powerW > best.powerW ? sample : best, samples[0]);
    const fault = faultMinute === null ? null : { time: clockOf(faultMinute), timestamp: new Date(localToUtc(date, faultMinute, timezone)).toISOString() };
    const alerts = fault ? [{ tipo: "erro", msg: "Falha simulada: queda abrupta de geração às " + fault.time, timestamp: fault.timestamp, origem: "simulated" }] : [];
    return {
      source: "simulated", date, timezone, scenario, time, installedPowerW, samples,
      summary: {
        energyKWh: energy.kWh ?? 0, coverageSeconds: energy.seconds,
        peakW: peak.powerW, peakAt: peak.powerW > 0 ? peak.timestamp : null, peakTime: peak.powerW > 0 ? peak.time : null,
        window: { start: clockOf(sun.start), end: clockOf(sun.end), source: sun.source },
        temperatureSource: air.source, fault, alerts,
        panelCount, panelsIncluded: Boolean(panels),
      },
    };
  }

  return Object.freeze({ buildSimulatedDay, integrate, forecastEnergyUntil, solarWindow, localToUtc, localDate, SCENARIOS, MAX_PANELS });
});

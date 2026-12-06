const HOUR = 3600000;
const DAY = HOUR * 24;
const MAX_SAMPLE_GAP = 5 * 60000;

function model(site) {
  const tilted = site.tiltDeg != null && site.azimuthDeg != null;
  return {
    provider: "Open-Meteo", version: 1, source: "estimated",
    installedPowerW: site.installedPowerW, ratio: site.performanceRatio ?? 0.85,
    tilt: tilted ? site.tiltDeg : null, azimuth: tilted ? site.azimuthDeg : null,
    radiation: tilted ? "global_tilted_irradiance" : "shortwave_radiation",
    latitude: site.latitude, longitude: site.longitude,
  };
}

function calculate(data, assumptions, now = Date.now()) {
  const times = data.hourly?.time;
  const radiation = data.hourly?.[assumptions.radiation];
  if (!Array.isArray(times) || !times.length || !Array.isArray(radiation) || times.length !== radiation.length ||
      data.hourly_units?.[assumptions.radiation] !== "W/m²") throw new Error("Resposta solar inválida");
  const rows = [];
  const generatedAt = new Date(now).toISOString();
  for (const [index, timestamp] of times.entries()) {
    const end = timestamp * 1000;
    const value = radiation[index];
    const step = index ? timestamp - times[index - 1] : 3600;
    if (!Number.isSafeInteger(timestamp) || step <= 0 || step % 3600 !== 0) {
      throw new Error("Intervalo solar inválido");
    }
    // Uma amostra inválida deixa a hora sem cobertura e não gera linha para o upsert.
    if (!Number.isFinite(value) || value < 0) continue;
    rows.push({
      endAt: new Date(end).toISOString(), kind: end <= now ? "historical" : "forecast", generatedAt,
      powerW: assumptions.installedPowerW * value / 1000 * assumptions.ratio, irradiance: value, assumptions,
    });
  }
  return rows;
}

const plusDays = (date, n) => new Date(Date.parse(date + "T00:00:00Z") + n * DAY).toISOString().slice(0, 10);

function bounds(zone, now = Date.now()) {
  const format = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
  const day = timestamp => format.format(timestamp);
  // Busca a primeira ocorrência da data civil, inclusive quando o offset muda à meia-noite.
  function first(date) {
    const center = Date.parse(date + "T00:00:00Z");
    let lo = center - DAY, hi = center + DAY;
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (day(mid) < date) lo = mid;
      else hi = mid;
    }
    return hi;
  }
  const today = day(now);
  return { day, first, today, month: today.slice(0, 7) + "-01" };
}

function accumulate(map, key, ms, powerW) {
  if (!ms) return;
  const total = map.get(key) || { ms: 0, kWh: 0 };
  total.ms += ms;
  total.kWh += powerW * ms / HOUR / 1000;
  map.set(key, total);
}

function summarize(rows, site, now = Date.now()) {
  const { day, first, today, month } = bounds(site.timezone, now);
  const daily = new Map(), monthly = new Map(), hours = [];
  let current = null;
  for (const row of rows) {
    const end = Date.parse(row.endAt), start = end - HOUR;
    const from = day(start), to = day(end - 1);
    if (start <= now && end > now) current = row;
    if (from === today) hours.push({ ...row, energyKWh: row.powerW / 1000 });
    // O Open-Meteo informa a média na hora que termina no timestamp.
    const boundary = from === to ? end : first(to);
    for (const [date, duration] of [[from, boundary - start], [to, end - boundary]]) {
      accumulate(daily, date, duration, row.powerW);
      if (row.kind === "historical") accumulate(monthly, date.slice(0, 7), duration, row.powerW);
    }
  }
  const complete = (value, from, to) => value?.ms === first(to) - first(from) ? value.kWh : null;
  const days = Array.from({ length: 8 }, (_, i) => {
    const date = plusDays(today, i);
    const energyKWh = complete(daily.get(date), date, plusDays(date, 1));
    return { date, energyKWh, savings: energyKWh === null ? null : energyKWh * site.tariffPerKwh };
  });
  const previousMonth = plusDays(month, -1).slice(0, 7);
  return {
    source: "estimated", timezone: site.timezone, tariffPerKwh: site.tariffPerKwh, investment: site.investment, current, days, hours, previousMonth,
    monthlyKWh: complete(monthly.get(previousMonth), previousMonth + "-01", month), assumptions: model(site),
  };
}

// As amostras chegam ordenadas por instante e já filtradas por instalação, origem e dispositivo.
function integrate(rows, from, to) {
  let kWh = null, seconds = 0;
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1], b = rows[i];
    const start = Date.parse(a.measuredAt), end = Date.parse(b.measuredAt), gap = end - start;
    const left = Math.max(from, start), right = Math.min(to, end);
    if (gap <= 0 || gap > MAX_SAMPLE_GAP || right <= left) continue;
    const at = timestamp => a.powerW + (b.powerW - a.powerW) * (timestamp - start) / gap;
    kWh = (kWh ?? 0) + (at(left) + at(right)) / 2 * (right - left) / HOUR / 1000;
    seconds += (right - left) / 1000;
  }
  return { kWh, seconds };
}

module.exports = { integrate, HOUR, model, calculate, bounds, summarize };

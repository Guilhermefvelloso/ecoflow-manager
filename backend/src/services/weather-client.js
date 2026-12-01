const https = require("node:https");

const REQUEST_TIMEOUT_MS = 8000;
const MAX_RESPONSE_BYTES = 1024 * 1024;
const DAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

class WeatherServiceError extends Error {
  constructor(statusCode) {
    const messages = {
      404: "Cidade não encontrada",
      502: "Não foi possível consultar o serviço de clima",
      504: "O serviço de clima demorou para responder",
    };
    super(messages[statusCode]);
    this.name = "WeatherServiceError";
    this.statusCode = statusCode;
  }
}

function requestJson(url) {
  return new Promise((resolve, reject) => {
    let request;
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      request?.destroy();
      reject(error);
    };
    const timer = setTimeout(() => fail(new WeatherServiceError(504)), REQUEST_TIMEOUT_MS);

    try {
      request = https.get(url, (response) => {
        response.on("error", () => fail(new WeatherServiceError(502)));
        response.on("aborted", () => fail(new WeatherServiceError(502)));
        if (!Number.isInteger(response.statusCode) || response.statusCode < 200 || response.statusCode >= 300) {
          response.resume();
          const error = new WeatherServiceError(502);
          if (response.statusCode === 429) {
            const seconds = Number(response.headers?.["retry-after"]);
            error.retryAfter = seconds > 0 ? Math.min(3600, Math.ceil(seconds)) : 60;
          }
          fail(error);
          return;
        }

        let bytes = 0;
        const chunks = [];
        response.on("data", (chunk) => {
          if (settled) return;
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          bytes += buffer.length;
          if (bytes > MAX_RESPONSE_BYTES) {
            fail(new WeatherServiceError(502));
            return;
          }
          chunks.push(buffer);
        });
        response.on("end", () => {
          if (settled) return;
          try {
            const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            settled = true;
            clearTimeout(timer);
            resolve(data);
          } catch {
            fail(new WeatherServiceError(502));
          }
        });
      });
      request.on("error", () => fail(new WeatherServiceError(502)));
    } catch {
      fail(new WeatherServiceError(502));
    }
  });
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNumber(value, min = -Infinity, max = Infinity) {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

function isText(value) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 160
    && !/[\u0000-\u001f\u007f]/.test(value);
}

function validCoordinates(lat, lon) {
  return isNumber(lat, -90, 90) && isNumber(lon, -180, 180);
}

function weatherCode(value) {
  return Number.isInteger(value) && value >= 0 && value <= 99;
}

function parseDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
}

function wmoDescricao(code, nuvens) {
  if (code === 0) return { descricao: "Céu limpo", icone: "01d" };
  if (code <= 2) return { descricao: "Parcialmente nublado", icone: "02d" };
  if (code === 3) return { descricao: "Nublado", icone: "04d" };
  if (code <= 49) return { descricao: "Névoa", icone: "50d" };
  if (code <= 59) return { descricao: "Garoa", icone: "09d" };
  if (code <= 69) return { descricao: "Chuva", icone: "10d" };
  if (code <= 79) return { descricao: "Neve", icone: "13d" };
  if (code <= 84) return { descricao: "Pancadas de chuva", icone: "09d" };
  if (code <= 99) return { descricao: "Tempestade", icone: "11d" };
  return { descricao: nuvens > 50 ? "Nublado" : "Parcialmente nublado", icone: "03d" };
}

function fatorDeNuvens(nuvens) {
  if (nuvens > 80) return 0.25;
  if (nuvens > 60) return 0.50;
  if (nuvens > 40) return 0.70;
  if (nuvens > 20) return 0.85;
  return 1.0;
}

function validateWeather(data) {
  if (!isObject(data) || !isObject(data.current) || !isObject(data.daily)) {
    throw new WeatherServiceError(502);
  }
  const c = data.current;
  const d = data.daily;
  if (!isNumber(c.temperature_2m) || !isNumber(c.relative_humidity_2m, 0, 100)
    || !isNumber(c.wind_speed_10m, 0) || !isNumber(c.cloud_cover, 0, 100)
    || !weatherCode(c.weather_code)) {
    throw new WeatherServiceError(502);
  }
  const fields = ["time", "temperature_2m_max", "temperature_2m_min", "weather_code",
    "cloud_cover_mean", "precipitation_sum"];
  if (fields.some((field) => !Array.isArray(d[field]) || d[field].length !== 8)) {
    throw new WeatherServiceError(502);
  }
  const dates = d.time.map(parseDate);
  for (let i = 0; i < 8; i++) {
    if (!dates[i] || (i > 0 && dates[i] - dates[i - 1] !== 86400000)
      || !isNumber(d.temperature_2m_max[i]) || !isNumber(d.temperature_2m_min[i])
      || d.temperature_2m_min[i] > d.temperature_2m_max[i]
      || !weatherCode(d.weather_code[i]) || !isNumber(d.cloud_cover_mean[i], 0, 100)
      || !isNumber(d.precipitation_sum[i], 0)) {
      throw new WeatherServiceError(502);
    }
  }
  return dates;
}

function createWeatherClient({ requestJson: fetchJson = requestJson } = {}) {
  const limitedUntil = new Map();
  async function fetch(url) {
    const host = new URL(url).hostname;
    const remaining = Math.ceil(((limitedUntil.get(host) || 0) - Date.now()) / 1000);
    if (remaining > 0) throw Object.assign(new WeatherServiceError(502), { retryAfter:remaining });
    try {
      return await fetchJson(url);
    } catch (error) {
      if (Number.isFinite(error?.retryAfter) && error.retryAfter > 0) {
        limitedUntil.set(host, Date.now() + error.retryAfter * 1000);
        throw Object.assign(new WeatherServiceError(502), { retryAfter:error.retryAfter });
      }
      throw new WeatherServiceError(error?.statusCode === 504 ? 504 : 502);
    }
  }

  // Compartilha respostas brutas por URL. Cada consumidor valida e constrói seu próprio resultado.
  const cache = new Map();
  function cachedFetch(url, ttl) {
    const current = cache.get(url);
    if (current && current.expires > Date.now()) return current.pending;
    if (cache.size >= 64) cache.delete(cache.keys().next().value);
    const entry = { expires: Date.now() + ttl, pending: fetch(url) };
    cache.set(url, entry);
    entry.pending.catch(() => { if (cache.get(url) === entry) cache.delete(url); });
    return entry.pending;
  }

  async function getWeather({ lat, lon, cidade, timezone = "America/Sao_Paulo" }) {
    if (!validCoordinates(lat, lon) || !isText(cidade)) throw new WeatherServiceError(502);
    const url = new URL("https://api.open-meteo.com/v1/forecast");
    url.search = new URLSearchParams({
      latitude: lat,
      longitude: lon,
      current: "temperature_2m,relative_humidity_2m,wind_speed_10m,cloud_cover,weather_code,uv_index",
      daily: "temperature_2m_max,temperature_2m_min,weather_code,cloud_cover_mean,precipitation_sum",
      timezone,
      forecast_days: "8",
    }).toString();
    const data = await cachedFetch(url.toString(), 600000);
    const dates = validateWeather(data);
    const c = data.current;
    const d = data.daily;
    const clima = {
      temperatura: Math.round(c.temperature_2m),
      ...wmoDescricao(c.weather_code, c.cloud_cover),
      umidade: c.relative_humidity_2m,
      vento: Math.round(c.wind_speed_10m),
      nebulosidade: c.cloud_cover,
      ...(isNumber(c.uv_index, 0) ? { indice_uv: c.uv_index } : {}),
      ...(typeof c.time === "string" ? { hora_local: c.time } : {}),
      cidade: cidade.trim(),
      fator_geracao: fatorDeNuvens(c.cloud_cover),
    };
    const previsao = dates.slice(1).map((date, index) => {
      const i = index + 1;
      const fator = fatorDeNuvens(d.cloud_cover_mean[i]);
      return {
        dia: DAYS[date.getUTCDay()],
        data: `${d.time[i].slice(8, 10)}/${d.time[i].slice(5, 7)}`,
        temp_max: Math.round(d.temperature_2m_max[i]),
        temp_min: Math.round(d.temperature_2m_min[i]),
        ...wmoDescricao(d.weather_code[i], d.cloud_cover_mean[i]),
        nebulosidade: Math.round(d.cloud_cover_mean[i]),
        fator_geracao: fator,
        geracao_est: null,
        chuva: Number(d.precipitation_sum[i].toFixed(1)),
      };
    });
    return { clima, previsao, ...(timezone === "auto" && data.timezone ? { timezone:data.timezone } : {}) };
  }

  async function findCity(nome) {
    if (!isText(nome)) throw new WeatherServiceError(404);
    const url = new URL("https://geocoding-api.open-meteo.com/v1/search");
    url.search = new URLSearchParams({ name: nome.trim(), count: "1", language: "pt", format: "json" }).toString();
    const data = await cachedFetch(url.toString(), 3600000);
    if (!isObject(data) || data.error) throw new WeatherServiceError(502);
    if (data.results === undefined || (Array.isArray(data.results) && data.results.length === 0)) {
      throw new WeatherServiceError(404);
    }
    if (!Array.isArray(data.results)) throw new WeatherServiceError(502);
    const city = data.results[0];
    if (!isObject(city) || !isText(city.name) || !validCoordinates(city.latitude, city.longitude)
      || (city.admin1 !== undefined && city.admin1 !== null && !isText(city.admin1))) {
      throw new WeatherServiceError(502);
    }
    const cidade = city.name.trim() + (city.admin1 ? `, ${city.admin1.trim()}` : "");
    if (!isText(cidade)) throw new WeatherServiceError(502);
    return {
      cidade,
      lat: city.latitude,
      lon: city.longitude,
    };
  }

  async function getSolar(site, pastDays=62) {
    const {model,calculate} = require("./solar");
    const assumptions=model(site);
    const url=new URL("https://api.open-meteo.com/v1/forecast");
    url.search=new URLSearchParams({latitude:site.latitude, longitude:site.longitude, hourly:assumptions.radiation,
      timezone:"GMT",timeformat:"unixtime",past_days:String(pastDays),forecast_days:"9",
      ...(assumptions.tilt === null ? {} : {tilt:assumptions.tilt,azimuth:assumptions.azimuth})});
    const data = pastDays === 1 ? await cachedFetch(url.toString(), 3600000) : await fetch(url.toString());
    return calculate(data, assumptions);
  }
  return { getWeather, findCity, getSolar };
}

module.exports = { createWeatherClient };

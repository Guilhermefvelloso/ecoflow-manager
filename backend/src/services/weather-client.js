const https = require("node:https");
const { setTimeout: sleep } = require("node:timers/promises");

const REQUEST_TIMEOUT_MS = 8000;
const MAX_RESPONSE_BYTES = 1024 * 1024;
const DAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

class WeatherServiceError extends Error {
  constructor(statusCode, category = "invalid_payload", upstreamStatus, retryAfter) {
    const messages = {
      404: "Cidade não encontrada",
      502: "Não foi possível consultar o serviço de clima",
      504: "O serviço de clima demorou para responder",
    };
    super(messages[statusCode]);
    this.name = "WeatherServiceError";
    this.statusCode = statusCode;
    this.category = category;
    this.upstreamStatus = upstreamStatus;
    this.retryAfter = retryAfter;
  }
}

function retrySeconds(value) {
  if (typeof value !== "string") return undefined;
  if (/^\d+$/.test(value)) {
    const seconds = Number(value);
    return Number.isSafeInteger(seconds) && seconds <= 8640000000000 - Date.now() / 1000 ? seconds : undefined;
  }
  const at = Date.parse(value);
  return Number.isFinite(at) ? Math.max(0, Math.ceil((at - Date.now()) / 1000)) : undefined;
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
    const timer = setTimeout(() => fail(new WeatherServiceError(504, "timeout")), REQUEST_TIMEOUT_MS);

    try {
      request = https.get(url, (response) => {
        response.on("error", () => fail(new WeatherServiceError(502, "network")));
        response.on("aborted", () => fail(new WeatherServiceError(502, "network")));
        if (!Number.isInteger(response.statusCode) || response.statusCode < 200 || response.statusCode >= 300) {
          response.resume();
          const status = response.statusCode;
          const retryAfter = status === 429 || status === 503 ? retrySeconds(response.headers?.["retry-after"]) : undefined;
          fail(new WeatherServiceError(502, status === 429 ? "rate_limit" : "upstream_http", status,
            status === 429 ? retryAfter || 60 : retryAfter));
          return;
        }

        let bytes = 0;
        const chunks = [];
        response.on("data", (chunk) => {
          if (settled) return;
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          bytes += buffer.length;
          if (bytes > MAX_RESPONSE_BYTES) {
            fail(new WeatherServiceError(502, "response_too_large", response.statusCode));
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
            fail(new WeatherServiceError(502, "invalid_json", response.statusCode));
          }
        });
      });
      request.on("error", () => fail(new WeatherServiceError(502, "network")));
    } catch {
      fail(new WeatherServiceError(502, "network"));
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

const CURRENT_FIELDS = "temperature_2m,relative_humidity_2m,wind_speed_10m,cloud_cover,weather_code";
const DAILY_FIELDS = "temperature_2m_max,temperature_2m_min,weather_code,cloud_cover_mean,precipitation_sum";

function validateCurrent(data) {
  const c = data?.current;
  if (!isObject(c)) throw new WeatherServiceError(502);
  if (!isNumber(c.temperature_2m) || !isNumber(c.relative_humidity_2m, 0, 100)
    || !isNumber(c.wind_speed_10m, 0) || !isNumber(c.cloud_cover, 0, 100)
    || !weatherCode(c.weather_code)) {
    throw new WeatherServiceError(502);
  }
}

function validateForecast(data) {
  const d = data?.daily;
  if (!isObject(d)) throw new WeatherServiceError(502);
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

function validateWeather(data) {
  validateCurrent(data);
  return validateForecast(data);
}

function createWeatherClient({ requestJson: fetchJson = requestJson, logger, repository,
  pause = sleep, retries = 1 } = {}) {
  const hosts = new Map();
  const cache = new Map();
  const inFlight = new Map();
  function diagnostic(operation, host, category, status, durationMs, attempt, retryAfter) {
    const event = { event: "open_meteo", operation, host, category, status: status ?? null, durationMs, attempt,
      retryAfter: retryAfter ?? null };
    if (category === "success") logger?.info?.(JSON.stringify(event));
    else logger?.error?.(JSON.stringify(event));
  }

  async function execute(state, host, url, operation, validate, queuedAt) {
    if (Date.now() - queuedAt > 12000) {
      diagnostic(operation, host, "queue_timeout", undefined, 0, 0, 5);
      throw new WeatherServiceError(502, "queue_timeout", undefined, 5);
    }
    if (repository && Date.now() >= state.retryAt) {
      try {
        const saved = await repository.loadWeatherBackoff(host);
        state.retryAt = Date.parse(saved?.retryAt) || 0;
      } catch {
        diagnostic(operation, host, "backoff_read_failed", undefined, 0, 0);
        throw new WeatherServiceError(502, "backoff_read_failed", undefined, 30);
      }
    }
    const remaining = Math.ceil((state.retryAt - Date.now()) / 1000);
    if (remaining > 0) throw new WeatherServiceError(502, "backoff", undefined, remaining);

    for (let attempt = 1; ; attempt++) {
      const start = performance.now();
      let responseReceived = false;
      try {
        const data = await fetchJson(url);
        responseReceived = true;
        validate(data);
        diagnostic(operation, host, "success", 200, Math.round(performance.now() - start), attempt);
        return data;
      } catch (cause) {
        const error = cause instanceof WeatherServiceError ? cause : new WeatherServiceError(cause?.statusCode === 504 ? 504 : 502,
          responseReceived ? "invalid_payload" : "network", responseReceived ? 200 : undefined,
          Number.isSafeInteger(cause?.retryAfter) ? cause.retryAfter : undefined);
        diagnostic(operation, host, error.category, error.upstreamStatus ?? (responseReceived ? 200 : undefined),
          Math.round(performance.now() - start), attempt, error.retryAfter);
        if (error.retryAfter > 0) {
          state.retryAt = Date.now() + error.retryAfter * 1000;
          if (repository) {
            try { await repository.saveWeatherBackoff(host, new Date(state.retryAt).toISOString()); }
            catch { diagnostic(operation, host, "backoff_write_failed", undefined, 0, attempt); }
          }
          throw error;
        }
        const transient = ["network", "timeout"].includes(error.category) || error.upstreamStatus >= 500;
        if (!transient || attempt > retries) throw error;
        await pause(250 * 2 ** (attempt - 1) + Math.floor(Math.random() * 250));
      }
    }
  }

  // Uma fila por host e uma promessa por URL, inclusive para chamadas sem TTL.
  function cachedFetch(url, ttl, operation, validate) {
    const current = cache.get(url);
    if (current && current.expires > Date.now()) return Promise.resolve(current.data);
    if (inFlight.has(url)) return inFlight.get(url);
    const host = new URL(url).hostname;
    const state = hosts.get(host) ?? { pending: 0, retryAt: 0 };
    hosts.set(host, state);
    if (state.pending >= 4) {
      diagnostic(operation, host, "queue_full", undefined, 0, 0, 5);
      return Promise.reject(new WeatherServiceError(502, "queue_full", undefined, 5));
    }
    const queuedAt = Date.now();
    const run = () => execute(state, host, url, operation, validate, queuedAt);
    const task = (state.pending ? state.tail.then(run) : run()).then(data => {
      if (ttl) {
        if (!cache.has(url) && cache.size >= 64) cache.delete(cache.keys().next().value);
        cache.set(url, { expires: Date.now() + ttl, data });
      }
      return data;
    }).finally(() => {
      state.pending--;
      inFlight.delete(url);
    });
    state.pending++;
    state.tail = task.catch(() => {});
    inFlight.set(url, task);
    return task;
  }

  function climateFrom(data, cidade) {
    const c = data.current;
    const hourly = data.hourly;
    const hour = typeof c.time === "string" ? c.time.slice(0, 13) + ":00" : null;
    const uv = c.uv_index ?? (hour ? hourly?.uv_index?.[hourly.time?.indexOf(hour)] : undefined);
    const clima = {
      temperatura: Math.round(c.temperature_2m),
      ...wmoDescricao(c.weather_code, c.cloud_cover),
      umidade: c.relative_humidity_2m,
      vento: Math.round(c.wind_speed_10m),
      nebulosidade: c.cloud_cover,
      ...(isNumber(uv, 0) ? { indice_uv: uv } : {}),
      ...(typeof c.time === "string" ? { hora_local: c.time } : {}),
      cidade: cidade.trim(),
      fator_geracao: fatorDeNuvens(c.cloud_cover),
    };
    if (typeof c.time === "string" && Number.isInteger(data.utc_offset_seconds)) {
      const observed = Date.parse(c.time + "Z") - data.utc_offset_seconds * 1000;
      if (Number.isFinite(observed)) clima.observedAt = new Date(observed).toISOString();
    }
    return clima;
  }

  function forecastFrom(data) {
    const d = data.daily;
    return validateForecast(data).slice(1).map((date, index) => {
      const i = index + 1;
      const fator = fatorDeNuvens(d.cloud_cover_mean[i]);
      return {
        dia: DAYS[date.getUTCDay()],
        data: `${d.time[i].slice(8, 10)}/${d.time[i].slice(5, 7)}`,
        date_iso: d.time[i],
        temp_max: Math.round(d.temperature_2m_max[i]),
        temp_min: Math.round(d.temperature_2m_min[i]),
        ...wmoDescricao(d.weather_code[i], d.cloud_cover_mean[i]),
        nebulosidade: Math.round(d.cloud_cover_mean[i]),
        fator_geracao: fator,
        geracao_est: null,
        chuva: Number(d.precipitation_sum[i].toFixed(1)),
      };
    });
  }

  function weatherUrl({ lat, lon, cidade, timezone = "America/Sao_Paulo" }, params) {
    if (!validCoordinates(lat, lon) || !isText(cidade)) throw new WeatherServiceError(502);
    const url = new URL("https://api.open-meteo.com/v1/forecast");
    url.search = new URLSearchParams({ latitude: lat, longitude: lon, timezone, ...params });
    return url.toString();
  }

  async function getCurrent(local) {
    const url = weatherUrl(local, { current: CURRENT_FIELDS, hourly: "uv_index", forecast_hours: "1" });
    const data = await cachedFetch(url, 0, "current_conditions", validateCurrent);
    const climate = climateFrom(data, local.cidade);
    if (!climate.observedAt) throw new WeatherServiceError(502);
    return climate;
  }

  async function getForecast(local) {
    const url = weatherUrl(local, { daily: DAILY_FIELDS, forecast_days: "8" });
    return forecastFrom(await cachedFetch(url, 0, "seven_day_forecast", validateForecast));
  }

  async function getWeather(local) {
    const url = weatherUrl(local, { current: CURRENT_FIELDS + ",uv_index", daily: DAILY_FIELDS, forecast_days: "8" });
    const data = await cachedFetch(url, 15 * 60000, "weather", validateWeather);
    return { clima: climateFrom(data, local.cidade), previsao: forecastFrom(data),
      ...(local.timezone === "auto" && data.timezone ? { timezone: data.timezone } : {}) };
  }

  async function findCity(nome) {
    if (!isText(nome)) throw new WeatherServiceError(404);
    const url = new URL("https://geocoding-api.open-meteo.com/v1/search");
    url.search = new URLSearchParams({ name: nome.trim(), count: "1", language: "pt", format: "json" }).toString();
    const data = await cachedFetch(url.toString(), 3600000, "geocoding", payload => {
      if (!isObject(payload) || payload.error) throw new WeatherServiceError(502);
    });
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

  async function getSolar(site, pastDays=62, { scheduled = false } = {}) {
    const {model,calculate} = require("./solar");
    const assumptions=model(site);
    const url=new URL("https://api.open-meteo.com/v1/forecast");
    url.search=new URLSearchParams({latitude:site.latitude, longitude:site.longitude, hourly:assumptions.radiation,
      timezone:"GMT",timeformat:"unixtime",past_days:String(pastDays),forecast_days:"9",
      ...(assumptions.tilt === null ? {} : {tilt:assumptions.tilt,azimuth:assumptions.azimuth})});
    const data = await cachedFetch(url.toString(), !scheduled && pastDays === 1 ? 3600000 : 0, "irradiance", payload => {
      const rows = calculate(payload, assumptions);
      if (!rows.length || ((scheduled || pastDays !== 1) && !rows.some(row => row.kind === "forecast"))) {
        throw new WeatherServiceError(502);
      }
    });
    return calculate(data, assumptions);
  }
  async function getSolarHistory(site, from, to) {
    const { model, calculate } = require("./solar");
    const assumptions = model(site);
    const date = timestamp => new Date(timestamp).toISOString().slice(0, 10);
    const url = new URL("https://api.open-meteo.com/v1/forecast");
    url.search = new URLSearchParams({
      latitude: site.latitude, longitude: site.longitude, hourly: assumptions.radiation,
      timezone: "GMT", timeformat: "unixtime", start_date: date(from), end_date: date(to),
      ...(assumptions.tilt === null ? {} : { tilt: assumptions.tilt, azimuth: assumptions.azimuth }),
    });
    const data = await cachedFetch(url.toString(), 0, "irradiance_history", payload => {
      if (!calculate(payload, assumptions).length) throw new WeatherServiceError(502);
    });
    return calculate(data, assumptions).filter(row => {
      const end = Date.parse(row.endAt);
      return row.kind === "historical" && end >= from && end <= to;
    });
  }
  return { getWeather, getCurrent, getForecast, findCity, getSolar, getSolarHistory };
}

module.exports = { createWeatherClient };

const https = require("node:https");
const { setTimeout: sleep } = require("node:timers/promises");

const REQUEST_TIMEOUT_MS = 8000;
const DAY = 86400000;
const PUBLIC_DAILY_LIMIT = 48;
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

function requestJson(url, onResponse) {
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
        onResponse?.(response.statusCode);
        response.on("error", () => fail(new WeatherServiceError(502, "network")));
        response.on("aborted", () => fail(new WeatherServiceError(502, "network")));
        if (!Number.isInteger(response.statusCode) || response.statusCode < 200 || response.statusCode >= 300) {
          response.resume();
          const status = response.statusCode;
          const retryAfter = status === 429 || status === 503 ? retrySeconds(response.headers?.["retry-after"]) : undefined;
          const error = new WeatherServiceError(502, status === 429 ? "rate_limit" : "upstream_http", status,
            status === 429 ? retryAfter || 60 : retryAfter);
          error.receivedRetryAfterSeconds = retryAfter;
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
  pause = sleep, retries = 1, publicDailyLimit = PUBLIC_DAILY_LIMIT } = {}) {
  const hosts = new Map();
  const cache = new Map();
  const inFlight = new Map();
  let cleanupDay = -1;
  let officialRuns = 0;
  const isPublic = reason => reason === "public_visit" || reason === "public_search";
  async function diagnostic(operation, reason, category, query, detail = {}) {
    const now = Date.now();
    const at = new Date(now).toISOString();
    const { status = null, attempt = 0, durationMs = 0, retryAfter = null, receivedRetryAfterSeconds = null } = detail;
    const request = attempt > 0 && Boolean(query);
    const estimatedUnits = request && status >= 200 && status < 300 ? query.estimatedUnits : 0;
    const event = { event: "open_meteo", at, operation, category, reason: attempt > 1 ? "retry" : reason,
      ...(attempt > 1 ? { initialReason: reason } : {}),
      host: query?.host ?? "api.open-meteo.com", endpoint: query?.endpoint ?? "/v1/forecast",
      variables: query?.variables ?? null, period: query?.period ?? null,
      status, durationMs, attempt, retryAfter, receivedRetryAfterSeconds, request, estimatedUnits };
    (request && category !== "success" ? logger?.error : logger?.info)?.(JSON.stringify(event));
    try {
      const bucket = new Date(Math.floor(now / 60000) * 60000).toISOString();
      const group = request ? (category === "success" ? "http_success" : status === 429 ? "http_429" : "http_error") : category;
      await repository?.recordWeatherRequest?.(bucket, operation, group, estimatedUnits);
      const day = Math.floor(now / DAY);
      if (repository?.pruneWeatherRequests && day !== cleanupDay) {
        cleanupDay = day;
        await repository.pruneWeatherRequests(new Date(now - 7 * DAY).toISOString());
      }
    } catch { logger?.error?.(JSON.stringify({ event: "weather_metrics", category: "persistence_failed" })); }
  }

  function describe(url) {
    const { hostname: host, pathname: endpoint, searchParams: params } = new URL(url);
    const variables = ["current", "hourly", "daily"].reduce((total, key) => total + (params.get(key)?.split(",").length ?? 0), 0);
    const pastDays = Number(params.get("past_days") ?? 0);
    const futureDays = Number(params.get("forecast_days") ?? 0);
    const forecastHours = Number(params.get("forecast_hours") ?? 0);
    const start = params.get("start_date"), end = params.get("end_date");
    const days = start && end ? (Date.parse(end) - Date.parse(start)) / DAY + 1 : pastDays + futureDays + forecastHours / 24;
    return { host, endpoint, variables, period: start ? { start, end, days } : { pastDays, futureDays, forecastHours },
      estimatedUnits: Math.max(1, variables / 10) * Math.max(1, days / 14) };
  }

  async function execute(state, url, operation, validate, queuedAt, reason, query) {
    const { host } = query;
    const publicRequest = isPublic(reason);
    if (Date.now() - queuedAt > (publicRequest ? 30000 : 12000)) {
      await diagnostic(operation, reason, "queue_timeout", query, { retryAfter: 5 });
      throw new WeatherServiceError(502, "queue_timeout", undefined, 5);
    }
    if (repository && Date.now() >= state.retryAt) {
      try {
        const saved = await repository.loadWeatherBackoff(host);
        state.retryAt = Date.parse(saved?.retryAt) || 0;
      } catch {
        await diagnostic(operation, reason, "backoff_read_failed", query);
        throw new WeatherServiceError(502, "backoff_read_failed", undefined, 30);
      }
    }
    let deadline = state.retryAt;
    if (publicRequest && repository) {
      const other = host === "api.open-meteo.com" ? "geocoding-api.open-meteo.com" : "api.open-meteo.com";
      const saved = await repository.loadWeatherBackoff(other);
      deadline = Math.max(deadline, hosts.get(other)?.retryAt || 0, Date.parse(saved?.retryAt) || 0);
    }
    const remaining = Math.ceil((deadline - Date.now()) / 1000);
    if (remaining > 0) {
      await diagnostic(operation, reason, "provider_backoff", query, { retryAfter: remaining });
      throw new WeatherServiceError(502, "backoff", undefined, remaining);
    }

    for (let attempt = 1; ; attempt++) {
      if (publicRequest) {
        const day = Math.floor(Date.now() / DAY) * DAY;
        const reserved = await repository?.reservePublicWeatherRequest?.(new Date(day).toISOString(), publicDailyLimit);
        if (!reserved) {
          const seconds = Math.ceil((day + DAY - Date.now()) / 1000);
          await diagnostic(operation, reason, "public_budget", query, { retryAfter: seconds });
          throw new WeatherServiceError(502, "public_budget", undefined, seconds);
        }
      }
      const start = performance.now();
      let responseReceived = false;
      let upstreamStatus;
      try {
        const data = await fetchJson(url, status => { upstreamStatus = status; });
        responseReceived = true;
        validate(data);
        await diagnostic(operation, reason, "success", query, { status: upstreamStatus ?? 200, durationMs: Math.round(performance.now() - start), attempt });
        return data;
      } catch (cause) {
        const error = cause instanceof WeatherServiceError ? cause : new WeatherServiceError(cause?.statusCode === 504 ? 504 : 502,
          responseReceived ? "invalid_payload" : "network", responseReceived ? 200 : undefined,
          Number.isSafeInteger(cause?.retryAfter) ? cause.retryAfter : undefined);
        const detail = { status: upstreamStatus ?? error.upstreamStatus ?? (responseReceived ? 200 : null),
          durationMs: Math.round(performance.now() - start), attempt, retryAfter: error.retryAfter,
          receivedRetryAfterSeconds: error.receivedRetryAfterSeconds };
        if (error.retryAfter > 0) {
          state.retryAt = Date.now() + error.retryAfter * 1000;
          if (repository) {
            try { await repository.saveWeatherBackoff(host, new Date(state.retryAt).toISOString()); }
            catch { await diagnostic(operation, reason, "backoff_write_failed", query); }
          }
          await diagnostic(operation, reason, error.category, query, detail);
          throw error;
        }
        await diagnostic(operation, reason, error.category, query, detail);
        const transient = ["network", "timeout"].includes(error.category) || error.upstreamStatus >= 500;
        if (!transient || publicRequest || attempt > retries) throw error;
        await pause(250 * 2 ** (attempt - 1) + Math.floor(Math.random() * 250));
      }
    }
  }

  function drain(state) {
    if (state.active) return;
    const next = state.official.shift() ?? (!officialRuns ? state.public.shift() : null);
    if (!next) return;
    state.active = next;
    void next.run().then(next.resolve, next.reject).finally(() => {
      state.active = null;
      drain(state);
    });
  }

  async function withOfficialPriority(work) {
    officialRuns++;
    try { return await work(); }
    finally {
      officialRuns--;
      for (const state of hosts.values()) drain(state);
    }
  }

  // Uma fila por host e uma promessa por URL, inclusive para chamadas sem TTL.
  function cachedFetch(url, ttl, operation, validate, reason = "manual_search") {
    const query = describe(url);
    const current = cache.get(url);
    if (current && current.expires > Date.now()) return diagnostic(operation, reason, "memory_cache", query).then(() => current.data);
    const host = query.host;
    const state = hosts.get(host) ?? { official: [], public: [], active: null, retryAt: 0 };
    hosts.set(host, state);
    const publicRequest = isPublic(reason);
    const existing = inFlight.get(url);
    if (existing) {
      const position = state.public.indexOf(existing);
      if (!publicRequest && position >= 0) {
        state.public.splice(position, 1);
        existing.reason = reason;
        state.official.push(existing);
        drain(state);
      }
      return Promise.all([existing.task, diagnostic(operation, reason, "request_deduplicated", query)]).then(([data]) => data);
    }
    const queue = publicRequest ? state.public : state.official;
    if (queue.length >= 3) {
      return diagnostic(operation, reason, "queue_full", query, { retryAfter: 5 })
        .then(() => { throw new WeatherServiceError(502, "queue_full", undefined, 5); });
    }
    const queuedAt = Date.now();
    const entry = { reason, run: () => execute(state, url, operation, validate, queuedAt, entry.reason, query) };
    entry.task = new Promise((resolve, reject) => Object.assign(entry, { resolve, reject })).then(data => {
      if (ttl) {
        if (!cache.has(url) && cache.size >= 64) cache.delete(cache.keys().next().value);
        cache.set(url, { expires: Date.now() + ttl, data });
      }
      return data;
    }).finally(() => inFlight.delete(url));
    inFlight.set(url, entry);
    queue.push(entry);
    drain(state);
    return entry.task;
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

  async function getCurrent(local, { reason } = {}) {
    const url = weatherUrl(local, { current: CURRENT_FIELDS, hourly: "uv_index", forecast_hours: "1" });
    const data = await cachedFetch(url, 0, "current_conditions", validateCurrent, reason);
    const climate = climateFrom(data, local.cidade);
    if (!climate.observedAt) throw new WeatherServiceError(502);
    return climate;
  }

  async function getForecast(local, { reason } = {}) {
    const url = weatherUrl(local, { daily: DAILY_FIELDS, forecast_days: "8" });
    return forecastFrom(await cachedFetch(url, 0, "seven_day_forecast", validateForecast, reason));
  }

  async function getWeather(local, { reason } = {}) {
    const url = weatherUrl(local, { current: CURRENT_FIELDS + ",uv_index", daily: DAILY_FIELDS, forecast_days: "8" });
    const data = await cachedFetch(url, 15 * 60000, "weather", validateWeather, reason);
    return { clima: climateFrom(data, local.cidade), previsao: forecastFrom(data),
      ...(local.timezone === "auto" && data.timezone ? { timezone: data.timezone } : {}) };
  }

  async function findCities(nome, limit = 5, { reason } = {}) {
    if (!isText(nome)) throw new WeatherServiceError(404);
    const url = new URL("https://geocoding-api.open-meteo.com/v1/search");
    url.search = new URLSearchParams({ name: nome.trim(), count: String(limit), language: "pt", format: "json" }).toString();
    const data = await cachedFetch(url.toString(), 3600000, "geocoding", payload => {
      if (!isObject(payload) || payload.error) throw new WeatherServiceError(502);
    }, reason);
    if (!isObject(data) || data.error) throw new WeatherServiceError(502);
    if (data.results === undefined || (Array.isArray(data.results) && data.results.length === 0)) {
      throw new WeatherServiceError(404);
    }
    if (!Array.isArray(data.results)) throw new WeatherServiceError(502);
    return data.results.slice(0, limit).map(city => {
      if (!isObject(city) || !isText(city.name) || !validCoordinates(city.latitude, city.longitude)
        || (city.admin1 != null && !isText(city.admin1))) throw new WeatherServiceError(502);
      const cidade = [city.name, city.admin1].filter(Boolean).map(value => value.trim()).join(", ");
      if (!isText(cidade)) throw new WeatherServiceError(502);
      let timezone = null;
      if (typeof city.timezone === "string" && /^[A-Za-z_]+(?:\/[A-Za-z0-9_+\-]+)+$|^UTC$/.test(city.timezone)) {
        try {
          new Intl.DateTimeFormat("pt-BR", { timeZone: city.timezone });
          timezone = city.timezone;
        } catch {}
      }
      return { cidade, lat: city.latitude, lon: city.longitude, timezone,
        ...(isText(city.country) ? { country: city.country.trim() } : {}) };
    });
  }

  async function findCity(nome, options) {
    const [{ cidade, lat, lon }] = await findCities(nome, 1, options);
    return { cidade, lat, lon };
  }

  async function getSolar(site, pastDays = 1, { scheduled = false, reason } = {}) {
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
    }, reason);
    return calculate(data, assumptions);
  }
  async function getSolarHistory(site, from, to, { reason } = {}) {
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
    }, reason);
    return calculate(data, assumptions).filter(row => {
      const end = Date.parse(row.endAt);
      return row.kind === "historical" && end >= from && end <= to;
    });
  }
  const operations = { climate: "current_conditions", forecast: "seven_day_forecast", solar: "irradiance", history: "irradiance_history" };
  return { getWeather, getCurrent, getForecast, findCity, findCities, getSolar, getSolarHistory, withOfficialPriority,
    recordDecision: (job, category, reason) => diagnostic(operations[job], reason, category) };
}

module.exports = { createWeatherClient };

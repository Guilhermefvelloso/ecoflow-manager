const { model, bounds, summarize, HOUR } = require("./solar");
const { weatherSchedule } = require("./weather-schedule");

const HOST = "api.open-meteo.com";
const OBSERVATION_MAX_AGE = 30 * 60000;
const JOBS = ["climate", "forecast", "solar", "history"];
const iso = time => new Date(time).toISOString();
const stamp = value => Date.parse(value) || 0;
const keyFor = site => JSON.stringify([site.latitude, site.longitude, site.timezone, site.name]);
const local = site => ({ lat: site.latitude, lon: site.longitude, cidade: site.name, timezone: site.timezone });

function compatibleForecast(stored, expected) {
  return stored.filter(row => row.kind === "forecast" &&
    Object.entries(expected).every(([key, value]) => row.assumptions[key] === value));
}

function solarPeriod(site, now) {
  const { day, first, month } = bounds(site.timezone, now);
  const monthStart = first(month);
  const lastMonth = day(monthStart - 1).slice(0, 7) + "-01";
  return { historySince: Math.floor(first(lastMonth) / HOUR) * HOUR };
}

function createInstallationWeather({ repository, weatherClient, logger, clock = () => Date.now() }) {
  let running;
  let forecastEstimates;

  async function state(site) {
    const key = keyFor(site);
    const [saved, block] = await Promise.all([
      repository.loadWeatherJobs(site.id, key),
      repository.loadWeatherBackoff(HOST),
    ]);
    const jobs = Object.fromEntries(saved.map(row => [row.job, row]));
    const legacy = jobs.climate?.payload && jobs.forecast?.payload ? null : await repository.loadWeather(site.id, key);
    return { jobs, block, legacy };
  }

  function status(row, slot, fetchedAt, block, now, extraStale = false) {
    const overdue = row?.completedSlot ? stamp(row.completedSlot) < slot.slot : stamp(fetchedAt) < slot.slot;
    const stale = !fetchedAt || overdue || extraStale;
    const retryAt = Math.max(stamp(row?.retryAt), stale ? stamp(block?.retryAt) : 0);
    return {
      source: "Open-Meteo", fetchedAt, stale,
      nextScheduledAt: iso(slot.next),
      retryAt: retryAt > now ? iso(retryAt) : null,
      status: stale && retryAt > now && (row?.failure === "rate_limited" || stamp(block?.retryAt) > now) ? "rate_limited"
        : row?.failure ? "failed" : !fetchedAt ? "unavailable" : stale ? "delayed" : "ready",
    };
  }

  async function read(site, includeEstimates = false) {
    const { jobs, block, legacy } = await state(site);
    const now = clock();
    const { jobs: slots, today } = weatherSchedule(site.timezone, now);
    const climate = jobs.climate?.payload ?? legacy?.climate;
    const forecast = jobs.forecast?.payload ?? legacy?.forecast ?? [];
    const observedAt = climate?.observedAt ?? null;
    const meteorologia = {
      ...status(jobs.climate, slots.climate, jobs.climate?.fetchedAt ?? legacy?.fetchedAt ?? null, block, now,
        now - stamp(observedAt) >= OBSERVATION_MAX_AGE),
      observedAt,
    };
    const forecastStatus = status(jobs.forecast, slots.forecast,
      jobs.forecast?.fetchedAt ?? legacy?.fetchedAt ?? null, block, now);
    let previsao = forecast.filter(day => !day.date_iso || day.date_iso > today);
    if (includeEstimates && previsao.length && weatherClient.getSolar) {
      const assumptions = model(site);
      const version = JSON.stringify([site.id, assumptions, today, jobs.solar?.fetchedAt]);
      if (forecastEstimates?.version !== version) {
        const rows = compatibleForecast(await repository.latestSolar(site.id), assumptions);
        const { days } = summarize(rows, site, now);
        forecastEstimates = { version, byDate: new Map(days.map(day => [day.date, day.energyKWh])) };
      }
      const { byDate } = forecastEstimates;
      previsao = previsao.map(day => byDate.has(day.date_iso) ?
        { ...day, geracao_est: byDate.get(day.date_iso), geracao_origem: "estimated" } : day);
    }
    return {
      clima: climate ? { ...climate, meteorologia } : null,
      previsao,
      meteorologia, previsao_meteorologia: forecastStatus,
    };
  }

  async function solar(site) {
    const now = clock();
    const expected = model(site);
    const { historySince } = solarPeriod(site, now);
    const [stored, history, { jobs, block }] = await Promise.all([
      repository.latestSolar(site.id),
      repository.solarHistory(site.id, expected, iso(historySince)),
      state(site),
    ]);
    const forecast = compatibleForecast(stored, expected);
    const rows = new Map(forecast.map(row => [row.endAt, row]));
    for (const row of history) rows.set(row.endAt, row);
    const generatedAt = forecast[0]?.generatedAt ?? null;
    const schedule = weatherSchedule(site.timezone, now).jobs;
    const meteorologia = status(jobs.solar, schedule.solar, generatedAt, block, now);
    const historico_meteorologia = status(jobs.history, schedule.history, jobs.history?.fetchedAt ?? null, block, now);
    const result = summarize([...rows.values()].sort((a, b) => a.endAt.localeCompare(b.endAt)), site, now);
    return { ...result, current: meteorologia.stale ? null : result.current, generatedAt, stale: meteorologia.stale,
      meteorologia, historico_meteorologia };
  }

  async function fillHistory(site, midnight, cursor, now) {
    const { historySince } = solarPeriod(site, now);
    const history = await repository.solarHistory(site.id, model(site), iso(historySince));
    const available = new Set(history.map(row => stamp(row.endAt)));
    const endOfYesterday = Math.floor(midnight / HOUR) * HOUR;
    const yesterday = bounds(site.timezone, midnight - 1);
    const startOfYesterday = Math.floor(yesterday.first(yesterday.today) / HOUR) * HOUR + HOUR;
    const missing = (from, to) => {
      const gaps = [];
      for (let end = from; end <= to; end += HOUR) if (!available.has(end)) gaps.push(end);
      return gaps;
    };
    const saveGaps = async (from, to) => {
      const rows = (await weatherClient.getSolarHistory(site, from, to))
        .filter(row => !available.has(stamp(row.endAt)));
      if (rows.length) await repository.saveSolar(site.id, rows);
    };
    const recent = missing(startOfYesterday, endOfYesterday);
    if (recent.length) await saveGaps(recent[0], recent.at(-1));

    const backlog = missing(historySince + HOUR, startOfYesterday - HOUR);
    const start = backlog.find(end => end > cursor) ?? backlog[0];
    if (!start) return { cursor: 0 };
    const end = Math.min(start + (7 * 24 - 1) * HOUR, startOfYesterday - HOUR);
    await saveGaps(start, end);
    return { cursor: end };
  }

  async function update(site, key, job, schedule, work) {
    const now = clock();
    const slot = iso(schedule.jobs[job].slot);
    const claim = await repository.claimWeatherJob(site.id, job, key, slot, iso(now));
    if (!claim) return false;
    let result;
    try {
      const stored = await work(claim.payload);
      const { solarRows } = job === "solar" ? stored : {};
      result = { completedSlot: slot, fetchedAt: iso(clock()), payload: solarRows ? null : stored, solarRows };
    } catch (error) {
      const failures = Math.min(claim.failures + 1, 5);
      const seconds = Number.isFinite(error.retryAfter) ? Math.max(0, error.retryAfter) : 0;
      const failure = error.upstreamStatus === 429 || error.category === "backoff" || error.category === "rate_limit"
        ? "rate_limited" : "failed";
      const retryAt = iso(clock() + Math.max(Math.min(15 * 60000, 30000 * 2 ** (failures - 1)), seconds * 1000));
      result = { retryAt, failure, failures };
    }
    if (!await repository.finishWeatherJob(site.id, job, claim.leaseToken, result)) return false;
    logger.info?.(JSON.stringify({ event: "weather_schedule", job, slot,
      category: result.failure ?? "success", retryAt: result.retryAt ?? null }));
    return !result.failure;
  }

  async function run(site) {
    const key = keyFor(site);
    let changed = false;
    for (const job of JOBS) {
      const now = clock();
      const schedule = weatherSchedule(site.timezone, now);
      const work = {
        climate: async previous => {
          const climate = await weatherClient.getCurrent(local(site));
          if (!climate || (previous?.observedAt && stamp(climate.observedAt) < stamp(previous.observedAt))) {
            throw new Error("Observação meteorológica inválida");
          }
          return climate;
        },
        forecast: async () => {
          const forecast = await weatherClient.getForecast(local(site));
          if (forecast?.length !== 7) throw new Error("Previsão incompleta");
          return forecast;
        },
        solar: async () => {
          const samples = (await weatherClient.getSolar(site, 1, { scheduled: true }))
            .filter(row => stamp(row.endAt) > schedule.midnight);
          if (!samples.some(row => row.kind === "forecast")) throw new Error("Previsão solar indisponível");
          // O dia corrente é uma projeção. Só o ciclo diário grava o histórico.
          return { solarRows: samples.map(row => ({ ...row, kind: "forecast" })) };
        },
        history: previous => fillHistory(site, schedule.midnight, previous?.cursor ?? 0, now),
      }[job];
      if (!(job === "solar" && !weatherClient.getSolar) && !(job === "history" && !weatherClient.getSolarHistory)) {
        changed = await update(site, key, job, schedule, work) || changed;
      }
    }
    const now = clock();
    const schedule = weatherSchedule(site.timezone, now).jobs;
    const jobs = await repository.loadWeatherJobs(site.id, key);
    let nextCheck = Math.min(...Object.values(schedule).map(slot => slot.next));
    for (const job of jobs) {
      if (stamp(job.completedSlot) >= schedule[job.job].slot) continue;
      nextCheck = Math.min(nextCheck, Math.max(now + 5000, stamp(job.retryAt), stamp(job.leaseUntil)));
    }
    return { changed, nextCheck };
  }

  function refresh(site) {
    running ??= run(site).finally(() => { running = undefined; });
    return running;
  }

  return { read, solar, refresh };
}

module.exports = { createInstallationWeather };

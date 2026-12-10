const { model, bounds, summarize, HOUR } = require("./solar");
const { weatherSchedule } = require("./weather-schedule");

const HOST = "api.open-meteo.com";
const OBSERVATION_MAX_AGE = 30 * 60000;
const EXTRA_INTERVAL = 15000;
const SCHEDULE_OVERLAP = 5 * 60000;
const REGION_RETENTION = 48 * HOUR;
const FRESHNESS = { climate: 15 * 60000, forecast: 6 * HOUR, solar: 6 * HOUR };
const JOBS = ["climate", "forecast", "solar", "history"];
const iso = time => new Date(time).toISOString();
const stamp = value => Date.parse(value) || 0;
const extraRetryAt = row => row ? Math.min(stamp(row.retryAt), stamp(row.touchedAt) + EXTRA_INTERVAL) : 0;
function keysFor(site) {
  const location = JSON.stringify([site.latitude, site.longitude, site.timezone]);
  const { latitude, longitude, tilt, azimuth } = model(site);
  return { climate: location, forecast: location, solar: JSON.stringify([latitude, longitude, tilt, azimuth]), history: "[]", extra: "[]" };
}
function changeFor(site, job) {
  return Math.max(job === "solar" ? 0 : stamp(site.weatherChangedAt),
    ["solar", "history"].includes(job) ? stamp(site.geometryChangedAt) : 0);
}
const administrative = (site, job, fetchedAt) => job !== "history" && changeFor(site, job) > stamp(fetchedAt);
function fresh(job, row, now, today) {
  if (!row || now - stamp(row.fetchedAt) >= FRESHNESS[job]) return false;
  if (job === "solar") return stamp(row.validThrough) > now;
  if (!row.payload) return false;
  if (job === "climate") return now - stamp(row.payload.observedAt) < OBSERVATION_MAX_AGE;
  if (job === "forecast" && row.payload[0]?.date_iso) return row.payload.filter(day => day.date_iso > today).length === 7;
  return true;
}
const local = site => ({ lat: site.latitude, lon: site.longitude, cidade: site.name, timezone: site.timezone });

function geometryOf({ latitude, longitude, tilt, azimuth, radiation }) {
  return { latitude, longitude, tilt, azimuth, radiation };
}

function reproject(row, assumptions) {
  return { ...row, powerW: assumptions.installedPowerW * row.irradiance / 1000 * assumptions.ratio, assumptions };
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
  let lastCleanup = 0;

  async function state(site, includeSolar = false) {
    const keys = keysFor(site);
    const [saved, block] = await Promise.all([
      repository.loadWeatherJobs(site.id, [...new Set(Object.values(keys))], includeSolar),
      repository.loadWeatherBackoff(HOST),
    ]);
    const jobs = Object.fromEntries(saved.filter(row => JSON.stringify(row.locationKey) === keys[row.job]).map(row => [row.job, row]));
    if (jobs.extra) jobs.extra.retryAt = iso(extraRetryAt(jobs.extra));
    const legacy = jobs.climate?.payload && jobs.forecast?.payload ? null : await repository.loadWeather(site.id, keys.climate);
    return { jobs, block, legacy };
  }

  function status(site, job, schedule, jobs, fetchedAt, block, now, extraStale = false) {
    const row = jobs[job], slot = schedule.jobs[job];
    const extra = administrative(site, job, fetchedAt);
    const reusable = extra && fresh(job, row, now, schedule.today);
    const pending = extra && !reusable;
    const overdue = stamp(row?.completedSlot || fetchedAt) < slot.slot && !reusable;
    const stale = !fetchedAt || overdue || extraStale;
    const retryAt = stale ? Math.max(stamp(row?.retryAt), stamp(block?.retryAt), pending ? stamp(jobs.extra?.retryAt) : 0) : 0;
    return {
      source: "Open-Meteo", fetchedAt, stale,
      nextScheduledAt: iso(slot.next),
      retryAt: retryAt > now ? iso(retryAt) : null,
      status: stale && retryAt > now && (row?.failure === "rate_limited" || stamp(block?.retryAt) > now) ? "rate_limited"
        : row?.failure && stale ? "failed" : pending ? "awaiting_compatible" : !fetchedAt ? "unavailable" : stale ? "delayed" : "ready",
      ...(pending ? { awaitingCompatible: true } : {}),
    };
  }

  async function regionalSolar(site, job) {
    const assumptions = model(site);
    if (!job?.payload) return (await repository.latestSolar(site.id, geometryOf(assumptions))).map(row => reproject(row, assumptions));
    return job.payload.map(([endAt, irradiance]) => ({
      endAt, irradiance, kind: "forecast", generatedAt: job.fetchedAt,
      powerW: assumptions.installedPowerW * irradiance / 1000 * assumptions.ratio, assumptions,
    }));
  }

  async function read(site, includeEstimates = false) {
    const { jobs, block, legacy } = await state(site, includeEstimates);
    const now = clock();
    const schedule = weatherSchedule(site.timezone, now);
    const { today } = schedule;
    const climate = jobs.climate?.payload ?? legacy?.climate;
    const forecast = jobs.forecast?.payload ?? legacy?.forecast ?? [];
    const observedAt = climate?.observedAt ?? null;
    const meteorologia = {
      ...status(site, "climate", schedule, jobs, jobs.climate?.fetchedAt ?? legacy?.fetchedAt ?? null, block, now,
        now - stamp(observedAt) >= OBSERVATION_MAX_AGE),
      observedAt,
    };
    const forecastStatus = status(site, "forecast", schedule, jobs,
      jobs.forecast?.fetchedAt ?? legacy?.fetchedAt ?? null, block, now);
    let previsao = forecast.filter(day => !day.date_iso || day.date_iso > today);
    if (includeEstimates && previsao.length && weatherClient.getSolar) {
      const assumptions = model(site);
      const version = JSON.stringify([site.id, assumptions, site.timezone, today, jobs.solar?.fetchedAt]);
      if (forecastEstimates?.version !== version) {
        const rows = await regionalSolar(site, jobs.solar);
        const { days } = summarize(rows, site, now);
        forecastEstimates = { version, byDate: new Map(days.map(day => [day.date, day.energyKWh])) };
      }
      const { byDate } = forecastEstimates;
      previsao = previsao.map(day => byDate.has(day.date_iso) ?
        { ...day, geracao_est: byDate.get(day.date_iso), geracao_origem: "estimated" } : day);
    }
    return {
      clima: climate ? { ...climate, cidade: site.name, meteorologia } : null,
      previsao,
      meteorologia, previsao_meteorologia: forecastStatus,
      solarWeatherVersion: [jobs.solar?.fetchedAt ?? null, jobs.solar?.failure ?? null, jobs.solar?.retryAt ?? null, block?.retryAt ?? null],
    };
  }

  async function solar(site) {
    const now = clock();
    const expected = model(site);
    const { historySince } = solarPeriod(site, now);
    const geometry = geometryOf(expected);
    const [history, { jobs, block }] = await Promise.all([
      repository.solarHistory(site.id, null, iso(historySince)),
      state(site, true),
    ]);
    const forecast = await regionalSolar(site, jobs.solar);
    const generatedAt = forecast[0]?.generatedAt ?? null;
    const schedule = weatherSchedule(site.timezone, now);
    const meteorologia = status(site, "solar", schedule, jobs, generatedAt, block, now);
    const historico_meteorologia = status(site, "history", schedule, jobs, jobs.history?.fetchedAt ?? null, block, now);
    const historical = summarize(history, site, now);
    const compatible = history.filter(row => Object.entries(geometry).every(([key, value]) => row.assumptions[key] === value));
    const monthlyProjectionKWh = summarize(compatible.map(row => reproject(row, expected)), site, now).monthlyKWh;
    const result = summarize(forecast, site, now);
    const { first, month } = bounds(site.timezone, now);
    const end = first(month), start = first(historical.previousMonth + "-01");
    const historyAssumptions = [...new Map(history.filter(row => stamp(row.endAt) > start && stamp(row.endAt) - HOUR < end)
      .map(row => [JSON.stringify(row.assumptions), row.assumptions])).values()];
    return { ...result, settingsRevision: site.settingsRevision, monthlyKWh: historical.monthlyKWh, monthlyProjectionKWh, historyAssumptions,
      historyUsesPreviousSettings: historyAssumptions.some(row => Object.keys(expected).some(key => row[key] !== expected[key])),
      current: meteorologia.stale ? null : result.current, generatedAt, stale: meteorologia.stale,
      meteorologia, historico_meteorologia };
  }

  async function fillHistory(site, midnight, cursor, now, reason) {
    const { historySince } = solarPeriod(site, now);
    const history = await repository.solarHistory(site.id, null, iso(historySince));
    const available = new Set(history.map(row => stamp(row.endAt)));
    const endOfYesterday = Math.floor(midnight / HOUR) * HOUR;
    const yesterday = bounds(site.timezone, midnight - 1);
    const startOfYesterday = Math.floor(yesterday.first(yesterday.today) / HOUR) * HOUR + HOUR;
    // Uma lacuna anterior à configuração atual não pode receber premissas novas.
    const firstEligible = Math.max(historySince + HOUR, Math.ceil(stamp(site.modelChangedAt) / HOUR) * HOUR + HOUR);
    const missing = (from, to) => {
      const gaps = [];
      for (let end = from; end <= to; end += HOUR) if (!available.has(end)) gaps.push(end);
      return gaps;
    };
    const saveGaps = async (from, to) => {
      const rows = (await weatherClient.getSolarHistory(site, from, to, { reason }))
        .filter(row => !available.has(stamp(row.endAt)));
      if (rows.length) await repository.saveSolar(site.id, rows, undefined, true);
    };
    const recent = missing(Math.max(startOfYesterday, firstEligible), endOfYesterday);
    if (recent.length) await saveGaps(recent[0], recent.at(-1));

    const backlog = missing(firstEligible, startOfYesterday - HOUR);
    const start = backlog.find(end => end > cursor) ?? backlog[0];
    if (!start) return { cursor: 0 };
    const end = Math.min(start + (7 * 24 - 1) * HOUR, startOfYesterday - HOUR);
    await saveGaps(start, end);
    return { cursor: end };
  }

  async function update(site, key, job, slot, completed, work, reason) {
    const claim = await repository.claimWeatherJob(site.id, job, key, iso(slot), iso(clock()));
    if (!claim) {
      await weatherClient.recordDecision?.(job, "lease_deduplicated", reason);
      return false;
    }
    let result;
    try {
      const payload = await work(claim.payload, reason);
      result = { completedSlot: iso(completed), fetchedAt: iso(clock()), payload };
    } catch (error) {
      const failures = Math.min(claim.failures + 1, 5);
      const seconds = Number.isFinite(error.retryAfter) ? Math.max(0, error.retryAfter) : 0;
      const failure = error.upstreamStatus === 429 || error.category === "backoff" || error.category === "rate_limit"
        ? "rate_limited" : "failed";
      const retryAt = iso(clock() + Math.max(Math.min(15 * 60000, 30000 * 2 ** (failures - 1)), seconds * 1000));
      result = { retryAt, failure, failures };
    }
    if (!await repository.finishWeatherJob(site.id, job, claim.leaseToken, result)) return false;
    logger.info?.(JSON.stringify({ event: "weather_schedule", job, slot: iso(slot), reason,
      category: result.failure ?? "success", retryAt: result.retryAt ?? null }));
    return true;
  }

  async function run(site, trigger) {
    const keys = keysFor(site);
    const initial = clock();
    const { jobs, legacy } = await state(site);
    let changed = false, reserved = false;
    let nextCheck = Infinity;
    for (const job of JOBS) {
      const now = clock();
      const schedule = weatherSchedule(site.timezone, now);
      const { slot, next } = schedule.jobs[job];
      nextCheck = Math.min(nextCheck, next);
      if ((job === "solar" && !weatherClient.getSolar) || (job === "history" && !weatherClient.getSolarHistory)) continue;
      const current = await repository.getInstallation(site.id);
      if (!current || current.timezone !== site.timezone || keys[job] !== keysFor(current)[job] ||
          changeFor(site, job) !== changeFor(current, job) || (job === "history" && current.modelChangedAt !== site.modelChangedAt)) {
        return { changed, nextCheck: now };
      }
      const row = jobs[job];
      const legacyAt = job === "climate" || job === "forecast" ? legacy?.fetchedAt : null;
      const extra = administrative(site, job, row?.fetchedAt || legacyAt);
      if ((extra && fresh(job, row, now, schedule.today)) || stamp(row?.completedSlot || legacyAt) >= slot) {
        if (trigger === "administrative_change" && job !== "history") {
          await weatherClient.recordDecision?.(job, "regional_cache", trigger);
        }
        continue;
      }
      if (job === "history" && slot < changeFor(site, job)) continue;
      const reason = extra ? "administrative_change" : row?.failure ? "recovery" : trigger;
      const block = await repository.loadWeatherBackoff(HOST);
      const available = Math.max(stamp(row?.leaseUntil), stamp(row?.retryAt), stamp(block?.retryAt),
        extra && !reserved ? stamp(jobs.extra?.retryAt) : 0);
      if (available > now) {
        nextCheck = Math.min(nextCheck, available);
        if (stamp(block?.retryAt) > now) await weatherClient.recordDecision?.(job, "scheduler_backoff", reason);
        continue;
      }
      if (extra && !reserved) {
        const reservation = await repository.reserveExtraWeather(site.id, iso(now), iso(now + EXTRA_INTERVAL));
        if (!reservation) {
          nextCheck = Math.min(nextCheck, now + EXTRA_INTERVAL);
          continue;
        }
        jobs.extra = reservation;
        reserved = true;
      }
      const work = {
        climate: async (previous, cause) => {
          const climate = await weatherClient.getCurrent(local(site), { reason: cause });
          if (!climate || (previous?.observedAt && stamp(climate.observedAt) < stamp(previous.observedAt))) {
            throw new Error("Observação meteorológica inválida");
          }
          return climate;
        },
        forecast: async (_, cause) => {
          const forecast = await weatherClient.getForecast(local(site), { reason: cause });
          if (forecast?.length !== 7) throw new Error("Previsão incompleta");
          return forecast;
        },
        solar: async (_, cause) => {
          const samples = (await weatherClient.getSolar(site, 1, { scheduled: true, reason: cause }))
            .filter(row => stamp(row.endAt) > schedule.midnight);
          if (!samples.some(row => row.kind === "forecast")) throw new Error("Previsão solar indisponível");
          return samples.map(({ endAt, irradiance }) => [endAt, irradiance]);
        },
        history: (previous, cause) => fillHistory(site, schedule.midnight, previous?.cursor ?? 0, now, cause),
      }[job];
      const sameDay = bounds(site.timezone, now).day(next) === schedule.today;
      const completed = extra && next - now <= SCHEDULE_OVERLAP && (job !== "forecast" || sameDay) ? next : slot;
      changed = await update(site, keys[job], job, slot, completed, work, reason) || changed;
      nextCheck = Math.min(nextCheck, now + 5000);
    }
    if (initial - lastCleanup >= HOUR) {
      await repository.pruneWeatherRegions(site.id, Object.values(keys), iso(initial - REGION_RETENTION));
      lastCleanup = initial;
    }
    return { changed, nextCheck };
  }

  function refresh(site, trigger = "scheduled") {
    running ??= run(site, trigger).finally(() => { running = undefined; });
    return running;
  }

  return { read, solar, refresh, state };
}

module.exports = { createInstallationWeather, keysFor };

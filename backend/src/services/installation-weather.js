const FRESH_MS = 10 * 60000;
const OBSERVATION_MAX_AGE_MS = 30 * 60000;

function createInstallationWeather({ repository, weatherClient, logger }) {
  let entry;
  let loading;
  let pending;
  let nextAttempt = 0;
  let lastFailure = false;
  let failures = 0;
  const keyFor = site => JSON.stringify([site.latitude, site.longitude, site.timezone, site.name]);

  async function restore(site) {
    const key = keyFor(site);
    if (loading?.key === key) return loading.task;
    if (entry?.key === key) return;
    const dateFormat = new Intl.DateTimeFormat("en-CA", { timeZone: site.timezone, year: "numeric", month: "2-digit", day: "2-digit" });
    entry = { key, snapshot: null, dateFormat };
    nextAttempt = 0;
    failures = 0;
    lastFailure = false;
    const restoring = entry;
    const task = repository.loadWeather(site.id, key).then(data => {
      restoring.snapshot = data;
    }).catch(() => {
      logger.error(JSON.stringify({ event: "weather_cache", operation: "read", category: "persistence_failed" }));
      if (entry === restoring) entry = undefined;
    }).finally(() => { if (loading?.task === task) loading = undefined; });
    loading = { key, task };
    return task;
  }

  function current() {
    const data = entry?.snapshot;
    const observedAt = Date.parse(data?.climate.observedAt);
    const stale = !!data && (lastFailure || Date.now() - Date.parse(data.fetchedAt) >= FRESH_MS ||
      Date.now() - observedAt >= OBSERVATION_MAX_AGE_MS);
    const status = { stale, fetchedAt: data?.fetchedAt ?? null, source: "Open-Meteo" };
    const today = data && entry.dateFormat.format(new Date());
    return {
      clima: data ? { ...data.climate, meteorologia: status } : null,
      previsao: data?.forecast.filter(day => !day.date_iso || day.date_iso > today) ?? [],
      meteorologia: status,
    };
  }

  function fetchWeather(site) {
    return weatherClient.getWeather({ lat: site.latitude, lon: site.longitude, cidade: site.name, timezone: site.timezone });
  }

  function due() {
    const now = Date.now();
    return !pending && now >= nextAttempt && !(now - Date.parse(entry?.snapshot?.fetchedAt) < FRESH_MS);
  }

  async function record(site, result) {
    await restore(site);
    if (keyFor(site) !== entry?.key || !result.clima || result.previsao?.length !== 7) return false;
    const target = entry;
    const snapshot = { climate: result.clima, forecast: result.previsao, fetchedAt: new Date().toISOString() };
    try {
      await repository.saveWeather(site.id, target.key, snapshot);
    } catch {
      logger.error(JSON.stringify({ event: "weather_cache", operation: "write", category: "persistence_failed" }));
      if (entry === target) {
        lastFailure = true;
        nextAttempt = Date.now() + 60000;
      }
      return false;
    }
    if (entry !== target || target.snapshot?.fetchedAt > snapshot.fetchedAt) return false;
    target.snapshot = snapshot;
    logger.info?.(JSON.stringify({ event: "weather_cache", operation: "write", category: "success", fetchedAt: snapshot.fetchedAt }));
    lastFailure = false;
    failures = 0;
    nextAttempt = 0;
    return true;
  }

  async function refresh(site) {
    await restore(site);
    if (keyFor(site) !== entry?.key) return false;
    if (pending) return pending;
    const now = Date.now();
    if (now < nextAttempt || now - Date.parse(entry.snapshot?.fetchedAt) < FRESH_MS) return false;
    const target = entry;
    pending = (async () => {
      let result;
      try {
        result = await fetchWeather(site);
        if (!result.clima || result.previsao?.length !== 7) throw new Error("Resposta incompleta.");
      } catch (error) {
        if (entry === target) {
          lastFailure = true;
          const delay = Math.min(300000, 30000 * 2 ** Math.min(failures++, 4));
          nextAttempt = Date.now() + Math.max(delay + Math.floor(Math.random() * 1000), (error.retryAfter || 0) * 1000);
          logger.info?.(JSON.stringify({
            event: "weather_cache", operation: "refresh", category: target.snapshot ? "serving_stale" : "unavailable",
            fetchedAt: target.snapshot?.fetchedAt ?? null, retryAt: new Date(nextAttempt).toISOString(),
          }));
        }
        return false;
      }
      if (entry !== target) return false;
      return record(site, result);
    })().finally(() => { pending = undefined; });
    return pending;
  }

  return { restore, current, due, refresh, fetchWeather, record };
}

module.exports = { createInstallationWeather };

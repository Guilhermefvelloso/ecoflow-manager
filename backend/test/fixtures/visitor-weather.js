// Deterministic Open-Meteo payloads for tests. No requests leave the test process.
const { bounds, HOUR } = require("../../src/services/solar");
const DAY = HOUR * 24;
const iso = value => new Date(value).toISOString();

function visitorWeatherPayload(raw) {
  const url = new URL(raw), params = url.searchParams;
  const timezone = params.get("timezone");
  const lat = Number(params.get("latitude"));
  const { today, first } = bounds(!timezone || timezone === "auto" ? "America/Sao_Paulo" : timezone);
  const midnight = first(today);
  if (url.hostname.startsWith("geocoding")) return { results: [
    { name: "Canoas", admin1: "Rio Grande do Sul", country: "Brasil", latitude: -29.91, longitude: -51.18, timezone: "America/Sao_Paulo" },
    { name: "Recife", admin1: "Pernambuco", country: "Brasil", latitude: -8.05, longitude: -34.88, timezone: "America/Recife" },
  ].filter(city => city.name.toLowerCase().includes(params.get("name").toLowerCase())) };
  if (params.has("current")) return { utc_offset_seconds: -10800, current: {
    temperature_2m: lat < -28 ? 18 : lat > -10 ? 31 : 24, relative_humidity_2m: 65, wind_speed_10m: 8, cloud_cover: 0,
    weather_code: 0, uv_index: 4, time: iso(Date.now() - 3 * HOUR).slice(0, 16),
  } };
  if (params.has("daily")) return { daily: {
    time: Array.from({ length: 8 }, (_, i) => iso(midnight + i * DAY).slice(0, 10)),
    temperature_2m_max: Array(8).fill(26), temperature_2m_min: Array(8).fill(17), weather_code: Array(8).fill(0),
    cloud_cover_mean: Array(8).fill(0), precipitation_sum: Array(8).fill(0),
  } };
  const variable = params.get("hourly");
  return { hourly: { time: Array.from({ length: 240 }, (_, i) => (midnight + (i + 1) * HOUR) / 1000),
    [variable]: Array(240).fill(lat < -28 ? 250 : 500) }, hourly_units: { [variable]: "W/m²" } };
}

module.exports = { visitorWeatherPayload };

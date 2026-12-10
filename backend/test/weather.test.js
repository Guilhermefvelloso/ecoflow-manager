const test = require("node:test");
const assert = require("node:assert/strict");
const https = require("node:https");
const { EventEmitter } = require("node:events");
const { createWeatherClient } = require("../weather");

const location = { lat: -22.6078, lon: -43.7094, cidade: "Paracambi" };

function forecast() {
  return {
    current: { temperature_2m: 28.4, relative_humidity_2m: 65, wind_speed_10m: 12.3, cloud_cover: 10, weather_code: 0 },
    daily: {
      time: ["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20", "2026-11-21", "2026-11-22", "2026-11-23"],
      temperature_2m_max: Array(8).fill(30.4),
      temperature_2m_min: Array(8).fill(20.2),
      weather_code: [0, 3, 61, 2, 45, 80, 95, 0],
      cloud_cover_mean: [10, 90, 70, 50, 30, 20, 0, 0],
      precipitation_sum: Array(8).fill(1.26),
    },
  };
}

test("mapeia clima e previsão preservando campos e datas retornadas pelo provedor", async () => {
  const source = forecast();
  source.secret = "campo externo não deve ser repassado";
  const original = structuredClone(source);
  let requested;
  const client = createWeatherClient({ requestJson: async (url) => { requested = new URL(url); return source; } });
  const result = await client.getWeather(location);
  assert.equal(requested.searchParams.get("timezone"), "America/Sao_Paulo");
  assert.equal(requested.searchParams.get("latitude"), String(location.lat));
  assert.deepEqual(result.clima, {
    temperatura: 28, descricao: "Céu limpo", icone: "01d", umidade: 65, vento: 12,
    nebulosidade: 10, cidade: "Paracambi", fator_geracao: 1,
  });
  assert.equal(result.previsao.length, 7);
  assert.deepEqual(result.previsao[0], {
    dia: "Ter", data: "17/11", date_iso: "2026-11-17", temp_max: 30, temp_min: 20, descricao: "Nublado", icone: "04d",
    nebulosidade: 90, fator_geracao: 0.25, geracao_est: null, chuva: 1.3,
  });
  assert.deepEqual(result.previsao.map((day) => day.fator_geracao), [0.25, 0.5, 0.7, 0.85, 1, 1, 1]);
  assert.equal(result.secret, undefined);
  assert.deepEqual(source, original);
});

test("busca de cidade retorna somente nome e coordenadas sem alterar consultas seguintes", async () => {
  const requests = [];
  const client = createWeatherClient({ requestJson: async (url) => {
    requests.push(new URL(url));
    return url.includes("geocoding-api")
      ? { results: [{ name: "Niterói", admin1: "Rio de Janeiro", latitude: -22.88, longitude: -43.1, extra: true }] }
      : forecast();
  } });
  assert.deepEqual(await client.findCity("Niterói & Rio"), { cidade: "Niterói, Rio de Janeiro", lat: -22.88, lon: -43.1 });
  const result = await client.getWeather(location);
  assert.equal(requests[0].searchParams.get("name"), "Niterói & Rio");
  assert.equal(requests[1].searchParams.get("latitude"), String(location.lat));
  assert.equal(result.clima.cidade, "Paracambi");
});

test("preserva índice UV zero e usa o fuso retornado para a cidade consultada", async () => {
  const source = forecast();
  source.timezone = "Europe/Lisbon";
  Object.assign(source.current, { uv_index:0, time:"2026-11-16T05:00" });
  const client = createWeatherClient({ requestJson:async () => source });
  const result = await client.getWeather({lat:38.72, lon:-9.14, cidade:"Lisboa", timezone:"auto"});
  assert.equal(result.timezone, "Europe/Lisbon");
  assert.equal(result.clima.indice_uv, 0);
  assert.equal(result.clima.hora_local, source.current.time);
});

test("sugestões usam o cache do geocoding e preservam apenas fusos válidos", async () => {
  const requests = [];
  const client = createWeatherClient({ requestJson: async url => {
    requests.push(new URL(url));
    return { results: [
      { name: "Niterói", admin1: "Rio de Janeiro", latitude: -22.88, longitude: -43.1, timezone: "America/Sao_Paulo" },
      { name: "Outra cidade", latitude: -21, longitude: -42, timezone: "America/Invalida" },
    ] };
  } });
  const expected = [
    { cidade: "Niterói, Rio de Janeiro", lat: -22.88, lon: -43.1, timezone: "America/Sao_Paulo" },
    { cidade: "Outra cidade", lat: -21, lon: -42, timezone: null },
  ];
  assert.deepEqual(await Promise.all([client.findCities("Niterói"), client.findCities("Niterói")]), [expected, expected]);
  assert.deepEqual(await client.findCities("Niterói"), expected);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].hostname, "geocoding-api.open-meteo.com");
  assert.equal(requests[0].searchParams.get("count"), "5");
});

test("respeita a pausa do provedor entre consultas meteorológicas de cidades distintas", async () => {
  let requests = 0;
  const client = createWeatherClient({ requestJson:async () => {
    requests++;
    throw Object.assign(new Error(), {retryAfter:60});
  } });
  await assert.rejects(client.getWeather(location), {statusCode:502, retryAfter:60});
  await assert.rejects(client.getWeather({...location, lat:1}), e => e.statusCode === 502 && e.retryAfter > 0);
  assert.equal(requests,1);
});

test("consultas concorrentes não compartilham cidade nem objetos de resultado", async () => {
  const pending = new Map();
  const client = createWeatherClient({ requestJson: (url) => new Promise((resolve) => {
    pending.set(new URL(url).searchParams.get("latitude"), resolve);
  }) });
  const first = client.getWeather(location);
  const second = client.getWeather({ lat: 1, lon: 2, cidade: "Outra cidade" });
  assert.equal(pending.has("1"), false);
  pending.get(String(location.lat))(forecast());
  const firstResult = await first;
  pending.get("1")(forecast());
  const secondResult = await second;
  secondResult.previsao[0].temp_max = 99;
  assert.equal(firstResult.clima.cidade, "Paracambi");
  assert.equal(secondResult.clima.cidade, "Outra cidade");
  assert.equal(firstResult.previsao[0].temp_max, 30);
});

test("busca sem resultados usa 404 e resposta inválida usa 502", async () => {
  for (const response of [{}, { results: [] }]) {
    const client = createWeatherClient({ requestJson: async () => response });
    await assert.rejects(client.findCity("Inexistente"), { statusCode: 404, message: "Cidade não encontrada" });
  }
  for (const response of [null, { error: true, reason: "erro externo" }, { results: "invalid" }, { results: [{ name: "Cidade", latitude: Infinity, longitude: 0 }] }]) {
    const client = createWeatherClient({ requestJson: async () => response });
    await assert.rejects(client.findCity("Cidade"), { statusCode: 502 });
  }
});

test("rejeita valores não finitos, campos ausentes, arrays incompletos e datas inválidas", async () => {
  const mutations = [
    (data) => { data.current.temperature_2m = NaN; },
    (data) => { data.current.cloud_cover = "10"; },
    (data) => { data.current.relative_humidity_2m = 101; },
    (data) => { delete data.daily.precipitation_sum; },
    (data) => { data.daily.weather_code.pop(); },
    (data) => { data.daily.time[1] = "2026-02-30"; },
    (data) => { data.daily.temperature_2m_max[1] = null; },
  ];
  for (const mutate of mutations) {
    const response = forecast();
    mutate(response);
    const client = createWeatherClient({ requestJson: async () => response });
    await assert.rejects(client.getWeather(location), { statusCode: 502 });
  }
});

test("normaliza erros externos sem expor detalhes internos", async () => {
  for (const statusCode of [undefined, 403, 500, 504]) {
    const client = createWeatherClient({ requestJson: async () => {
      throw Object.assign(new Error("segredo interno do provedor"), { statusCode });
    } });
    for (const request of [() => client.getWeather(location), () => client.findCity("Paracambi")]) {
      await assert.rejects(request(), (error) => {
        assert.equal(error.statusCode, statusCode === 504 ? 504 : 502);
        assert.equal(error.message.includes("segredo"), false);
        return true;
      });
    }
  }
});

function mockTransport(t, { statusCode = 200, body, error, hang = false, headers = {} }) {
  let destroyed = false;
  t.mock.method(https, "get", (url, onResponse) => {
    const request = new EventEmitter();
    request.destroy = () => { destroyed = true; };
    queueMicrotask(() => {
      if (error) { request.emit("error", error); return; }
      if (hang) return;
      const response = new EventEmitter();
      response.statusCode = statusCode;
      response.headers = headers;
      response.resume = () => {};
      onResponse(response);
      response.emit("data", Buffer.from(body ?? JSON.stringify(forecast())));
      response.emit("end");
    });
    return request;
  });
  return { isDestroyed: () => destroyed };
}

test("Retry-After em data HTTP sobrevive a outro cliente com o mesmo repositório", async t => {
  const { createMemoryRepository } = require("../src/repositories/memory-repository");
  const at = Date.parse("2026-12-05T20:00:00Z");
  t.mock.timers.enable({ apis: ["Date"], now: at });
  const repository = createMemoryRepository();
  const events = [];
  const fake = mockTransport(t, { statusCode: 429, headers: { "retry-after": new Date(at + 90000).toUTCString() } });
  const client = createWeatherClient({ repository, logger: { error: event => events.push(JSON.parse(event)) } });
  await assert.rejects(client.getWeather(location), { statusCode: 502, retryAfter: 90 });
  assert.equal(fake.isDestroyed(), true);
  assert.deepEqual(events.map(({ operation, category, status, retryAfter }) => ({ operation, category, status, retryAfter })),
    [{ operation: "weather", category: "rate_limit", status: 429, retryAfter: 90 }]);
  assert.equal(events[0].receivedRetryAfterSeconds, 90);
  let calls = 0;
  const restarted = createWeatherClient({ repository, requestJson: async () => { calls++; return forecast(); } });
  await assert.rejects(restarted.getWeather(location), { category: "backoff", retryAfter: 90 });
  assert.equal(calls, 0);
  t.mock.timers.setTime(at + 91000);
  assert.equal((await restarted.getWeather(location)).previsao.length, 7);
  assert.equal(calls, 1);
  assert.deepEqual((await repository.weatherRequestSummary(new Date(at).toISOString())).map(row => [row.category, row.estimatedUnits]),
    [["http_429", 0], ["provider_backoff", 0], ["http_success", 1.1]]);
});

test("falha transitória tem uma retentativa deduplicada e logs sem URL nem corpo", async () => {
  const events = [], delays = [];
  let calls = 0;
  const client = createWeatherClient({
    requestJson: async () => {
      if (++calls === 1) throw new Error("https://host.example/?senha=segredo");
      return forecast();
    },
    pause: async duration => { delays.push(duration); },
    logger: { error: event => events.push(JSON.parse(event)), info: event => events.push(JSON.parse(event)) },
  });
  const result = await Promise.all([client.getWeather(location), client.getWeather(location)]);
  assert.equal(result.length, 2);
  assert.equal(calls, 2);
  assert.ok(delays[0] >= 250 && delays[0] < 500);
  assert.deepEqual(events.map(({ category, attempt }) => [category, attempt]),
    [["request_deduplicated", 0], ["network", 1], ["success", 2]]);
  assert.equal(events.at(-1).estimatedUnits, 1.1);
  assert.equal(events.at(-1).reason, "retry");
  assert.doesNotMatch(JSON.stringify(events), /segredo|latitude|Paracambi|https:\/\//);
});

test("transporte HTTPS interpreta JSON válido", async (t) => {
  mockTransport(t, {});
  assert.equal((await createWeatherClient().getWeather(location)).previsao.length, 7);
});

test("transporte HTTPS rejeita erro HTTP, JSON inválido e resposta maior que 1 MB", async (t) => {
  for (const scenario of [{ statusCode: 429 }, { body: "not-json" }, { body: "x".repeat(1024 * 1024 + 1) }, { error: new Error("network secret") }]) {
    const transport = mockTransport(t, scenario);
    await assert.rejects(createWeatherClient().getWeather(location), { statusCode: 502 });
    assert.equal(transport.isDestroyed(), true);
    t.mock.restoreAll();
  }
});

test("transporte HTTPS encerra requisição após 8 segundos e retorna 504", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const transport = mockTransport(t, { hang: true });
  const request = createWeatherClient({ retries: 0 }).getWeather(location);
  const rejection = assert.rejects(request, { statusCode: 504, message: "O serviço de clima demorou para responder" });
  t.mock.timers.tick(8000);
  await rejection;
  assert.equal(transport.isDestroyed(), true);
});

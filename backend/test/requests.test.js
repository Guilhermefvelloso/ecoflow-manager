const test = require("node:test");
const assert = require("node:assert/strict");
const { iso, ingestion, historyOptions, maintenance } = require("../src/validation/requests");

const installationId = "00000000-0000-4000-8000-000000000001";
const deviceId = "A0000000-0000-4000-8000-000000000002";
const reading = { tensao: 40, corrente: 5, potencia: 200, temperatura: 35 };
const intervention = { description: "Limpeza dos módulos", performedAt: "2026-11-22" };

test("horário ISO valida o calendário antes de normalizar para UTC", () => {
  for (const value of [
    "2026-02-30T12:00:00Z", "2026-02-29T12:00:00-03:00", "2026-04-31T12:00:00Z",
    "2026-00-01T12:00:00Z", "2026-13-01T12:00:00Z", "2026-11-00T12:00:00Z",
    "2026-11-22T24:00:00Z", "2026-11-22T12:60:00Z", "2026-11-22T12:00:60Z",
    "2026-11-22T12:00:00+24:00", "2026-11-22T12:00:00-03:60",
    "2026-11-22T12:00:00", "2026-11-22", "2026-11-22T12:00:00.1234Z",
    null, undefined, 0, [], {},
  ]) assert.throws(() => iso(value), { statusCode: 400 }, JSON.stringify(value));
});

test("horário ISO aceita ano bissexto, milissegundos e offsets que cruzam o dia", () => {
  assert.equal(iso("2024-02-29T23:30:00-03:00"), "2024-03-01T02:30:00.000Z");
  assert.equal(iso("2026-01-01T00:15:00+05:30"), "2025-12-31T18:45:00.000Z");
  assert.equal(iso("2026-11-22T12:00:00.1Z"), "2026-11-22T12:00:00.100Z");
  assert.equal(iso("2026-11-22T12:00:00.123-03:00"), "2026-11-22T15:00:00.123Z");
});

test("ingestão e consulta de histórico recusam datas impossíveis", () => {
  const impossible = "2026-02-30T12:00:00Z";
  assert.throws(() => ingestion({ ...reading, medido_em: impossible }), { statusCode: 400 });
  for (const key of ["from", "to"]) {
    assert.throws(() => historyOptions({ [key]: impossible }, "real"), { statusCode: 400 });
  }
  assert.deepEqual(historyOptions({ from: "2026-02-28T23:00:00-03:00", to: "2026-03-01T03:00:00Z" }, "real"), {
    source: "real", limit: 100, offset: 0, from: "2026-03-01T02:00:00.000Z", to: "2026-03-01T03:00:00.000Z",
  });
});

test("manutenção aceita instalação inteira somente com dispositivo ausente ou nulo", () => {
  for (const body of [intervention, { ...intervention, deviceId: null }]) {
    assert.equal(maintenance(body, installationId).deviceId, null);
  }
  assert.equal(maintenance({ ...intervention, deviceId }, installationId).deviceId, deviceId.toLowerCase());
  for (const invalid of [false, true, 0, 1, "", " ", [], {}]) {
    assert.throws(() => maintenance({ ...intervention, deviceId: invalid }, installationId), { statusCode: 400 }, JSON.stringify(invalid));
  }
});

test("data civil de manutenção permanece sem conversão de fuso e rejeita calendário inválido", () => {
  assert.equal(maintenance({ ...intervention, performedAt: "2024-02-29" }, installationId).performedAt, "2024-02-29");
  for (const performedAt of ["2026-02-29", "2026-02-30", "2026-04-31", "2026-11-22T00:00:00Z"]) {
    assert.throws(() => maintenance({ ...intervention, performedAt }, installationId), { statusCode: 400 });
  }
});

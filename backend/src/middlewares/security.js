const { timingSafeEqual } = require("node:crypto");

// Limites de plausibilidade do contrato atual, não substituem calibração física.
const TELEMETRY_LIMITS = Object.freeze({
  tensao: [0, 1500],
  corrente: [0, 100],
  potencia: [0, 150000],
  temperatura: [-50, 150],
});
const SCENARIOS = new Set(["nublado", "ceu_limpo", "falha_painel", "reset"]);

function requireKey(header, expected) {
  if (typeof expected !== "string" || !expected) throw new Error("Credencial não configurada.");
  const expectedBuffer = Buffer.from(expected);
  return (req, res, next) => {
    const received = req.get(header);
    const buffer = typeof received === "string" ? Buffer.from(received) : Buffer.alloc(0);
    if (buffer.length !== expectedBuffer.length || !timingSafeEqual(buffer, expectedBuffer)) {
      return res.status(401).json({ erro: "Credencial inválida ou ausente." });
    }
    next();
  };
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validateTelemetry(body) {
  if (!isRecord(body)) return ["O corpo deve ser um objeto JSON."];
  const errors = [];
  for (const key of Object.keys(body)) {
    if (!Object.hasOwn(TELEMETRY_LIMITS, key)) errors.push(`Campo não permitido: ${key}.`);
  }
  for (const [key, [min, max]] of Object.entries(TELEMETRY_LIMITS)) {
    const value = body[key];
    if (!Object.hasOwn(body, key) || typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
      errors.push(`${key} deve ser um número finito entre ${min} e ${max}.`);
    }
  }
  return errors;
}

function validScenario(body) {
  return isRecord(body) && Object.keys(body).every(k => k === "cenario" || k === "hora") && SCENARIOS.has(body.cenario)
    && (body.hora === undefined || (typeof body.hora === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(body.hora)));
}

function requireJson(req, res, next) {
  if (!req.is("application/json")) return res.status(415).json({ erro: "Utilize Content-Type: application/json." });
  next();
}

module.exports = { requireKey, validateTelemetry, validScenario, requireJson };

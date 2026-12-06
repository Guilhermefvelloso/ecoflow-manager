const { createHash, timingSafeEqual } = require("node:crypto");

const MAX_FAILURES = 5;
const WINDOW_MS = 5 * 60 * 1000;

function requireSimulationPassword(digest) {
  const expected = digest ? Buffer.from(digest, "hex") : null;
  let failures = 0;
  let expiresAt = 0;

  function tooManyAttempts(res, now) {
    res.set("Retry-After", String(Math.ceil((expiresAt - now) / 1000)));
    return res.status(429).json({ erro: "Muitas tentativas de simulação. Aguarde antes de tentar novamente." });
  }

  // As três rotas compartilham a mesma senha e a mesma janela. O limite
  // não depende de cabeçalhos de IP, que podem variar atrás de um proxy.
  return (req, res, next) => {
    if (!expected) return res.status(503).json({ erro: "Simulação indisponível." });
    const password = req.get("X-Simulation-Password");
    if (!password) return res.status(401).json({ erro: "Senha de simulação inválida ou ausente." });
    const now = Date.now();
    if (now >= expiresAt) failures = 0;
    if (failures >= MAX_FAILURES) return tooManyAttempts(res, now);

    const actual = createHash("sha256").update(password).digest();
    if (timingSafeEqual(actual, expected)) {
      failures = 0;
      return next();
    }
    failures++;
    if (failures === 1 || failures === MAX_FAILURES) expiresAt = now + WINDOW_MS;
    if (failures === MAX_FAILURES) return tooManyAttempts(res, now);
    return res.status(401).json({ erro: "Senha de simulação inválida ou ausente." });
  };
}

module.exports = { requireSimulationPassword };

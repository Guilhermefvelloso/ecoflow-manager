const WINDOW = 60000;

function requestLimit({ perOrigin, total }) {
  let window = 0, count = 0;
  const origins = new Map();
  return (req, res, next) => {
    const now = Date.now();
    if (now >= window) {
      window = now + WINDOW;
      count = 0;
      origins.clear();
    }
    // Behind a proxy sockets may share the same address. Client headers never raise the limit.
    const origin = req.socket.remoteAddress ?? "unknown";
    const attempts = origins.get(origin) ?? 0;
    if (count >= total || attempts >= perOrigin) {
      res.set("Retry-After", String(Math.max(1, Math.ceil((window - now) / 1000))));
      return res.status(429).json({ erro: "Muitas solicitações. Aguarde antes de tentar novamente." });
    }
    count++;
    origins.set(origin, attempts + 1);
    next();
  };
}

function weatherConcurrency(max = 6) {
  let active = 0;
  return handler => async (req, res) => {
    if (active >= max) {
      res.set("Retry-After", "5");
      return res.status(429).json({ erro: "Consultas públicas em andamento. Tente novamente em instantes." });
    }
    active++;
    try { return await handler(req, res); }
    finally { active--; }
  };
}

module.exports = { requestLimit, weatherConcurrency };

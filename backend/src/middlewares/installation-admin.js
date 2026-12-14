const { createHash, randomBytes } = require("node:crypto");

const TTL = 5 * 60000;
const MAX_SESSIONS = 128;
const digest = key => createHash("sha256").update(key).digest("hex");

function installationAdmin(requireAdminKey, clock = () => Date.now()) {
  const sessions = new Map();
  function removeExpired(now) {
    for (const [key, expires] of sessions) if (expires <= now) sessions.delete(key);
  }
  function sessionKey(req) {
    const key = req.get("x-installation-session");
    return typeof key === "string" && /^[A-Za-z0-9_-]{43}$/.test(key) ? digest(key) : null;
  }
  return {
    open(req, res) {
      const now = clock();
      removeExpired(now);
      if (sessions.size >= MAX_SESSIONS) sessions.delete(sessions.keys().next().value);
      const token = randomBytes(32).toString("base64url");
      sessions.set(digest(token), now + TTL);
      res.json({ token, expiresInSeconds: TTL / 1000 });
    },
    close(req, res) {
      sessions.delete(sessionKey(req));
      res.status(204).end();
    },
    authorize(req, res, next) {
      if (!req.get("x-installation-session")) return requireAdminKey(req, res, next);
      const key = sessionKey(req), now = clock();
      removeExpired(now);
      if (!sessions.has(key)) return res.status(401).json({ erro: "Acesso administrativo expirado ou inválido." });
      next();
    },
  };
}

module.exports = { installationAdmin };

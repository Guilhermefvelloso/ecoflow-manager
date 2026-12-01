function httpError(statusCode, message) {
  return Object.assign(new Error(message), { statusCode, publicMessage: message });
}
const asyncRoute = handler => (req, res, next) => Promise.resolve().then(() => handler(req, res)).catch(next);
function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);
  if (error.type === "entity.too.large") return res.status(413).json({ erro: "Corpo da requisição excede 8 KB." });
  if (error.type === "entity.parse.failed") return res.status(400).json({ erro: "JSON inválido." });
  if (error instanceof URIError) return res.status(400).json({ erro: "URL inválida." });
  if (error.status === 415) return res.status(415).json({ erro: "Codificação não suportada." });
  const messages = {
    400: "Dados ou relacionamentos inválidos.", 401: "Credencial inválida ou ausente.",
    403: "Operação não autorizada.", 404: "Registro ou cidade não encontrados.",
    409: "Conflito com um registro existente.", 502: "Serviço meteorológico indisponível ou com resposta inválida.",
    503: "Persistência indisponível. Tente novamente.", 504: "Tempo limite do serviço meteorológico excedido.",
  };
  const status = Object.hasOwn(messages, error.statusCode) ? error.statusCode : 500;
  if (status === 502 && Number.isInteger(error.retryAfter)) {
    res.set("Retry-After", String(error.retryAfter));
    res.set("Access-Control-Expose-Headers", "Retry-After");
  }
  res.status(status).json({ erro: error.publicMessage || messages[status] || "Erro interno ao processar a requisição." });
}
module.exports = { httpError, asyncRoute, errorHandler };

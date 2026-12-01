class StartupConfigError extends Error {
  constructor(variable, message, code = "CONFIG_INVALID") {
    super(message);
    this.variable = variable;
    this.code = code;
  }
}

class BootstrapError extends Error {
  constructor(operation, cause, rollbackError) {
    super("Falha ao inicializar os registros padrão.", { cause });
    this.operation = operation;
    this.statusCode = cause.statusCode ?? 503;
    this.rollbackError = rollbackError;
  }
}

// Somente códigos conhecidos. Mensagens do driver e valores de configuração
// podem conter credenciais, parâmetros SQL, hosts ou dados do certificado.
const errorCodes = new Set([
  "08001", "08003", "08004", "08006", "08P01", "22023", "23502", "23503", "23505", "23514",
  "25006", "28000", "28P01", "3D000", "3F000", "40001", "40P01", "42501", "42703", "42P01",
  "53000", "53300", "55P03", "57014", "57P01", "57P02", "57P03", "XX000",
  "EACCES", "EADDRINUSE", "EADDRNOTAVAIL", "EAGAIN", "EAI_AGAIN", "ECONNREFUSED", "ECONNRESET",
  "EHOSTUNREACH", "EINVAL", "ENETUNREACH", "ENOENT", "ENOTFOUND", "EPIPE", "ETIMEDOUT",
  "CERT_HAS_EXPIRED", "CERT_NOT_YET_VALID", "DEPTH_ZERO_SELF_SIGNED_CERT", "ERR_TLS_CERT_ALTNAME_INVALID",
  "SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "BOOTSTRAP_DEVICE_CONFLICT", "BOOTSTRAP_DEMO_CONFLICT",
]);
const driverCodes = new Map([
  ["Connection terminated due to connection timeout", "PG_CONNECTION_TIMEOUT"],
  ["timeout exceeded when trying to connect", "PG_CONNECTION_TIMEOUT"],
  ["timeout expired", "PG_CONNECTION_TIMEOUT"],
  ["Query read timeout", "PG_QUERY_TIMEOUT"],
  ["Connection terminated unexpectedly", "PG_CONNECTION_LOST"],
  ["The server does not support SSL connections", "PG_TLS_UNAVAILABLE"],
]);

function safeErrorCode(error) {
  for (let current = error, depth = 0; current && depth < 5; current = current.cause, depth++) {
    if (errorCodes.has(current.code)) return current.code;
    if (driverCodes.has(current.message)) return driverCodes.get(current.message);
  }
  return "UNKNOWN";
}

function logStartupFailure(logger, stage, error) {
  if (error instanceof StartupConfigError) {
    logger.error(`[Inicialização] etapa=${stage} variavel=${error.variable} codigo=${error.code}`);
    return;
  }
  const operation = error instanceof BootstrapError ? ` operacao=${error.operation}` : "";
  const rollback = error instanceof BootstrapError && error.rollbackError ? ` rollback=${safeErrorCode(error.rollbackError)}` : "";
  logger.error(`[Inicialização] etapa=${stage}${operation} codigo=${safeErrorCode(error)}${rollback}`);
}

module.exports = { BootstrapError, StartupConfigError, logStartupFailure };

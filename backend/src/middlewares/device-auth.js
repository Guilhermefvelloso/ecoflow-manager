const { createHash } = require("node:crypto");
const { httpError } = require("./errors");
function deviceAuthentication(repository) {
  return (req, res, next) => {
    const key = req.get("x-api-key");
    if (typeof key !== "string" || !/^[A-Za-z0-9_-]{32,256}$/.test(key)) return next(httpError(401, "Credencial inválida ou ausente."));
    repository.findDeviceByCredentialHash(createHash("sha256").update(key).digest("hex"))
      .then(device => {
        if (!device || !device.active || device.source !== "real") throw httpError(401, "Credencial inválida ou ausente.");
        req.device = device;
        next();
      }).catch(next);
  };
}
module.exports = { deviceAuthentication };

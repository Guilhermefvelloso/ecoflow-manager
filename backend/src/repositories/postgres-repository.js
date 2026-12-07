const { randomUUID } = require("node:crypto");
const { BootstrapError } = require("../startup-diagnostics");
const { mapRow, pagination, sourceValue, sameMeasurement, measurementInput, defaultRecords, repositoryError, validateTelemetryAlerts } = require("./shared");

function createPostgresRepository(pool) {
  async function connect() {
    try { return await pool.connect(); }
    catch (error) { throw repositoryError(503, "Persistência indisponível. Tente novamente.", error); }
  }
  async function query(sql, values = [], client = pool) {
    try { return await client.query(sql, values); }
    catch (error) {
      if (error.code === "23505") throw repositoryError(409, "Registro já existente.", error);
      if (["23503", "23514", "23502", "22P02", "22003", "22007", "22008", "22001"].includes(error.code)) {
        throw repositoryError(400, "Registro inválido ou relacionamento incompatível.", error);
      }
      throw repositoryError(503, "Persistência indisponível. Tente novamente.", error);
    }
  }
  const one = async (sql, values, client) => mapRow((await query(sql, values, client)).rows[0]);
  const many = async (sql, values) => (await query(sql, values)).rows.map(mapRow);

  async function insertInstallation(input, client = pool, ignoreConflict = false) {
    return one(`INSERT INTO installations(id,name,timezone,latitude,longitude,installed_power_w,tariff_per_kwh,investment,tilt_deg,azimuth_deg,performance_ratio)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ${ignoreConflict ? "ON CONFLICT (id) DO NOTHING" : ""} RETURNING *`,
    [input.id || randomUUID(), input.name, input.timezone || "America/Sao_Paulo", input.latitude, input.longitude,
      input.installedPowerW, input.tariffPerKwh ?? 0.95, input.investment ?? 0, input.tiltDeg ?? null, input.azimuthDeg ?? null, input.performanceRatio ?? 0.85], client);
  }

  async function insertDevice(input, client = pool, ignoreConflict = false) {
    return one(`INSERT INTO devices(id,installation_id,name,kind,source,credential_hash,active)
      VALUES ($1,$2,$3,$4,$5,$6,$7) ${ignoreConflict ? "ON CONFLICT (id) DO NOTHING" : ""} RETURNING *`,
    [input.id || randomUUID(), input.installationId, input.name, input.kind || "sensor", sourceValue(input.source),
      input.credentialHash ?? null, input.active ?? true], client);
  }

  async function insertMeasurement(input, client) {
    const item = measurementInput(input);
    // Mantém o vínculo estável até o commit, inclusive em reenvios concorrentes.
    const device = await one(`SELECT id FROM devices
      WHERE id = $1 AND installation_id = $2 AND source = $3 FOR KEY SHARE`,
    [item.deviceId, item.installationId, item.source], client);
    if (!device) throw repositoryError(400, "Dispositivo inexistente ou incompatível com a instalação ou origem.");

    const created = await one(`INSERT INTO measurements(id,installation_id,device_id,source,measured_at,received_at,voltage_v,current_a,power_w,temperature_c,sequence,time_basis)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      ON CONFLICT (device_id,source,measured_at) DO NOTHING RETURNING *`,
    [item.id, item.installationId, item.deviceId, item.source, item.measuredAt, item.receivedAt, item.voltageV, item.currentA, item.powerW, item.temperatureC, item.sequence, item.timeBasis], client);
    if (created) return { measurement: created, created: true };
    const existing = await one("SELECT * FROM measurements WHERE device_id = $1 AND source = $2 AND measured_at = $3", [item.deviceId, item.source, item.measuredAt], client);
    if (!existing || !sameMeasurement(existing, item)) throw repositoryError(409, "Já existe outra medição para esse dispositivo e horário.");
    return { measurement: existing, created: false };
  }

  function insertAlert(input, client = pool) {
    return one(`INSERT INTO alerts(id,installation_id,device_id,source,severity,message,status,created_at,resolved_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [input.id || randomUUID(), input.installationId, input.deviceId ?? null, sourceValue(input.source), input.severity,
      input.message, input.status || "active", input.createdAt || new Date().toISOString(), input.resolvedAt ?? null], client);
  }

  const repository = {
    async initializeDefaults(options) {
      let operation = "default_records";
      let client;
      let discard;
      try {
        const records = defaultRecords(options);
        operation = "connect";
        client = await connect();
        operation = "begin";
        await client.query("BEGIN");
        operation = "insert_installation";
        await insertInstallation(records.installation, client, true);
        operation = "insert_device";
        await insertDevice(records.device, client, true);
        operation = "insert_demo_device";
        await insertDevice(records.demoDevice, client, true);
        operation = "read_device";
        const device = await one("SELECT * FROM devices WHERE id = $1 FOR UPDATE", [records.device.id], client);
        if (device?.installationId !== options.installationId || device.source !== "real") {
          throw Object.assign(repositoryError(409, "Dispositivo padrão incompatível."), { code: "BOOTSTRAP_DEVICE_CONFLICT" });
        }
        operation = "read_demo_device";
        const demo = await one("SELECT * FROM devices WHERE id = $1", [records.demoDevice.id], client);
        if (demo?.installationId !== options.installationId || demo.source !== "simulated") {
          throw Object.assign(repositoryError(409, "Dispositivo de simulação incompatível."), { code: "BOOTSTRAP_DEMO_CONFLICT" });
        }
        // Rotação da chave de bootstrap atualiza somente o dispositivo real padrão.
        operation = "update_device_credential";
        await query("UPDATE devices SET credential_hash = $1 WHERE id = $2", [records.device.credentialHash, records.device.id], client);
        operation = "commit";
        await client.query("COMMIT");
        return records;
      } catch (error) {
        let rollbackError;
        if (client) {
          try { await client.query("ROLLBACK"); }
          catch (failure) { rollbackError = discard = failure; }
        }
        throw new BootstrapError(operation, error, rollbackError);
      } finally { client?.release(discard); }
    },
    getInstallation: id => one("SELECT * FROM installations WHERE id = $1", [id]),
    listInstallations: () => many("SELECT * FROM installations ORDER BY created_at, id", []),
    createInstallation: input => insertInstallation(input),
    getDevice: id => one("SELECT * FROM devices WHERE id = $1", [id]),
    listDevices(installationId, { source } = {}) {
      const values = [installationId];
      let filter = "";
      if (source !== undefined) { values.push(sourceValue(source)); filter = " AND source = $2"; }
      return many("SELECT * FROM devices WHERE installation_id = $1" + filter + " ORDER BY created_at, id", values);
    },
    createDevice: input => insertDevice(input),
    findDeviceByCredentialHash: hash => one("SELECT * FROM devices WHERE credential_hash = $1 AND active = true AND source = 'real'", [hash]),
    insertMeasurement: input => repository.saveTelemetry(input),
    async saveTelemetry(input, alerts = []) {
      const client = await connect();
      try {
        await client.query("BEGIN");
        const result = await insertMeasurement(input, client);
        if (result.created) {
          validateTelemetryAlerts(result.measurement, alerts);
          for (const alert of alerts) await insertAlert(alert, client);
        }
        await client.query("COMMIT");
        return result;
      } catch (error) { await client.query("ROLLBACK"); throw error; }
      finally { client.release(); }
    },
    latestMeasurements(installationId, source = "real") {
      return many(`SELECT DISTINCT ON (device_id) * FROM measurements
        WHERE installation_id = $1 AND source = $2 ORDER BY device_id, measured_at DESC, received_at DESC`, [installationId, sourceValue(source)]);
    },
    listMeasurements(installationId, options = {}) {
      const { limit, offset } = pagination(options);
      const values = [installationId, sourceValue(options.source)];
      let filter = "installation_id = $1 AND source = $2";
      for (const [key, expression] of [["from", "measured_at >="], ["to", "measured_at <="], ["deviceId", "device_id ="]]) {
        if (options[key] !== undefined) { values.push(options[key]); filter += " AND " + expression + " $" + values.length; }
      }
      values.push(limit, offset);
      return many("SELECT * FROM measurements WHERE " + filter + " ORDER BY measured_at DESC, id DESC LIMIT $" + (values.length - 1) + " OFFSET $" + values.length, values);
    },
    resolveSimulationFault(site,device,msg) {
      return query("UPDATE alerts SET status='resolved',resolved_at=greatest(now(),created_at) WHERE installation_id=$1 AND device_id=$2 AND source='simulated' AND message=$3 AND status='active'",[site,device,msg]);
    },
    insertAlert: input => insertAlert(input),
    listAlerts(installationId, options = {}) {
      const { limit, offset } = pagination(options);
      return many("SELECT * FROM alerts WHERE installation_id = $1 AND source = $2 ORDER BY created_at DESC,id DESC LIMIT $3 OFFSET $4", [installationId, sourceValue(options.source), limit, offset]);
    },
    integratedEnergy(site, device, source, from, to) {
      return one(`WITH samples AS (
        SELECT measured_at AS t, power_w AS p,
               lag(measured_at) OVER ordered AS previous_t, lag(power_w) OVER ordered AS previous_p
        FROM measurements
        WHERE installation_id = $1 AND device_id = $2 AND source = $3
          AND measured_at BETWEEN $4::timestamptz - interval '5 minutes'
                              AND least(now(), $5::timestamptz + interval '5 minutes')
        WINDOW ordered AS (ORDER BY measured_at)
      ), clipped AS (
        SELECT p, previous_p, extract(epoch FROM t - previous_t)::float8 AS gap,
               extract(epoch FROM greatest(previous_t, $4::timestamptz) - previous_t)::float8 AS left_s,
               extract(epoch FROM least(t, $5::timestamptz) - previous_t)::float8 AS right_s
        FROM samples
        WHERE t > previous_t AND t - previous_t <= interval '5 minutes'
          AND t > $4 AND previous_t < $5
      )
      SELECT sum((previous_p + (p - previous_p) * (left_s + right_s) / (2 * gap)) *
                 (right_s - left_s)) / 3600000 AS "kWh",
             coalesce(sum(right_s - left_s), 0) AS seconds FROM clipped`,
      [site, device, source, new Date(from).toISOString(), new Date(to).toISOString()]);
    },
    async saveSolar(id, rows, client) {
      await query(`INSERT INTO solar_estimates(installation_id,end_at,kind,generated_at,power_w,irradiance,assumptions)
        SELECT $1,r."endAt",r.kind,r."generatedAt",r."powerW",r.irradiance,r.assumptions FROM jsonb_to_recordset($2::jsonb)
        AS r("endAt" timestamptz,kind text,"generatedAt" timestamptz,"powerW" float8,irradiance float8,assumptions jsonb)
        ON CONFLICT (installation_id,end_at,kind) DO UPDATE SET generated_at=excluded.generated_at,power_w=excluded.power_w,
        irradiance=excluded.irradiance,assumptions=excluded.assumptions WHERE solar_estimates.generated_at < excluded.generated_at`,
      [id, JSON.stringify(rows)], client);
    },
    latestSolar(id) {
      return many(`SELECT end_at,kind,generated_at,power_w,irradiance,assumptions FROM solar_estimates WHERE installation_id=$1
        AND generated_at=(SELECT coalesce(max(generated_at) FILTER (WHERE kind='forecast'), max(generated_at))
                          FROM solar_estimates WHERE installation_id=$1) ORDER BY end_at`,[id]);
    },
    solarHistory(id, assumptions, from) {
      return many(`SELECT end_at,kind,generated_at,power_w,irradiance,assumptions FROM solar_estimates
        WHERE installation_id=$1 AND kind='historical' AND end_at>$3 AND assumptions @> $2::jsonb ORDER BY end_at`,
      [id, JSON.stringify(assumptions), from]);
    },
    loadWeather(id, locationKey) {
      return one("SELECT fetched_at,climate,forecast FROM weather_snapshots WHERE installation_id=$1 AND location_key=$2", [id, locationKey]);
    },
    saveWeather(id, locationKey, snapshot) {
      return query(`INSERT INTO weather_snapshots (installation_id, location_key, fetched_at, climate, forecast)
        VALUES ($1,$2,$3,$4,$5) ON CONFLICT (installation_id) DO UPDATE SET location_key=excluded.location_key,
        fetched_at=excluded.fetched_at,climate=excluded.climate,forecast=excluded.forecast
        WHERE weather_snapshots.fetched_at < excluded.fetched_at`,
      [id, locationKey, snapshot.fetchedAt, JSON.stringify(snapshot.climate), JSON.stringify(snapshot.forecast)]);
    },
    loadWeatherBackoff(host) {
      return one("SELECT retry_at FROM weather_provider_backoff WHERE host=$1 AND retry_at>now()", [host]);
    },
    loadWeatherJobs(id, key) {
      return many("SELECT job,completed_slot,fetched_at,retry_at,failure,failures,lease_until,payload FROM weather_jobs WHERE installation_id=$1 AND location_key=$2", [id, key]);
    },
    claimWeatherJob(id, job, key, slot, now) {
      const token = randomUUID();
      return one(`INSERT INTO weather_jobs (installation_id,job,location_key,lease_token,lease_until)
        VALUES ($1,$2,$3,$6,$5::timestamptz + interval '2 minutes')
        ON CONFLICT (installation_id,job) DO UPDATE SET
          completed_slot=CASE WHEN weather_jobs.location_key=$3 THEN weather_jobs.completed_slot END,
          fetched_at=CASE WHEN weather_jobs.location_key=$3 THEN weather_jobs.fetched_at END,
          payload=CASE WHEN weather_jobs.location_key=$3 THEN weather_jobs.payload END,
          failures=CASE WHEN weather_jobs.location_key=$3 THEN weather_jobs.failures ELSE 0 END,
          failure=CASE WHEN weather_jobs.location_key=$3 THEN weather_jobs.failure END,
          retry_at=NULL, location_key=$3, lease_token=$6, lease_until=excluded.lease_until
        WHERE (weather_jobs.lease_until IS NULL OR weather_jobs.lease_until <= $5)
          AND (weather_jobs.location_key<>$3 OR ((weather_jobs.completed_slot IS NULL OR weather_jobs.completed_slot<$4)
            AND (weather_jobs.retry_at IS NULL OR weather_jobs.retry_at<=$5)))
        RETURNING lease_token,failures,payload`, [id, job, key, slot, now, token]);
    },
    async finishWeatherJob(id, job, token, result) {
      const sql = `UPDATE weather_jobs SET
        completed_slot=coalesce($4,completed_slot), fetched_at=coalesce($5,fetched_at),
        payload=coalesce($6::jsonb,payload), retry_at=$7, failure=$8, failures=$9,
        lease_token=NULL, lease_until=NULL
        WHERE installation_id=$1 AND job=$2 AND lease_token=$3`;
      const values = [id, job, token, result.completedSlot, result.fetchedAt,
        result.payload == null ? null : JSON.stringify(result.payload), result.retryAt, result.failure, result.failures ?? 0];
      if (!result.solarRows) return (await query(sql, values)).rowCount > 0;
      const client = await connect();
      try {
        await query("BEGIN", [], client);
        const saved = (await query(sql, values, client)).rowCount > 0;
        if (saved) await repository.saveSolar(id, result.solarRows, client);
        await query("COMMIT", [], client);
        return saved;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
    saveWeatherBackoff(host, retryAt) {
      return query(`INSERT INTO weather_provider_backoff(host,retry_at) VALUES ($1,$2)
        ON CONFLICT (host) DO UPDATE SET retry_at=greatest(weather_provider_backoff.retry_at,excluded.retry_at)`, [host, retryAt]);
    },
    updateMaintenance(id,input) {
      return one(`UPDATE maintenances SET description=$3,performed_at=$4,device_id=$5 WHERE id=$1 AND installation_id=$2 RETURNING id, installation_id, device_id, description, performed_at::text, created_at`,[id,input.installationId,input.description,input.performedAt,input.deviceId]);
    },
    deleteMaintenance(id,site) { return one("DELETE FROM maintenances WHERE id=$1 AND installation_id=$2 RETURNING id",[id,site]); },
    createMaintenance(input) {
      return one(`INSERT INTO maintenances(id,installation_id,device_id,description,performed_at)
        VALUES ($1,$2,$3,$4,$5) RETURNING id,installation_id,device_id,description,performed_at::text,created_at`,
      [input.id || randomUUID(), input.installationId, input.deviceId ?? null, input.description, input.performedAt]);
    },
    listMaintenances(installationId, options = {}) {
      const { limit, offset } = pagination(options);
      // DATE representa uma data civil; não deve passar pelo parser de Date/fuso local do pg.
      return many("SELECT id,installation_id,device_id,description,performed_at::text,created_at FROM maintenances WHERE installation_id = $1 ORDER BY performed_at DESC,id DESC LIMIT $2 OFFSET $3", [installationId, limit, offset]);
    },
    close: () => pool.end(),
  };
  return repository;
}

module.exports = { createPostgresRepository };

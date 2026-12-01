CREATE TABLE installations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(120) NOT NULL CHECK (length(btrim(name)) > 0),
  timezone varchar(64) NOT NULL DEFAULT 'America/Sao_Paulo',
  latitude double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  installed_power_w double precision NOT NULL CHECK (installed_power_w > 0 AND installed_power_w <= 1000000000),
  tariff_per_kwh numeric(12,4) NOT NULL DEFAULT 0.95 CHECK (tariff_per_kwh BETWEEN 0 AND 10000),
  investment numeric(16,2) NOT NULL DEFAULT 0 CHECK (investment BETWEEN 0 AND 10000000000000),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  installation_id uuid NOT NULL REFERENCES installations(id) ON DELETE RESTRICT,
  name varchar(120) NOT NULL CHECK (length(btrim(name)) > 0),
  kind varchar(32) NOT NULL CHECK (kind IN ('sensor', 'inverter', 'panel', 'gateway', 'aggregate', 'forecast', 'virtual')),
  source varchar(12) NOT NULL CHECK (source IN ('real', 'simulated', 'estimated')),
  credential_hash char(64) UNIQUE CHECK (credential_hash IS NULL OR credential_hash ~ '^[a-f0-9]{64}$'),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, installation_id),
  UNIQUE (id, installation_id, source),
  CHECK (source = 'real' OR credential_hash IS NULL)
);
CREATE INDEX devices_installation_source_idx ON devices (installation_id, source, active);

CREATE TABLE measurements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  installation_id uuid NOT NULL REFERENCES installations(id) ON DELETE RESTRICT,
  device_id uuid NOT NULL,
  source varchar(12) NOT NULL CHECK (source IN ('real', 'simulated', 'estimated')),
  measured_at timestamptz NOT NULL CHECK (isfinite(measured_at)),
  received_at timestamptz NOT NULL DEFAULT now() CHECK (isfinite(received_at)),
  time_basis varchar(8) NOT NULL DEFAULT 'server' CHECK (time_basis IN ('server', 'device')),
  voltage_v double precision NOT NULL CHECK (voltage_v BETWEEN 0 AND 1500),
  current_a double precision NOT NULL CHECK (current_a BETWEEN 0 AND 100),
  power_w double precision NOT NULL CHECK (power_w BETWEEN 0 AND 150000),
  temperature_c double precision NOT NULL CHECK (temperature_c BETWEEN -50 AND 150),
  sequence integer CHECK (sequence IS NULL OR sequence >= 0),
  FOREIGN KEY (device_id, installation_id, source) REFERENCES devices(id, installation_id, source) ON DELETE RESTRICT,
  UNIQUE (device_id, source, measured_at)
);
CREATE INDEX measurements_installation_source_time_idx ON measurements (installation_id, source, measured_at DESC, id DESC);
CREATE INDEX measurements_device_time_idx ON measurements (device_id, source, measured_at DESC);

CREATE TABLE alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  installation_id uuid NOT NULL REFERENCES installations(id) ON DELETE RESTRICT,
  device_id uuid,
  source varchar(12) NOT NULL CHECK (source IN ('real', 'simulated', 'estimated')),
  severity varchar(8) NOT NULL CHECK (severity IN ('warn', 'error', 'info')),
  message varchar(1000) NOT NULL CHECK (length(btrim(message)) > 0),
  status varchar(8) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'resolved')),
  created_at timestamptz NOT NULL DEFAULT now() CHECK (isfinite(created_at)),
  resolved_at timestamptz CHECK (resolved_at IS NULL OR isfinite(resolved_at)),
  FOREIGN KEY (device_id, installation_id, source) REFERENCES devices(id, installation_id, source) ON DELETE RESTRICT,
  CHECK ((status = 'active' AND resolved_at IS NULL) OR (status = 'resolved' AND resolved_at IS NOT NULL)),
  CHECK (resolved_at IS NULL OR resolved_at >= created_at)
);
CREATE INDEX alerts_installation_source_time_idx ON alerts (installation_id, source, created_at DESC, id DESC);
CREATE INDEX alerts_active_idx ON alerts (installation_id, source, severity) WHERE status = 'active';

CREATE TABLE maintenances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  installation_id uuid NOT NULL REFERENCES installations(id) ON DELETE RESTRICT,
  device_id uuid,
  description varchar(500) NOT NULL CHECK (length(btrim(description)) > 0),
  performed_at date NOT NULL CHECK (isfinite(performed_at)),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (device_id, installation_id) REFERENCES devices(id, installation_id) ON DELETE RESTRICT
);
CREATE INDEX maintenances_installation_date_idx ON maintenances (installation_id, performed_at DESC, id DESC);

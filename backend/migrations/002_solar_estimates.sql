ALTER TABLE installations ADD COLUMN tilt_deg double precision CHECK (tilt_deg BETWEEN 0 AND 90),
  ADD COLUMN azimuth_deg double precision CHECK (azimuth_deg BETWEEN -180 AND 180),
  ADD COLUMN performance_ratio double precision NOT NULL DEFAULT 0.85 CHECK (performance_ratio > 0 AND performance_ratio <= 1),
  ADD CHECK ((tilt_deg IS NULL) = (azimuth_deg IS NULL));

CREATE TABLE solar_estimates (
  installation_id uuid NOT NULL REFERENCES installations(id),
  end_at timestamptz NOT NULL,
  kind text NOT NULL CHECK (kind IN ('forecast','historical')),
  generated_at timestamptz NOT NULL,
  power_w double precision NOT NULL CHECK (power_w >= 0),
  irradiance double precision NOT NULL CHECK (irradiance >= 0),
  assumptions jsonb NOT NULL,
  PRIMARY KEY (installation_id,end_at,kind)
);

CREATE INDEX solar_estimates_latest ON solar_estimates (installation_id, generated_at DESC);

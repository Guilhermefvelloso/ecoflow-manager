CREATE TABLE weather_jobs (
  installation_id uuid NOT NULL REFERENCES installations(id),
  job text NOT NULL CHECK (job IN ('climate', 'forecast', 'solar', 'history')),
  location_key text NOT NULL,
  completed_slot timestamptz,
  fetched_at timestamptz,
  retry_at timestamptz,
  failure text,
  failures integer NOT NULL DEFAULT 0 CHECK (failures >= 0),
  lease_token uuid,
  lease_until timestamptz,
  payload jsonb,
  PRIMARY KEY (installation_id, job)
);

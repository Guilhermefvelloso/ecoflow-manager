-- Keep weather_jobs intact so the previous backend can run during the release.
CREATE TABLE weather_regions (
  installation_id uuid NOT NULL REFERENCES installations(id),
  job text NOT NULL CHECK (job IN ('climate', 'forecast', 'solar', 'history', 'extra')),
  location_key jsonb NOT NULL,
  completed_slot timestamptz,
  fetched_at timestamptz,
  retry_at timestamptz,
  failure text,
  failures integer NOT NULL DEFAULT 0 CHECK (failures >= 0),
  lease_token uuid,
  lease_until timestamptz,
  payload jsonb,
  touched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (installation_id, job, location_key)
);
CREATE INDEX weather_regions_expiry ON weather_regions (touched_at);

INSERT INTO weather_regions (installation_id, job, location_key, completed_slot, fetched_at, retry_at, failure, failures, payload)
SELECT w.installation_id, w.job, CASE w.job
  WHEN 'history' THEN '[]'::jsonb
  WHEN 'solar' THEN jsonb_build_array(i.latitude, i.longitude,
    CASE WHEN i.azimuth_deg IS NOT NULL THEN i.tilt_deg END,
    CASE WHEN i.tilt_deg IS NOT NULL THEN i.azimuth_deg END)
  ELSE w.location_key::jsonb - 3 END,
  w.completed_slot, w.fetched_at, w.retry_at, w.failure, w.failures, w.payload
FROM weather_jobs w JOIN installations i ON i.id = w.installation_id
WHERE w.job <> 'solar' OR (
  (w.location_key::jsonb - 3) = jsonb_build_array(i.latitude, i.longitude, i.timezone)
  AND (i.geometry_changed_at IS NULL OR w.fetched_at >= i.geometry_changed_at)
);

CREATE TABLE weather_request_counts (
  bucket timestamptz NOT NULL,
  operation text NOT NULL,
  category text NOT NULL,
  total integer NOT NULL DEFAULT 0,
  estimated_units double precision NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket, operation, category)
);

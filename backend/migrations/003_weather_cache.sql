CREATE TABLE weather_snapshots (
  installation_id uuid PRIMARY KEY REFERENCES installations(id),
  location_key text NOT NULL,
  fetched_at timestamptz NOT NULL CHECK (isfinite(fetched_at)),
  climate jsonb NOT NULL CHECK (jsonb_typeof(climate) = 'object'),
  forecast jsonb NOT NULL CHECK (jsonb_typeof(forecast) = 'array' AND jsonb_array_length(forecast) = 7)
);

CREATE TABLE weather_provider_backoff (
  host text PRIMARY KEY CHECK (host IN ('api.open-meteo.com', 'geocoding-api.open-meteo.com')),
  retry_at timestamptz NOT NULL CHECK (isfinite(retry_at))
);

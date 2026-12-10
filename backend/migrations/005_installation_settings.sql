ALTER TABLE installations
  ADD COLUMN panel_count integer CHECK (panel_count BETWEEN 1 AND 100000),
  ADD COLUMN panel_power_wp double precision CHECK (panel_power_wp BETWEEN 1 AND 10000),
  ADD COLUMN settings_revision integer NOT NULL DEFAULT 0 CHECK (settings_revision >= 0),
  ADD COLUMN model_changed_at timestamptz,
  ADD COLUMN weather_changed_at timestamptz,
  ADD COLUMN geometry_changed_at timestamptz,
  ADD CHECK ((panel_count IS NULL AND panel_power_wp IS NULL)
    OR (panel_count IS NOT NULL AND panel_power_wp IS NOT NULL
      AND installed_power_w = panel_count * panel_power_wp));

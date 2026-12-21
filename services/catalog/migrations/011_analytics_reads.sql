DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'analytics_app') THEN
    GRANT SELECT ON venue_packages, venue_hours, venue_blackouts, machines, machine_units, machine_downtime TO analytics_app;
  END IF;
END $$;

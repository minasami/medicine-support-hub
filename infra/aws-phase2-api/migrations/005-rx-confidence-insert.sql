-- POST /v2/rx/prescriptions now stores the average reading confidence of the parsed medicines on the prescription row.
-- Adds that one column to app_api's column-level insert grant (migration 003 granted seven columns without it).
GRANT INSERT (confidence_score) ON app.prescriptions TO app_api;

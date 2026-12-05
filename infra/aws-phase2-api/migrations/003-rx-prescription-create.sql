-- The patient creates their own prescription row from the web app: the photo goes to S3, then the app calls
-- POST /v2/rx/prescriptions. Until now only the Appwrite function wrote prescriptions, through the owner role, and
-- app_api could only read and update them. RLS stays the second line of defence behind the handler's own check.
CREATE POLICY owner_insert ON app.prescriptions FOR INSERT TO app_api
  WITH CHECK (user_id = app.actor());

-- Column-level insert grant: app_api writes these seven columns and nothing else (no pharmacy_id, no status changes).
GRANT INSERT (id, user_id, image_id, status, ai_parsed_json, parse_source, extra) ON app.prescriptions TO app_api;

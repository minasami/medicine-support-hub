-- Items inserted in one request share the transaction's now(), so the review page could not keep the order of the
-- prescription's lines (the tie fell back to the random id). clock_timestamp() gives each row its own insert time.
ALTER TABLE app.prescription_items ALTER COLUMN created_at SET DEFAULT clock_timestamp();

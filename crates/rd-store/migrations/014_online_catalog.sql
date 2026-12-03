-- Catalog items keep their identity even when the provider edits a display title.
ALTER TABLE remote_objects ADD COLUMN external_ref TEXT;
CREATE UNIQUE INDEX remote_objects_source_ref ON remote_objects(source_id,external_ref)
WHERE external_ref IS NOT NULL;

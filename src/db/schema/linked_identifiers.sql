-- linked_identifiers: relationships between identifiers across services
-- (App, Web, DVLA, HMRC, UDP, idx, ...) with an optional scope qualifier
-- (scope / scope_id, e.g. a device).
--
-- Anchor rows (linked_service = 'idx') give a service identifier its idx_id
-- (held in linked_service_id); other rows point back to it through idx_id,
-- which is NULL on the anchor rows themselves.
--
-- This file is the reference schema for Aurora DSQL, as the migrations leave
-- it: src/db/migrations/20261126141927_create_linked_identifiers.ts creates it
-- (with domain columns), 20261130160956_rename_domain_to_service.ts renames
-- those to service, and 20261203171249_change_service_ids_to_text.ts rebuilds
-- it with TEXT service ids. linked-identifiers.schema.test.ts keeps them in
-- step.
--
-- service_id and linked_service_id are TEXT: services' identifiers need not
-- be UUIDs. An anchor's linked_service_id is still a minted UUID (the idx_id).

CREATE TABLE IF NOT EXISTS linked_identifiers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    service TEXT NOT NULL,
    service_id TEXT NOT NULL,
    linked_service TEXT NOT NULL,
    linked_service_id TEXT NOT NULL,
    scope TEXT,
    scope_id TEXT,
    idx_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- At most one idx anchor per (service, service_id); non-anchor rows are not
-- covered, so one identifier can link to many other services.
CREATE UNIQUE INDEX ASYNC IF NOT EXISTS idx_linked_identifiers_anchor
ON linked_identifiers (service, service_id)
WHERE linked_service = 'idx';

-- No duplicate links. COALESCE makes a NULL scope / scope_id match another
-- NULL, so an unscoped link can't be inserted twice.
CREATE UNIQUE INDEX ASYNC IF NOT EXISTS idx_linked_identifiers_unique_link
ON linked_identifiers (
    service,
    service_id,
    linked_service,
    linked_service_id,
    COALESCE(scope, ''),
    COALESCE(scope_id, '')
);

-- Lookups by idx_id (exchange, unlink, CDC enrichment). Not unique: many
-- linked rows share an idx_id. Anchor rows (idx_id IS NULL) are left out.
CREATE INDEX ASYNC IF NOT EXISTS idx_linked_identifiers_idx_id
ON linked_identifiers (idx_id)
WHERE idx_id IS NOT NULL;

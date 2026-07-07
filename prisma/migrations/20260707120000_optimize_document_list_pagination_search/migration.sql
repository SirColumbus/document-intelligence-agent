CREATE INDEX "Document_userId_archivedAt_createdAt_id_idx"
ON "Document"("userId", "archivedAt", "createdAt", "id");

CREATE INDEX "Document_userId_status_archivedAt_createdAt_id_idx"
ON "Document"("userId", "status", "archivedAt", "createdAt", "id");

CREATE INDEX "Document_search_vector_idx"
ON "Document"
USING GIN ((
  setweight(to_tsvector('simple', coalesce("displayName", '')), 'A') ||
  setweight(to_tsvector('simple', coalesce("fileName", '')), 'B') ||
  setweight(to_tsvector('simple', coalesce("description", '')), 'C')
));

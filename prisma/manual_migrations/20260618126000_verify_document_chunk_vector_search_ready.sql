-- Manual production readiness check: run after Prisma deploy migrations and the
-- manual RAG vector backfill/index/cutover steps. This intentionally fails when
-- an environment has only run `prisma migrate deploy`.
DO $$
DECLARE
  embedding_column_type text;
  search_function_oid oid;
  hnsw_index_oid oid;
  unembedded_chunk_count bigint;
BEGIN
  IF to_regclass('"DocumentChunk"') IS NULL THEN
    RAISE EXCEPTION 'DocumentChunk table is missing. Run Prisma deploy migrations before the RAG vector readiness check.';
  END IF;

  SELECT format_type(attribute.atttypid, attribute.atttypmod)
  INTO embedding_column_type
  FROM pg_attribute attribute
  WHERE attribute.attrelid = '"DocumentChunk"'::regclass
    AND attribute.attname = 'embedding'
    AND NOT attribute.attisdropped;

  IF embedding_column_type IS DISTINCT FROM 'vector(1024)' THEN
    RAISE EXCEPTION 'RAG vector cutover is incomplete: expected "DocumentChunk"."embedding" to be vector(1024), found %. Apply the manual backfill, HNSW index, and cutover migrations.',
      COALESCE(embedding_column_type, 'missing');
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_attribute attribute
    WHERE attribute.attrelid = '"DocumentChunk"'::regclass
      AND attribute.attname = 'embeddingVector'
      AND NOT attribute.attisdropped
  ) THEN
    RAISE EXCEPTION 'RAG vector cutover is incomplete: staging column "DocumentChunk"."embeddingVector" still exists. Apply 20260618123000_cutover_document_chunk_embedding_vector.sql.';
  END IF;

  SELECT to_regprocedure('match_document_chunks(text,text,vector,integer,double precision)')::oid
  INTO search_function_oid;

  IF search_function_oid IS NULL THEN
    RAISE EXCEPTION 'RAG vector search is incomplete: match_document_chunks(text,text,vector,integer,double precision) is missing. Apply 20260618123000_cutover_document_chunk_embedding_vector.sql.';
  END IF;

  SELECT index_class.oid
  INTO hnsw_index_oid
  FROM pg_class index_class
  INNER JOIN pg_index index_metadata ON index_metadata.indexrelid = index_class.oid
  INNER JOIN pg_class table_class ON table_class.oid = index_metadata.indrelid
  INNER JOIN pg_am access_method ON access_method.oid = index_class.relam
  WHERE table_class.oid = '"DocumentChunk"'::regclass
    AND index_class.relname = 'DocumentChunk_embedding_hnsw_idx'
    AND access_method.amname = 'hnsw'
    AND index_metadata.indisready
    AND index_metadata.indisvalid
    AND pg_get_indexdef(index_class.oid) LIKE '%vector_cosine_ops%'
    AND EXISTS (
      SELECT 1
      FROM unnest(index_metadata.indkey) WITH ORDINALITY AS indexed_column(attnum, ordinal)
      INNER JOIN pg_attribute attribute
        ON attribute.attrelid = index_metadata.indrelid
        AND attribute.attnum = indexed_column.attnum
      WHERE indexed_column.ordinal = 1
        AND attribute.attname = 'embedding'
    );

  IF hnsw_index_oid IS NULL THEN
    RAISE EXCEPTION 'RAG vector search is incomplete: valid HNSW index "DocumentChunk_embedding_hnsw_idx" on "DocumentChunk"."embedding" is missing. Apply 20260618122000_create_document_chunk_embedding_vector_index.sql before cutover.';
  END IF;

  SELECT count(*)
  INTO unembedded_chunk_count
  FROM "DocumentChunk"
  WHERE embedding IS NULL;

  IF unembedded_chunk_count > 0 THEN
    RAISE EXCEPTION 'RAG vector re-embedding is incomplete: % DocumentChunk rows still have NULL 1024-dimensional embeddings. Re-embed existing chunks with Voyage before enabling production Q&A.',
      unembedded_chunk_count;
  END IF;

  RAISE NOTICE 'RAG vector search readiness check passed: vector column, match function, HNSW index, and 1024-dimensional chunk embeddings are present.';
END $$;

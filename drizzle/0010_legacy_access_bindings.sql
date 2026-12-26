-- Only registrations present at upgrade inherit the old access policy.
-- Record the cutover even on an empty database so replay cannot enroll later clients.
DO $$
DECLARE
  previous published_access%ROWTYPE;
  book jsonb;
  bindings jsonb;
BEGIN
  IF EXISTS (SELECT FROM published_access WHERE actor = 'migration:legacy-access-bindings') THEN
    RETURN;
  END IF;

  SELECT * INTO previous FROM published_access ORDER BY version DESC LIMIT 1;
  book := coalesce(previous.document, '{"rules":[],"sets":[],"apps":[]}'::jsonb);
  SELECT jsonb_agg(
    jsonb_build_object(
      'clientId', p.client_id,
      'minutes', CASE WHEN p.purpose = 'reader' THEN 10080 ELSE 30 END,
      'privateNetwork', p.requires_private,
      'mfa', p.purpose <> 'reader',
      'fallback', p.purpose = 'reader',
      'order', '[]'::jsonb,
      'origins', '[]'::jsonb
    ) || CASE WHEN p.purpose = 'reader' THEN '{}'::jsonb ELSE '{"registeredGroup":true}'::jsonb END
    ORDER BY p.client_id
  ) INTO bindings
  FROM client_policy p
  WHERE nullif(btrim(p.application), '') IS NOT NULL
    AND NOT EXISTS (
      SELECT FROM jsonb_array_elements(book->'apps') app WHERE app->>'clientId' = p.client_id
    );

  book := jsonb_set(book, '{apps}', (book->'apps') || coalesce(bindings, '[]'::jsonb));
  IF jsonb_array_length(book->'apps') > 256 OR EXISTS (
    SELECT FROM jsonb_array_elements(book->'apps') app
    WHERE app->>'clientId' !~ '^[a-zA-Z0-9_.-]{1,128}$'
  ) THEN
    RAISE EXCEPTION 'Legacy registrations exceed access policy limits';
  END IF;
  INSERT INTO published_access (version, document, actor)
    VALUES (coalesce(previous.version, 0) + 1, book, 'migration:legacy-access-bindings');
END $$;

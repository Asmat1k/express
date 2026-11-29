CREATE TABLE public.tasks (
  id uuid PRIMARY KEY,
  owner_login text NOT NULL,
  title text NOT NULL,
  done boolean NOT NULL,
  run_id text NOT NULL,
  created_at timestamptz NOT NULL
);

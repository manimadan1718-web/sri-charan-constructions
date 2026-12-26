-- Sri Charan Constructions - run ONCE in Supabase > SQL Editor.
-- Site muster: a supervisor marks who worked on which site today (for people without a phone, or for the whole team).
-- It also lets the Home screen split labour days and cost by site.

CREATE TABLE IF NOT EXISTS attendance_muster (
  id             UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  employee_id    UUID NOT NULL REFERENCES payroll_employees(id) ON DELETE CASCADE,
  att_date       DATE NOT NULL,
  site           TEXT NOT NULL,
  status         TEXT NOT NULL CHECK (status IN ('P', 'H', 'A')),
  ot_hours       NUMERIC(5,2) NOT NULL DEFAULT 0,
  marked_by      TEXT NOT NULL DEFAULT '',
  marked_by_id   TEXT,
  photo_path     TEXT,
  created_at     TIMESTAMPTZ DEFAULT NOW(),
  updated_at     TIMESTAMPTZ,
  UNIQUE (employee_id, att_date)
);
CREATE INDEX IF NOT EXISTS idx_muster_date_site ON attendance_muster(att_date, site);
ALTER TABLE attendance_muster ENABLE ROW LEVEL SECURITY;      -- like every other table: only the app's server can read or write it

NOTIFY pgrst, 'reload schema';

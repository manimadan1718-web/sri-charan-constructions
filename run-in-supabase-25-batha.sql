-- ===================================================================================
--  Sri Charan Constructions - Batha (daily allowance)
--  Run ONCE in Supabase > SQL Editor > New query > Run. Safe to run twice; nothing is changed or deleted.
-- ===================================================================================

-- 1. How much batha each employee gets for a half day and for a full day (set in Employee Onboarding)
ALTER TABLE payroll_employees ADD COLUMN IF NOT EXISTS batha_half NUMERIC(10,2) NOT NULL DEFAULT 0;
ALTER TABLE payroll_employees ADD COLUMN IF NOT EXISTS batha_full NUMERIC(10,2) NOT NULL DEFAULT 0;

-- 2. Every batha punch (in / out) with its photo proof and place
CREATE TABLE IF NOT EXISTS batha_punches (
  id           UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  employee_id  UUID NOT NULL REFERENCES payroll_employees(id) ON DELETE CASCADE,
  batha_date   DATE NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('in', 'out')),
  punched_at   TIMESTAMPTZ NOT NULL,
  site         TEXT NOT NULL DEFAULT '',
  lat          DOUBLE PRECISION,
  lng          DOUBLE PRECISION,
  accuracy_m   INTEGER,
  photo_path   TEXT,
  device_id    TEXT,
  client_id    TEXT UNIQUE,
  note         TEXT NOT NULL DEFAULT '',
  created_at   TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_batha_punch_day ON batha_punches(batha_date, employee_id);

-- 3. The result for each day: hours, none / half / full, and the amount at that time
CREATE TABLE IF NOT EXISTS batha_days (
  id           UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  employee_id  UUID NOT NULL REFERENCES payroll_employees(id) ON DELETE CASCADE,
  batha_date   DATE NOT NULL,
  hours        NUMERIC(5,2) NOT NULL DEFAULT 0,
  status       TEXT NOT NULL DEFAULT 'none' CHECK (status IN ('none', 'half', 'full')),
  amount       NUMERIC(10,2) NOT NULL DEFAULT 0,
  site         TEXT NOT NULL DEFAULT '',
  source       TEXT NOT NULL DEFAULT 'auto' CHECK (source IN ('auto', 'admin')),
  note         TEXT NOT NULL DEFAULT '',
  updated_by   TEXT,
  updated_at   TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (employee_id, batha_date)
);
CREATE INDEX IF NOT EXISTS idx_batha_days_date ON batha_days(batha_date);

ALTER TABLE batha_punches ENABLE ROW LEVEL SECURITY;
ALTER TABLE batha_days    ENABLE ROW LEVEL SECURITY;

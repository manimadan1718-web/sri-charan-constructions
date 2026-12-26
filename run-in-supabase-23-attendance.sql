-- ===================================================================================
--  Sri Charan Constructions - Employee attendance app (login with Employee ID, punch in / out, requests)
--  Run ONCE in Supabase > SQL Editor > New query > Run. Safe to run twice; nothing is changed or deleted.
-- ===================================================================================

-- 1. Employee sign-in details (the first password is the phone number; the app makes them choose a new one)
ALTER TABLE payroll_employees ADD COLUMN IF NOT EXISTS pw_hash        TEXT;
ALTER TABLE payroll_employees ADD COLUMN IF NOT EXISTS must_change_pw BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE payroll_employees ADD COLUMN IF NOT EXISTS login_fails    INTEGER NOT NULL DEFAULT 0;
ALTER TABLE payroll_employees ADD COLUMN IF NOT EXISTS locked_until   TIMESTAMPTZ;
ALTER TABLE payroll_employees ADD COLUMN IF NOT EXISTS device_id      TEXT;
ALTER TABLE payroll_employees ADD COLUMN IF NOT EXISTS last_login_at  TIMESTAMPTZ;
ALTER TABLE payroll_employees ADD COLUMN IF NOT EXISTS user_id        UUID;    -- the supervisor / admin login of the same person (optional)

-- 2. Where each site is, so a punch can be checked to be at the site
ALTER TABLE sites ADD COLUMN IF NOT EXISTS lat      DOUBLE PRECISION;
ALTER TABLE sites ADD COLUMN IF NOT EXISTS lng      DOUBLE PRECISION;
ALTER TABLE sites ADD COLUMN IF NOT EXISTS radius_m INTEGER;

-- 3. Every punch: time, place, photo, phone
CREATE TABLE IF NOT EXISTS attendance_punches (
  id           UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  employee_id  UUID NOT NULL REFERENCES payroll_employees(id) ON DELETE CASCADE,
  att_date     DATE NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('in', 'out')),
  punched_at   TIMESTAMPTZ NOT NULL,
  site         TEXT NOT NULL DEFAULT '',
  lat          DOUBLE PRECISION,
  lng          DOUBLE PRECISION,
  accuracy_m   INTEGER,
  distance_m   INTEGER,
  photo_path   TEXT,
  device_id    TEXT,
  offline      BOOLEAN NOT NULL DEFAULT FALSE,
  client_id    TEXT UNIQUE,
  note         TEXT NOT NULL DEFAULT '',
  created_at   TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_att_punch_day ON attendance_punches(att_date, employee_id);

-- 4. Requests from employees: leave, missed punch (regularise), permission, overtime
CREATE TABLE IF NOT EXISTS attendance_requests (
  id            UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  employee_id   UUID NOT NULL REFERENCES payroll_employees(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('leave', 'regularise', 'permission', 'overtime')),
  date_from     DATE NOT NULL,
  date_to       DATE NOT NULL,
  hours         NUMERIC(5,2),
  in_time       TEXT,
  out_time      TEXT,
  reason        TEXT NOT NULL DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  decided_by    TEXT,
  decided_at    TIMESTAMPTZ,
  decision_note TEXT NOT NULL DEFAULT '',
  created_at    TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_att_req_status ON attendance_requests(status, created_at);

ALTER TABLE attendance_punches  ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance_requests ENABLE ROW LEVEL SECURITY;

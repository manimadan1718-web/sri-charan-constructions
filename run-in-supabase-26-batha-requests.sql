-- ===================================================================================
--  Sri Charan Constructions - Batha missed punch requests
--  Run ONCE in Supabase > SQL Editor > New query > Run (after run-in-supabase-25-batha.sql). Safe to run twice.
-- ===================================================================================
CREATE TABLE IF NOT EXISTS batha_requests (
  id            UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  employee_id   UUID NOT NULL REFERENCES payroll_employees(id) ON DELETE CASCADE,
  batha_date    DATE NOT NULL,
  in_time       TEXT NOT NULL,
  out_time      TEXT NOT NULL,
  reason        TEXT NOT NULL DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  decided_by    TEXT,
  decided_at    TIMESTAMPTZ,
  decision_note TEXT NOT NULL DEFAULT '',
  created_at    TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_batha_req_status ON batha_requests(status, created_at);
ALTER TABLE batha_requests ENABLE ROW LEVEL SECURITY;

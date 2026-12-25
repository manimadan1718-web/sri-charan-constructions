-- ===================================================================================
--  Sri Charan Constructions - Purchases: Transport field
--  (run ONCE in Supabase > SQL Editor > New query > Run; safe to run twice; nothing is changed or deleted)
-- ===================================================================================
ALTER TABLE purchases ADD COLUMN IF NOT EXISTS transport TEXT NOT NULL DEFAULT '';
NOTIFY pgrst, 'reload schema';

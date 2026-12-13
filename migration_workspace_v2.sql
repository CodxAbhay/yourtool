-- ============================================================
-- Migration: Workspace V2 — Complete Setup
-- Created: 2026-06-07
-- Description:
--   Creates categories & links tables (if not exist),
--   then adds workspace v2 columns for collections feature.
--   Safe to run multiple times (idempotent).
-- ============================================================


-- ============================================================
-- STEP 1: Create Tables (IF NOT EXISTS)
-- ============================================================

-- 1a. Categories Table (used as "Collections" in Workspace V2)
CREATE TABLE IF NOT EXISTS categories (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  name text NOT NULL,
  user_id uuid REFERENCES auth.users ON DELETE CASCADE,
  created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 1b. Links Table (Personal Workspace)
CREATE TABLE IF NOT EXISTS links (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid REFERENCES auth.users ON DELETE CASCADE NOT NULL,
  url text NOT NULL,
  title text,
  description text,
  favicon_url text,
  category_id uuid REFERENCES categories ON DELETE SET NULL,
  type text DEFAULT 'website' CHECK (type IN ('tool', 'website')),
  created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);


-- ============================================================
-- STEP 2: Add Workspace V2 columns to categories
-- ============================================================

-- Icon: emoji displayed in sidebar (default folder emoji)
ALTER TABLE categories
  ADD COLUMN IF NOT EXISTS icon text DEFAULT '📁';

-- Color: hex accent color for collection (default Indigo)
ALTER TABLE categories
  ADD COLUMN IF NOT EXISTS color text DEFAULT '#6366f1';

-- Is Pinned: pin collection to top of sidebar
ALTER TABLE categories
  ADD COLUMN IF NOT EXISTS is_pinned boolean DEFAULT false;

-- Position: ordering in sidebar (lower = first)
ALTER TABLE categories
  ADD COLUMN IF NOT EXISTS position integer DEFAULT 0;


-- ============================================================
-- STEP 3: Add position column to links (for drag-drop reorder)
-- ============================================================

ALTER TABLE links
  ADD COLUMN IF NOT EXISTS position integer DEFAULT 0;


-- ============================================================
-- STEP 4: Enable Row Level Security
-- ============================================================

ALTER TABLE categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE links ENABLE ROW LEVEL SECURITY;


-- ============================================================
-- STEP 5: RLS Policies (using IF NOT EXISTS pattern)
-- Drop first to avoid "already exists" errors, then recreate.
-- ============================================================

-- Categories policies
DROP POLICY IF EXISTS "Viewable by owner or global" ON categories;
CREATE POLICY "Viewable by owner or global" ON categories
  FOR SELECT USING (user_id IS NULL OR auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can create own categories" ON categories;
CREATE POLICY "Users can create own categories" ON categories
  FOR INSERT WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own categories" ON categories;
CREATE POLICY "Users can update own categories" ON categories
  FOR UPDATE USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own categories" ON categories;
CREATE POLICY "Users can delete own categories" ON categories
  FOR DELETE USING (auth.uid() = user_id);

-- Links policies
DROP POLICY IF EXISTS "Users can view own links" ON links;
CREATE POLICY "Users can view own links" ON links
  FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own links" ON links;
CREATE POLICY "Users can insert own links" ON links
  FOR INSERT WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own links" ON links;
CREATE POLICY "Users can update own links" ON links
  FOR UPDATE USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own links" ON links;
CREATE POLICY "Users can delete own links" ON links
  FOR DELETE USING (auth.uid() = user_id);


-- ============================================================
-- STEP 6: Back-fill positions for existing data
-- (Only updates rows where position is still 0)
-- ============================================================

-- Back-fill category positions by creation date
UPDATE categories
SET position = sub.row_num
FROM (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY created_at ASC) AS row_num
  FROM categories
) AS sub
WHERE categories.id = sub.id
  AND categories.position = 0;

-- Back-fill link positions by creation date within each category
UPDATE links
SET position = sub.row_num
FROM (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY category_id ORDER BY created_at ASC) AS row_num
  FROM links
) AS sub
WHERE links.id = sub.id
  AND links.position = 0;


-- ============================================================
-- Done! All changes are additive and idempotent.
-- You can safely run this migration multiple times.
-- ============================================================

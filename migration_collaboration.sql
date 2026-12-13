-- ============================================================
-- Migration: Add Collaboration & Shared Workspaces
-- Created: 2026-06-08
-- Description:
--   Adds shared_emails array to categories table and updates
--   RLS policies for categories and links to support real-time
--   collaboration (read-write shared folders) among logged-in users.
-- ============================================================

-- STEP 1: Add shared_emails column to categories (Collections)
-- Keeps track of users allowed to read/write this category.
ALTER TABLE categories
  ADD COLUMN IF NOT EXISTS shared_emails text[] DEFAULT '{}';

-- STEP 2: Recreate Categories policies to support collaboration
DROP POLICY IF EXISTS "Viewable by owner or global" ON categories;
CREATE POLICY "Viewable by owner or global" ON categories
  FOR SELECT USING (
    user_id IS NULL 
    OR auth.uid() = user_id 
    OR (auth.jwt() ->> 'email') = ANY(shared_emails)
  );

DROP POLICY IF EXISTS "Users can update own categories" ON categories;
CREATE POLICY "Users can update own categories" ON categories
  FOR UPDATE USING (
    auth.uid() = user_id 
    OR (auth.jwt() ->> 'email') = ANY(shared_emails)
  )
  WITH CHECK (
    auth.uid() = user_id 
    OR (auth.jwt() ->> 'email') = ANY(shared_emails)
  );

-- Only the original creator can delete a collection
DROP POLICY IF EXISTS "Users can delete own categories" ON categories;
CREATE POLICY "Users can delete own categories" ON categories
  FOR DELETE USING (auth.uid() = user_id);


-- STEP 3: Recreate Links policies to support collaboration
-- Users can view, insert, update, or delete links inside shared categories.
DROP POLICY IF EXISTS "Users can view own links" ON links;
CREATE POLICY "Users can view own links" ON links
  FOR SELECT USING (
    auth.uid() = user_id 
    OR category_id IN (
      SELECT id FROM categories 
      WHERE user_id = auth.uid() 
      OR (auth.jwt() ->> 'email') = ANY(shared_emails)
    )
  );

DROP POLICY IF EXISTS "Users can insert own links" ON links;
CREATE POLICY "Users can insert own links" ON links
  FOR INSERT WITH CHECK (
    auth.uid() = user_id 
    OR category_id IN (
      SELECT id FROM categories 
      WHERE user_id = auth.uid() 
      OR (auth.jwt() ->> 'email') = ANY(shared_emails)
    )
  );

DROP POLICY IF EXISTS "Users can update own links" ON links;
CREATE POLICY "Users can update own links" ON links
  FOR UPDATE USING (
    auth.uid() = user_id 
    OR category_id IN (
      SELECT id FROM categories 
      WHERE user_id = auth.uid() 
      OR (auth.jwt() ->> 'email') = ANY(shared_emails)
    )
  );

DROP POLICY IF EXISTS "Users can delete own links" ON links;
CREATE POLICY "Users can delete own links" ON links
  FOR DELETE USING (
    auth.uid() = user_id 
    OR category_id IN (
      SELECT id FROM categories 
      WHERE user_id = auth.uid() 
      OR (auth.jwt() ->> 'email') = ANY(shared_emails)
    )
  );

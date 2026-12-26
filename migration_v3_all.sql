-- ============================================================
-- Migration: YourTool.in V3 — Full Upgrade
-- Description:
--   Idempotent migration adding:
--   1. Public shared collections (slug, is_public, description)
--   2. Link power features (tags, notes, is_starred, open_count, last_opened_at, link_status)
--   3. Directory SEO & filtering (slug, pricing, tags, status, last_checked_at)
--   4. Submission pricing support
--   5. Deduplicated upvote tracking (tool_upvotes + toggle_tool_upvote RPC)
--   6. Batch link reorder RPC + case-insensitive collaboration RLS
-- Safe to run multiple times.
-- ============================================================

-- 1. CATEGORIES (Personal & Public Collections)
ALTER TABLE categories
  ADD COLUMN IF NOT EXISTS icon text DEFAULT '📁',
  ADD COLUMN IF NOT EXISTS color text DEFAULT '#6366f1',
  ADD COLUMN IF NOT EXISTS is_pinned boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS position integer DEFAULT 0,
  ADD COLUMN IF NOT EXISTS shared_emails text[] DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS slug text,
  ADD COLUMN IF NOT EXISTS is_public boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS description text DEFAULT '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_categories_slug_unique
  ON categories (slug) WHERE slug IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_categories_user_pos
  ON categories (user_id, position);

-- Normalize existing shared_emails to lowercase
UPDATE categories
SET shared_emails = (
  SELECT COALESCE(array_agg(lower(trim(e))), '{}')
  FROM unnest(shared_emails) AS e
)
WHERE shared_emails IS NOT NULL AND array_length(shared_emails, 1) > 0;

-- 2. LINKS (Personal Workspace)
ALTER TABLE links
  ADD COLUMN IF NOT EXISTS position integer DEFAULT 0,
  ADD COLUMN IF NOT EXISTS type text DEFAULT 'website',
  ADD COLUMN IF NOT EXISTS tags text[] DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS notes text DEFAULT '',
  ADD COLUMN IF NOT EXISTS is_starred boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS open_count integer DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_opened_at timestamp with time zone,
  ADD COLUMN IF NOT EXISTS link_status text DEFAULT 'ok';

CREATE INDEX IF NOT EXISTS idx_links_user_pos
  ON links (user_id, position);

CREATE INDEX IF NOT EXISTS idx_links_category
  ON links (category_id);

-- 3. TOOLS DIRECTORY (Public Hidden Gems)
ALTER TABLE tools_directory
  ADD COLUMN IF NOT EXISTS slug text,
  ADD COLUMN IF NOT EXISTS pricing text DEFAULT 'free',
  ADD COLUMN IF NOT EXISTS tags text[] DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS status text DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS last_checked_at timestamp with time zone;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'tools_directory_pricing_check'
  ) THEN
    ALTER TABLE tools_directory
      ADD CONSTRAINT tools_directory_pricing_check
      CHECK (pricing IN ('free', 'freemium', 'paid', 'open_source'));
  END IF;
END $$;

-- Backfill unique slugs for existing tools_directory rows
WITH generated AS (
  SELECT
    id,
    trim(both '-' from regexp_replace(lower(coalesce(title, 'tool')), '[^a-z0-9]+', '-', 'g')) AS base_slug,
    row_number() OVER (
      PARTITION BY trim(both '-' from regexp_replace(lower(coalesce(title, 'tool')), '[^a-z0-9]+', '-', 'g'))
      ORDER BY created_at ASC, id ASC
    ) AS rn
  FROM tools_directory
  WHERE slug IS NULL OR slug = ''
)
UPDATE tools_directory t
SET slug = CASE
  WHEN g.base_slug = '' THEN 'tool-' || substr(t.id::text, 1, 8)
  WHEN g.rn = 1 THEN g.base_slug
  ELSE g.base_slug || '-' || substr(t.id::text, 1, 6)
END
FROM generated g
WHERE t.id = g.id;

CREATE UNIQUE INDEX IF NOT EXISTS idx_tools_directory_slug_unique
  ON tools_directory (slug) WHERE slug IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_tools_directory_upvotes
  ON tools_directory (upvotes DESC);

-- 4. SUBMISSIONS
ALTER TABLE submissions
  ADD COLUMN IF NOT EXISTS pricing text DEFAULT 'free',
  ADD COLUMN IF NOT EXISTS notes text DEFAULT '';

-- 5. TOOL UPVOTES (Deduplicated Votes)
CREATE TABLE IF NOT EXISTS tool_upvotes (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  tool_id uuid REFERENCES tools_directory(id) ON DELETE CASCADE NOT NULL,
  voter_hash text NOT NULL,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
  UNIQUE (tool_id, voter_hash)
);

CREATE INDEX IF NOT EXISTS idx_tool_upvotes_tool_id
  ON tool_upvotes (tool_id);

ALTER TABLE tool_upvotes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can read tool_upvotes" ON tool_upvotes;
CREATE POLICY "Admins can read tool_upvotes" ON tool_upvotes
  FOR SELECT USING (public.is_admin());

-- Atomic upvote toggle function (called via service role in /api/upvote)
CREATE OR REPLACE FUNCTION public.toggle_tool_upvote(
  p_tool_id uuid,
  p_voter_hash text,
  p_user_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_exists boolean;
  v_new_count integer;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM public.tool_upvotes
    WHERE tool_id = p_tool_id AND voter_hash = p_voter_hash
  ) INTO v_exists;

  IF v_exists THEN
    DELETE FROM public.tool_upvotes
    WHERE tool_id = p_tool_id AND voter_hash = p_voter_hash;

    UPDATE public.tools_directory
    SET upvotes = GREATEST(0, COALESCE(upvotes, 0) - 1)
    WHERE id = p_tool_id
    RETURNING upvotes INTO v_new_count;

    RETURN jsonb_build_object('upvotes', COALESCE(v_new_count, 0), 'upvoted', false);
  ELSE
    INSERT INTO public.tool_upvotes (tool_id, voter_hash, user_id)
    VALUES (p_tool_id, p_voter_hash, p_user_id);

    UPDATE public.tools_directory
    SET upvotes = COALESCE(upvotes, 0) + 1
    WHERE id = p_tool_id
    RETURNING upvotes INTO v_new_count;

    RETURN jsonb_build_object('upvotes', COALESCE(v_new_count, 0), 'upvoted', true);
  END IF;
END;
$$;

-- 6. BATCH LINK REORDER RPC (Prevents N parallel PATCH requests on drag-and-drop)
CREATE OR REPLACE FUNCTION public.batch_reorder_links(p_updates jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_item jsonb;
BEGIN
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_updates)
  LOOP
    UPDATE public.links
    SET position = COALESCE((v_item ->> 'position')::integer, 0)
    WHERE id = (v_item ->> 'id')::uuid;
  END LOOP;
END;
$$;

-- 7. UPDATED RLS POLICIES (Public Collections + Case-Insensitive Collaboration)
DROP POLICY IF EXISTS "Viewable by owner or global" ON categories;
CREATE POLICY "Viewable by owner or global" ON categories
  FOR SELECT USING (
    user_id IS NULL
    OR is_public = true
    OR auth.uid() = user_id
    OR lower(COALESCE(auth.jwt() ->> 'email', '')) = ANY(shared_emails)
  );

DROP POLICY IF EXISTS "Users can update own categories" ON categories;
CREATE POLICY "Users can update own categories" ON categories
  FOR UPDATE USING (
    auth.uid() = user_id
    OR lower(COALESCE(auth.jwt() ->> 'email', '')) = ANY(shared_emails)
  )
  WITH CHECK (
    auth.uid() = user_id
    OR lower(COALESCE(auth.jwt() ->> 'email', '')) = ANY(shared_emails)
  );

DROP POLICY IF EXISTS "Users can delete own categories" ON categories;
CREATE POLICY "Users can delete own categories" ON categories
  FOR DELETE USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can view own links" ON links;
CREATE POLICY "Users can view own links" ON links
  FOR SELECT USING (
    auth.uid() = user_id
    OR category_id IN (
      SELECT id FROM categories
      WHERE is_public = true
      OR user_id = auth.uid()
      OR lower(COALESCE(auth.jwt() ->> 'email', '')) = ANY(shared_emails)
    )
  );

DROP POLICY IF EXISTS "Users can insert own links" ON links;
CREATE POLICY "Users can insert own links" ON links
  FOR INSERT WITH CHECK (
    auth.uid() = user_id
    OR category_id IN (
      SELECT id FROM categories
      WHERE user_id = auth.uid()
      OR lower(COALESCE(auth.jwt() ->> 'email', '')) = ANY(shared_emails)
    )
  );

DROP POLICY IF EXISTS "Users can update own links" ON links;
CREATE POLICY "Users can update own links" ON links
  FOR UPDATE USING (
    auth.uid() = user_id
    OR category_id IN (
      SELECT id FROM categories
      WHERE user_id = auth.uid()
      OR lower(COALESCE(auth.jwt() ->> 'email', '')) = ANY(shared_emails)
    )
  );

DROP POLICY IF EXISTS "Users can delete own links" ON links;
CREATE POLICY "Users can delete own links" ON links
  FOR DELETE USING (
    auth.uid() = user_id
    OR category_id IN (
      SELECT id FROM categories
      WHERE user_id = auth.uid()
      OR lower(COALESCE(auth.jwt() ->> 'email', '')) = ANY(shared_emails)
    )
  );

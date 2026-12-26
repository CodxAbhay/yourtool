import type { APIRoute } from 'astro';
import { createClient } from '@supabase/supabase-js';
import { checkRateLimit, getClientIp } from '../../lib/rateLimit';

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export const POST: APIRoute = async ({ request }) => {
  try {
    const ip = getClientIp(request);
    const origin = request.headers.get('origin');
    const allowedOrigin = 'https://yourtool.in';
    if (origin !== allowedOrigin && origin !== null) {
      return new Response(JSON.stringify({ error: 'Forbidden' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const rl = checkRateLimit(`upvote:${ip}`, 25, 60_000);
    if (!rl.allowed) {
      return new Response(JSON.stringify({ error: 'Too many upvote requests. Please slow down.' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const body = await request.json().catch(() => ({}));
    const toolId = typeof body?.toolId === 'string' ? body.toolId.trim() : '';

    // Strict UUID v4 / UUID format validation
    const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!toolId || !UUID_REGEX.test(toolId)) {
      return new Response(JSON.stringify({ error: 'Valid Tool ID is required' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const supabaseUrl = import.meta.env.PUBLIC_SUPABASE_URL;
    const supabaseAnonKey = import.meta.env.PUBLIC_SUPABASE_ANON_KEY;

    if (!supabaseUrl || !supabaseAnonKey) {
      return new Response(JSON.stringify({ error: 'Server configuration error' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const supabaseClient = createClient(supabaseUrl, supabaseAnonKey);

    // Optional authenticated user verification
    let userId: string | null = null;
    const authHeader = request.headers.get('authorization');
    if (authHeader?.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      if (token) {
        const { data: userData } = await supabaseClient.auth.getUser(token);
        userId = userData?.user?.id || null;
      }
    }

    const ua = request.headers.get('user-agent') || 'unknown';
    const voterHash = userId
      ? await sha256Hex(`user:${userId}`)
      : await sha256Hex(`anon:${ip}:${ua.slice(0, 80)}`);

    // Preferred path: atomic deduplicated toggle via migration_v3_all.sql RPC
    const { data: toggleData, error: toggleError } = await supabaseClient.rpc('toggle_tool_upvote', {
      p_tool_id: toolId,
      p_voter_hash: voterHash,
      p_user_id: userId,
    });

    if (!toggleError && toggleData) {
      return new Response(
        JSON.stringify({
          success: true,
          upvotes: toggleData.upvotes,
          upvoted: toggleData.upvoted,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Fallback if migration_v3_all.sql has not been applied yet:
    // Enforce per-IP+tool cooldown in isolate memory so votes can't be spammed
    const toolCooldown = checkRateLimit(`upvote-tool:${ip}:${toolId}`, 1, 3_600_000);
    if (!toolCooldown.allowed) {
      return new Response(JSON.stringify({ error: 'You have already upvoted this gem recently.' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const { error: rpcError } = await supabaseClient.rpc('increment_upvotes', { row_id: toolId });
    if (rpcError) {
      const { data: tool } = await supabaseClient
        .from('tools_directory')
        .select('upvotes')
        .eq('id', toolId)
        .single();

      if (!tool) {
        return new Response(JSON.stringify({ error: 'Tool not found' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      const nextCount = (tool.upvotes || 0) + 1;
      const { error: updateError } = await supabaseClient
        .from('tools_directory')
        .update({ upvotes: nextCount })
        .eq('id', toolId);

      if (updateError) {
        return new Response(JSON.stringify({ error: updateError.message }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      return new Response(JSON.stringify({ success: true, upvotes: nextCount, upvoted: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const { data: updatedTool } = await supabaseClient
      .from('tools_directory')
      .select('upvotes')
      .eq('id', toolId)
      .single();

    return new Response(
      JSON.stringify({ success: true, upvotes: updatedTool?.upvotes ?? null, upvoted: true }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (error: any) {
    console.error('Upvote error code/message:', error?.message || 'Unknown error');
    return new Response(JSON.stringify({ error: 'Failed to upvote' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};
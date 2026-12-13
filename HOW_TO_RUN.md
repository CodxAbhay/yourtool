# How to Run `yourtool.in`

Step-by-step guide to set up and run **yourtool.in** locally or deploy it to Cloudflare Workers.

---

## Prerequisites

- **Node.js `>= 22.12.0`** (required by Astro 6 — check with `node -v`)
- **npm** (comes with Node.js)
- **Git**
- A free **[Supabase](https://supabase.com/)** project (for database, authentication, and workspace storage)
- *(Optional)* A **[Cloudflare](https://workers.cloudflare.com/)** account with Wrangler CLI if you want to deploy

---

## 1. Clone the Repository

```bash
git clone https://github.com/CodxAbhay/yourtool.git
cd yourtool
```

---

## 2. Install Dependencies

```bash
npm install
```

---

## 3. Configure Environment Variables

Create a `.env` file in the project root (next to `package.json`) and add your Supabase credentials from **Supabase Dashboard → Project Settings → API**:

```env
PUBLIC_SUPABASE_URL=https://your-project-id.supabase.co
PUBLIC_SUPABASE_ANON_KEY=your-supabase-anon-key

# Optional: only required if you run seedDatabase.js
SUPABASE_SERVICE_ROLE_KEY=your-supabase-service-role-key
```

> **Note:** `.env` and `.env.local` are listed in `.gitignore`, so your keys will never be committed.

---

## 4. Set Up the Supabase Database

Open your **Supabase Dashboard → SQL Editor** and run the SQL scripts in order:

1. [`SUPABASE_SCHEMA.sql`](SUPABASE_SCHEMA.sql) — creates core tables (`profiles`, `categories`, `links`, `tools_directory`, `submissions`, `contacts`) and Row Level Security (RLS) policies.
2. [`migration_workspace_v2.sql`](migration_workspace_v2.sql) — adds Workspace v2 collection columns and policies.
3. [`migration_collaboration.sql`](migration_collaboration.sql) — adds `shared_emails` collaboration support for shared collections.
4. *(Only if upgrading an older database)* [`update_schema.sql`](update_schema.sql) — adds `type` columns to `links`, `submissions`, and `tools_directory`.

### Optional: Seed Initial Directory Data

If you set `SUPABASE_SERVICE_ROLE_KEY` in `.env`, populate sample categories and tools with:

```bash
node --env-file=.env seedDatabase.js
```

### Optional: Enable Admin Access

Sign up or log in once on `/login`, then promote your user in Supabase SQL Editor or Table Editor (`profiles` table) by setting `role = 'admin'`:

```sql
update profiles
set role = 'admin'
where email = 'you@example.com';
```

---

## 5. Run the Development Server

Start the local Astro dev server:

```bash
npm run dev
```

Once started, open:

- **Homepage:** `http://localhost:4321`
- **Tools Directory:** `http://localhost:4321/directory`
- **My Workspace:** `http://localhost:4321/my-tools`
- **Submit a Tool:** `http://localhost:4321/submit`
- **How to Use Guide:** `http://localhost:4321/how-to-use`
- **Login / Sign Up:** `http://localhost:4321/login`
- **Admin Dashboard:** `http://localhost:4321/admin`

If port `4321` is already in use or you want a custom port:

```bash
npx astro dev --port 3000
```

---

## 6. Available Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Starts local development server at `http://localhost:4321` |
| `npx astro check` | Runs Astro and TypeScript diagnostics across `.astro` and `.ts` files |
| `npm run build` | Builds production SSR bundle for Cloudflare Workers into `dist/` |
| `npm run preview` | Previews the production build locally |
| `npm run deploy` | Builds and deploys to Cloudflare Workers via Wrangler (`mytool`) |

---

## 7. Production Build & Deploy (Cloudflare Workers)

1. Verify there are no type errors and build the project:

   ```bash
   npx astro check
   npm run build
   ```

2. Authenticate Wrangler (first time only):

   ```bash
   npx wrangler login
   ```

3. Deploy to Cloudflare Workers:

   ```bash
   npm run deploy
   ```

Make sure `PUBLIC_SUPABASE_URL` and `PUBLIC_SUPABASE_ANON_KEY` are also configured in your Cloudflare Worker environment settings.

---

## Troubleshooting

- **Slow first dev server startup (30–60s):** `@astrojs/cloudflare` initializes a local Cloudflare Workers runtime on first launch; wait for `astro ... ready` in the terminal before opening `http://localhost:4321`.
- **Missing Supabase warning on startup:** Verify `.env` exists in the project root with valid `PUBLIC_SUPABASE_URL` and `PUBLIC_SUPABASE_ANON_KEY` values, then restart `npm run dev`.
- **Node version errors:** Upgrade Node.js to **v22.12.0** or newer (`node -v`).
- **Astro telemetry prompt or permission error on Windows:** Run with telemetry disabled:
  - PowerShell: `$env:ASTRO_TELEMETRY_DISABLED="1"; npm run dev`
  - Command Prompt: `set ASTRO_TELEMETRY_DISABLED=1 && npm run dev`
  - Bash / Zsh: `ASTRO_TELEMETRY_DISABLED=1 npm run dev`

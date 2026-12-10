# Hardware shop system

## Current status

This is an incomplete foundation, **not a production-ready business system**. Do not use it to record real transactions until its database security and financial behavior have been independently tested and the missing workflows have been implemented.

The existing application connects to Supabase for its setup, dashboard, retail sales, catalog, stock visibility, customers and debt repayments. The POS can submit multiple externally received collections in one sale; the remainder is customer credit. It does not process payments.

Wholesale sales are not offered in the POS: the existing sale function uses retail prices only. Offline sales, stock allocations and synchronization are not implemented. Purchasing, transfers, stocktakes, approval workflows, daily sessions, reports, notifications, automated email, printing and many other requested features are also incomplete.

The existing sale function does not verify the displayed price snapshot against the price used at commit, and retry handling for interrupted transactions requires further work and concurrency testing. Check sales history before retrying an unconfirmed sale. Financial journals, inventory costing, access policies, bootstrap and the existing database functions require comprehensive database and security testing before any deployment.

Products with sales, purchase, stock movement or transfer history are archived instead of deleted. Password-reset emails can be sent, but a password-update screen is not implemented.

## Database setup

The app uses Supabase only; if its configuration is missing it displays a setup notice instead of loading sample data. The old demo backend remains only as a test fixture and is not imported by the app. Existing browser-local demo data is no longer accessed by the app; clearing the site's browser storage removes it.

The database schema is provided by the ordered files in `supabase/migrations/`:

1. `20261202000000_foundation.sql` — core organization, product, inventory, and sales schema.
2. `20261203000000_signup_suppliers_alerts.sql` — operator sign-up and approval, suppliers and purchases, stock thresholds, and product creation.
3. `20261204000000_product_maintenance.sql` — product price history, archive/restore, and reason-required stock updates.
4. `20261205000000_multi_owner_warehouse.sql` — shared workspaces, memberships, and warehouse stock transfers.
5. `20261206000000_owner_invites_email_product_warehouse.sql` — email-based Owner invitations and warehouse-first product creation.
6. `20261207000000_account_access_stock_madeni.sql` — Owner invite and operator sign-in fixes (emails auto-confirmed on approval), immediate branch stock on dispatch, profile editing, and owner-added Madeni.
7. `20261208000000_confirm_previously_approved_operators.sql` — confirms emails for active operators approved before the preceding migration.
8. `20261211000000_financial_control_upgrade.sql` — financial controls and branch-scoped debt visibility.
9. `20261212000000_scope_inventory.sql` — branch-scoped inventory and repayments, and operator product maintenance.

Supabase's SQL Editor does not automatically discover local migration files. Use the Supabase CLI from the repository root so it reads `supabase/migrations/`. After installing the CLI and authenticating, link the project and check migration status before applying pending migrations:

```sh
npx supabase link --project-ref <PROJECT_REF>
npx supabase migration list --linked
npx supabase db push
```

Get the project ref from the Supabase project URL or dashboard. If a migration is missing from the list, confirm the CLI is running from the repository root and that the file is in `supabase/migrations/`. Do not reset a database containing data. Sign-up must be enabled in Auth settings when operator registration is needed.

## Local configuration

Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in `.env` or `.env.local` (copy `.env.example` if needed). The older `VITE_SUPABASE_ANON_KEY` is also supported. Restart the Vite server after changing environment variables. Never put a service-role key or email credential in a frontend environment variable.

Install dependencies using the project lockfile, then run `npm run dev`. Run `npx tsc --noEmit`, `npm test` and `npm run build` for frontend validation. These checks do not replace database, RLS, concurrency, offline or end-to-end testing.

Supabase Auth persists the session in browser storage and automatically refreshes access tokens. The app restores the session and loads the user's profile before opening protected routes; signing out clears the session. A connection error during restoration or profile loading displays a retry screen instead of redirecting to setup or signing the user out. Configure any server-enforced session lifetime or inactivity policy in Supabase Auth. Use a trusted device, as browser session storage contains authentication tokens.

If sign-in or session restoration reports that the service is unavailable, check your network, project URL and project status in the Supabase dashboard. A browser CORS error can hide the underlying server response.

## Create the first Owner

Use an isolated, new Supabase project for testing. From the repository root, link the project, review migration status, and push the migration files in filename order as described above. Do not reset a database containing data.

1. In Supabase Auth settings, disable public signups temporarily. The bootstrap function only permits setup when the authenticated Owner is the sole Auth user and no organization exists. Do not make the app publicly available during this step.
2. In **Authentication → Users**, add the Owner with their email. Let the Owner set a strong password securely; do not put it in source code or share it in chat. Verify the account is confirmed as required by your Auth settings.
3. Sign in as that account, open `/setup`, and enter the real business name and three branch names. Complete setup before creating any other Auth users.
4. If operator registration is needed, enable signup afterward. New operators register in the app and require Owner approval. If there are already Auth users or an organization, do not delete them to force setup; investigate the existing project first.

An Owner can create another Owner under **Team & approvals → Add Owner** with a name, username, email and password. Sign-up must be enabled and the latest migrations applied. The app verifies the new login and membership without replacing the current Owner's session. Share passwords securely; the app does not yet provide a password-change screen. If creation cannot be verified, check the team list before retrying.

To enter an existing customer debt, open **Customers & Madeni**, register the customer if needed, and select **Add Madeni** on their row. The amount and branch are entered in the dialog; only Owners can add manual debt.

The Owner's branch selector filters sales, customer debt balances, and expenses. Branch operators see only their own branch's stock and debt balances, and may edit the details of customers who owe their branch. Customer details are shared across branches. Product price changes and deletions affect the shared catalog across every branch. Customer deletion and deletion of outstanding debts are not implemented.

## Vercel and Supabase

This app is not production-ready; use a Preview deployment and test data only.

1. Import the project into Vercel, using the project root and the **Vite** framework preset. Select Node.js 22.x in the project settings. Vercel uses the existing pnpm lockfile, `vite build`, and the `dist` output directory.
2. In Vercel **Settings → Environment Variables**, select **Preview** and add `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` for the isolated test project. The local `.env` file is ignored by Git and is not automatically configured in Vercel. Vite exposes `VITE_` variables in browser code: use only the public publishable key, never a service-role key.
3. In Supabase **Authentication → URL Configuration**, set the Site URL to the intended app URL and allow the necessary local and preview redirect URLs. Keep the allowlist as narrow as practical. Set up the database and Owner as described above before enabling operator registration.
4. Deploy a Preview, then open and refresh `/login`, `/register`, and `/products` directly to check routing. Sign in, test catalog and stock operations with test data, and inspect build and browser errors. Verify auth, database access and row-level security separately.

Environment changes apply to new deployments; redeploy after changing them. Do not use a production Supabase database for preview testing. `vercel.json` directs client-side routes to the Vite entry page.

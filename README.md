# Judibas G.O.C · Daily Report Portal

Flow: **Companies → Company → Department → Report**

- Multiple companies, each with multiple departments and employees.
- Each department has its own report form, built in the browser (templates included).
- Everyone except the Super Admin submits one daily report, **on the same day only** (no back-dated or future reports; past reports are locked). Pending tasks must **@tag** the person they're pending on.
- Dashboard with "Pending on you" red alerts, a Reports page with filters, PDF/CSV downloads, light & dark theme.

## Roles

| Role | Can see | Submits daily report |
|---|---|---|
| **Super Admin** | Everything. Manages companies, departments, forms and users | No |
| **Director / Asst. Director** | Every report in every company | Yes |
| **C-D & Management** (CEO, Manager, Executives) | Every report in **their own company**. Can **edit the report forms** of their company's departments | Yes |
| **HR** (one department in Judibas GOC, serving every company) | Reports of **every company** (including C-D & Management), **except** Director and Asst. Director reports and departments marked **Hidden from HR** (Finance and Director departments by default). Sees the **complete team** of every company and can **add or edit anyone except Super Admins** (the report limits still apply). Can **edit the report forms** of the departments it can see. Directors and Asst. Directors don't appear in HR's @tag list | Yes |
| **Team Lead** | Their own department's reports (not leadership reports) | Yes |
| **Employee** | Only their own reports | Yes |
| **Secret Viewer** 🔒 | Every report in every company, read-only (like a Director). **Hidden**: only the Super Admin can add, see or edit them. They never appear in team lists, @tag lists, filters or dashboards for anyone else, and HR can't create or edit them | No |

## Project files

| File | What it is |
|---|---|
| `public/` | The screens (HTML, CSS, JS, logo) |
| `portal.js` | The app: all API routes and permission rules |
| `db.js` | Database layer: SQLite locally, Postgres online (same queries) |
| `pdf.js`, `pdf-logo.js` | Branded PDF downloads |
| `server.js` | Runs the portal on your own PC: `npm start` |
| `netlify/functions/api.js`, `netlify.toml` | Runs the portal on Netlify |
| `scripts/copy-to-postgres.js` | One-time copy of your local data into the online database |

## Run on your PC

Needs Node.js 22.13+.

```
npm install
npm start
```

Open http://localhost:3000. With no database URL set, data is stored in `data/portal.db` (SQLite).

## Online: https://judibas-reports.netlify.app

Netlify serves the screens (`public/`) and runs the API as one Netlify Function (`netlify/functions/api.mjs`, path `/api/*`).
The data lives in **Netlify Database** (built-in Postgres). It exists because `@netlify/database` is installed,
and its tables come from `netlify/database/migrations/`, which Netlify applies on every deploy.

- **Publish changes:** in PowerShell, in this folder: `npx -y netlify-cli@latest deploy --prod`
- **Change the tables:** never edit an applied migration. Add a new one with
  `npx -y netlify-cli@latest database migrations new -d "what it does"`, write the SQL, then deploy.
  A new migration's name must sort **after** `20261209090000_baseline` (rename it if it doesn't).
- **The live site is public.** Test/preview copies require your Netlify team login.
- **First-time setup is blocked online.** Accounts come from the data import below.
  (To start fresh online on purpose, set `ALLOW_ONLINE_SETUP=1` in Netlify's environment variables.)

### One-time import of the data from this PC

Netlify's documented exception when switching databases: a direct, data-only copy. In PowerShell, in this folder:

1. `npx -y netlify-cli@latest login` (only if not signed in yet)
2. `npx -y netlify-cli@latest link --id faa3fc83-7f6b-4cf6-9374-d38a11c54c6e` (connects this folder to the site)
3. `npx -y netlify-cli@latest database status --branch production --show-credentials`
   and copy the connection string it shows (it contains a password: don't share it).
4. `$env:DATABASE_URL = "<that connection string>"`
5. `npm run copy-to-online`

It copies companies, departments, users (same passwords), reports and settings. It never changes tables,
and refuses to run if the online database already has users.

### Settings (Netlify environment variables)

| Variable | Needed | What it does |
|---|---|---|
| `NETLIFY_DB_URL` | Set by Netlify | The database connection (automatic) |
| `APP_TIMEZONE` | No | Time zone for "today" (default `Asia/Karachi`) |
| `ALLOW_ONLINE_SETUP` | No | `1` allows creating the first Super Admin on the public site |

## Online on Vercel

`vercel.json` serves `public/` and runs the API as one Vercel Function (`api/index.js`, all `/api/*` requests).
The data lives in a **Postgres database (Neon)** added in Vercel > Storage, which sets `DATABASE_URL`.
The app creates its own tables on first use. Every push to `main` on GitHub deploys automatically.
Creating the first Super Admin needs the one-time setup code (as on Netlify).

## Data

- **Online:** in Netlify Database. Netlify takes a snapshot each time the site is published.
- **On your PC:** `data/portal.db`. Back up that file.

## Notes

- PDFs use a built-in font that covers English/Western letters; Urdu text would show as "?".
- @tags match people by their full name as typed from the @ list.
- **Login activity** (Super Admin & HR): who is online now (active in the last 5 minutes and still signed in), last active time, and every sign-in, "opened the portal" (back after 30+ minutes), wrong password and sign-out with time, device and IP, kept 180 days (`login_events`, `user_presence`).
- **Pending on you**: marking a tagged task done needs a note on what was done; the note shows on the report and in its PDF.
- **Deleting reports**: Super Admin only, from a report (🗑 Delete report) or several at once on the Reports page. Cannot be undone; each deletion is logged.
- **Team members**: search & filters, one-click Activate / Deactivate, and **Bulk add** (download the Excel template, built live with dropdowns of your companies, their departments and roles by `public/team-template.js`, fill one person per row: Full name, Email, Designation, Company, Department, Role, Password; then upload it, or a CSV).

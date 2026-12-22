# StrangerTalk (with Admin Panel)

Real-user anonymous chat (Node.js 22.9+, Express, Socket.IO). No bots.

## Deploy from GitHub to Render

1. Upload the **contents of this project folder** to a GitHub repository (so `package.json`, `server.js`, and `render.yaml` are at the repository root).
2. In Render, choose **New → Blueprint**, connect the GitHub repository, and apply `render.yaml`.
3. The Blueprint creates a Node web service and a persistent disk mounted at `data/`. Keep that disk attached: without persistent storage, user/admin data can be lost when the service restarts or redeploys.
4. In Render environment settings, make sure `TRUST_PROXY=1`. Do not set `DEV_COUNTRY` in production; leave it unset or remove it. The service listens on Render's `PORT` automatically.
5. After the first successful deploy, open `https://YOUR-SERVICE.onrender.com/admin`. Find `ADMIN SETUP CODE` in the service logs, then create the first Super Admin. Use a strong unique password and keep it private.
6. Test `https://YOUR-SERVICE.onrender.com/api/health`; it should return JSON with `"ok":true`.

**Important:** GitHub stores the source code; GitHub Pages cannot run this Node.js/Socket.IO server. Render (or another Node.js host) is required for the live chat and Admin API. The Render disk in this blueprint uses a paid Starter web service. If you choose another host, configure persistent storage mounted at the project's `data/` directory and set `TRUST_PROXY=1` behind its HTTPS reverse proxy.

## Run locally (Windows PowerShell)

```powershell
Copy-Item .env.example .env
npm.cmd ci
npm.cmd start
```

Site: `http://localhost:3000` · Admin: `http://localhost:3000/admin`

## Admin setup

On first start, the server prints `ADMIN SETUP CODE` in the server logs. Open `/admin`, enter the code, and choose a username and a password (10+ characters, letters and digits). That creates the Super Admin. There are no default credentials. The code works once; after that, it is gone.

## Roles

Super Admin (everything, admin accounts, settings, backups) · Admin · Moderator · Support Staff. Permissions are enforced on the server and the Super Admin can change them per account.

## Privacy rules built in

Private chat text is never stored or shown. Violation logs keep only: user ID, category, rule id, time, action. Reports keep the reporter, reported ID and the reason the reporter typed.

## How "online" is counted

One anonymous user = one ID = one live connection. A second tab with the same browser profile replaces the first, so nobody is counted twice. "Idle" means online but not searching and not in a chat.

## Data and backups

JSON files in `data/` (written atomically). A backup is made before the first admin migration, once a day automatically (last 30 kept) and on demand in Admin → Backup. Backups live in `data/backups`, which is not served by the web server. Keep `data/` on persistent storage in production.

Restore: Admin → Backup → Restore (asks your password, makes a safety backup first, never rolls back admin accounts or the audit log). Manual restore: stop the server, copy files from a backup folder into `data/`, start again.

## Known limits

Admin sessions are kept in memory (restart = log in again). Redis scaling, SQL database, Web Push and E2EE are not implemented. No load test was run.

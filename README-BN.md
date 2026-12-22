# StrangerTalk — GitHub থেকে Render Free-তে Deploy

## GitHub upload
1. এই ZIP Extract করো।
2. এই ফোল্ডারের ভেতরের সব ফাইল ও ফোল্ডার GitHub repository-র root-এ upload করো। `server.js`, `package.json`, `render.yaml`, `public/` যেন repository-র root level-এ থাকে; অতিরিক্ত parent folder-এর ভিতরে নয়।
3. `.env` বা password/secret কখনো GitHub-এ upload করবে না। `.env.example` রাখা যাবে।

## Render Free Web Service
1. Render Dashboard → New → Web Service → GitHub repository নির্বাচন করো।
2. Runtime: Node; Branch: main (তোমার default branch ভিন্ন হলে সেটি); Build Command: `npm ci`; Start Command: `npm start`.
3. Instance Type: Free নির্বাচন করো। এই ZIP-এর `render.yaml`-এও `plan: free` সেট করা আছে, এবং কোনো Persistent Disk নেই।
4. Environment Variables: `TRUST_PROXY=1`; `NODE_VERSION=22.9.0` (render.yaml-এ আছে)। `PORT` নিজে সেট করবে না।
5. Deploy হলে `/api/health` খুলে `ok: true` দেখো। Admin: `/admin`। প্রথম Admin setup code Render Logs-এ দেখাবে।

## গুরুত্বপূর্ণ Free Hosting সীমাবদ্ধতা
- Free Web Service inactivity-তে sleep করে; প্রথম request ধীর হতে পারে।
- Free Web Service-এ Persistent Disk নেই। `data/`-এর user, report, request, block এবং admin-related data restart/redeploy/instance replacement-এ হারাতে পারে। বাস্তব ব্যবহারকারীর ডেটা রাখার আগে persistent database/external storage যুক্ত করো।
- GitHub Pages Node.js/Socket.IO server চালাতে পারে না; Render Web Service দরকার।

## Local run
```bash
npm ci
npm start
```
Website: `http://localhost:3000`  
Admin: `http://localhost:3000/admin`

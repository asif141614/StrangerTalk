# StrangerTalk — GitHub থেকে Render-এ লাইভ করার নিয়ম

এটি Node.js + Express + Socket.IO অ্যাপ। শুধু GitHub Pages-এ দিলে chat server বা Admin API চলবে না। GitHub-এ source code রাখবে, আর Render-এ server চালাবে।

## GitHub-এ আপলোড

1. ZIP extract করো।
2. `StrangerTalk-Private-Roboto-Plus` ফোল্ডারের **ভেতরের সব ফাইল** GitHub repository-র root-এ upload করো। অর্থাৎ `package.json`, `server.js`, `render.yaml` সরাসরি repository-র প্রথম স্তরে থাকতে হবে।
3. `.env` বা password/secret কখনো GitHub-এ upload করবে না। `.gitignore` ইতিমধ্যে এগুলো ignore করার জন্য আছে।

## Render-এ Deploy

1. Render.com-এ account খুলে **New → Blueprint** নির্বাচন করো।
2. GitHub repository connect করে `render.yaml` apply করো।
3. Blueprint Node web service এবং `data/`-এর জন্য persistent disk তৈরি করবে। এই disk-টি রেখো; না হলে redeploy/restart-এর পর user ও admin data হারাতে পারে। এই disk-সহ Starter service paid।
4. Render Environment-এ `TRUST_PROXY=1` আছে নিশ্চিত করো। Production-এ `DEV_COUNTRY` set কোরো না।
5. Deploy শেষ হলে `https://তোমার-service.onrender.com/admin` খোলো। Render-এর service logs-এ `ADMIN SETUP CODE` খুঁজে বের করো।
6. Setup code দিয়ে প্রথম Super Admin তৈরি করো। শক্তিশালী, আলাদা password ব্যবহার করবে এবং কাউকে দেবে না।
7. `https://তোমার-service.onrender.com/api/health` খুলে `"ok":true` দেখো। তারপর মূল website ও Admin Panel পরীক্ষা করো।

## লোকাল কম্পিউটারে চালানো

```powershell
Copy-Item .env.example .env
npm.cmd ci
npm.cmd start
```

Website: `http://localhost:3000`  
Admin: `http://localhost:3000/admin`

## গুরুত্বপূর্ণ

- GitHub Pages এই Node.js server চালাতে পারে না। Render/Railway/VPS-এর মতো Node.js hosting লাগবে।
- `data/` persistent disk-এ mount থাকতে হবে।
- Admin setup code ও password গোপন রাখবে।
- Deploy করার পর chat, matching, friend request, report এবং Admin login আলাদাভাবে পরীক্ষা করবে।

const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 1e5 });
const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.join(__dirname, 'data');
const REPORTS_FILE = path.join(DATA_DIR, 'reports.json');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
fs.mkdirSync(DATA_DIR, { recursive: true });
for (const [file, initial] of [[REPORTS_FILE, '[]'], [USERS_FILE, '{}']]) {
  if (!fs.existsSync(file)) fs.writeFileSync(file, initial, 'utf8');
}
app.disable('x-powered-by');
app.use((req, res, next) => { res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' }); next(); });

const GATED = ['find-stranger', 'next-stranger', 'send-request', 'respond-request', 'chat-message', 'direct-message', 'open-favorite-chat', 'send-reel'];
const waiting = [];
const partners = new Map();             // random chat socket -> partner socket
const directPartners = new Map();       // mutual-favourite chat socket -> partner socket
const preferences = new Map();
const blockedPairs = new Set();
const userSockets = new Map();           // stable anonymous user ID -> socket ID
let users = readJson(USERS_FILE, {});
const REQUESTS_FILE = path.join(DATA_DIR, 'requests.json');
const BLOCKS_FILE = path.join(DATA_DIR, 'blocks.json');
let requests = readJson(REQUESTS_FILE, []);
readJson(BLOCKS_FILE, []).forEach(k => blockedPairs.add(k));
const receipts = new Map(), chatLog = new Map(), humans = new Map(), ipCount = new Map();
const isHuman = id => (humans.get(id) || 0) > Date.now();
const SEG = ['abcdef','bc','abged','abgcd','fgbc','afgcd','afgedc','abc','abcdefg','abcdfg'];
const PTS = { a:[0,0,16,0], b:[16,0,16,15], c:[16,15,16,30], d:[0,30,16,30], e:[0,15,0,30], f:[0,0,0,15], g:[0,15,16,15] };
function makeCaptcha() {
  const code = String(crypto.randomInt(10000, 100000)), j = () => crypto.randomInt(-2, 3);
  let d = '';
  [...code].forEach((n, i) => [...SEG[n]].forEach(k => { const [a, b, c, e] = PTS[k], x = 14 + i * 30; d += `M${x+a+j()} ${12+b+j()}L${x+c+j()} ${12+e+j()}`; }));
  for (let i = 0; i < 4; i++) d += `M${crypto.randomInt(0,60)} ${crypto.randomInt(0,56)}L${crypto.randomInt(100,170)} ${crypto.randomInt(0,56)}`;
  return { code, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="170" height="56"><path d="${d}" stroke="#ff7890" stroke-width="2" fill="none"/></svg>` };
}
const save = (file, data) => { fs.writeFileSync(file + '.tmp', JSON.stringify(data)); fs.renameSync(file + '.tmp', file); };

function readJson(file, fallback) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function saveUsers() { save(USERS_FILE, users); }
function clean(value, max = 500) { return String(value ?? '').replace(/[<>]/g, '').trim().slice(0, max); }
function pairKey(a, b) { return [a, b].sort().join(':'); }
function ensureUser(id) {
  if (!users[id]) users[id] = { notifications: [], createdAt: new Date().toISOString() };
  if (!Array.isArray(users[id].notifications)) users[id].notifications = [];
  return users[id];
}
function onlineCount() { return userSockets.size; }
function stats() { io.emit('stats', { online: onlineCount(), waiting: waiting.length }); }
function isOnline(id) { return userSockets.has(id); }
const between = (a, b) => requests.find(r => pairKey(r.from, r.to) === pairKey(a, b));
function isMutual(a, b) { return between(a, b)?.status === 'accepted' && !blockedPairs.has(pairKey(a, b)); }
const contactCount = id => requests.filter(r => r.status === 'accepted' && (r.from === id || r.to === id)).length;
function limitHit(socket, otherId) {
  const max = admin.setting('maxFriends'), mine = contactCount(socket.userId) >= max;
  if (!mine && contactCount(otherId) < max) return false;
  socket.emit('limit-reached', mine ? 'তোমার Friend limit পূর্ণ হয়ে গেছে। নতুন কাউকে নিতে হলে আগে একজনকে Remove করো।' : 'এই User-এর Friend limit পূর্ণ, তাই এখন Friend হওয়া যাবে না।');
  return true;
}
function publicFavorites(id) {
  return requests.filter(r => r.from === id || r.to === id).map(r => {
    const other = r.from === id ? r.to : r.from;
    return { id: other, requestId: r.id, status: r.status, incoming: r.to === id, mutual: r.status === 'accepted', online: isOnline(other), lastSeen: users[other]?.lastSeen || null, label: `Stranger #${other.slice(0, 5).toUpperCase()}` };
  });
}
function emitFavorites(id) {
  const sid = userSockets.get(id); const s = sid && io.sockets.sockets.get(sid);
  if (s) s.emit('favorites-list', publicFavorites(id));
}
function notifyUser(targetId, notification) {
  const record = ensureUser(targetId);
  const item = { id: crypto.randomUUID(), ...notification, createdAt: Date.now(), read: false };
  record.notifications.unshift(item);
  record.notifications = record.notifications.slice(0, 50);
  saveUsers();
  const sid = userSockets.get(targetId); const target = sid && io.sockets.sockets.get(sid);
  if (target) target.emit('notification', item);
}
function removeFromQueue(id) { const i = waiting.findIndex(x => x.socketId === id); if (i !== -1) waiting.splice(i, 1); }
function endRandom(id, reason = 'ended') {
  const otherId = partners.get(id); if (!otherId) return false;
  partners.delete(id); partners.delete(otherId);
  const other = io.sockets.sockets.get(otherId);
  if (other) other.emit('partner-left', { reason });
  return true;
}
function endDirect(id, reason = 'ended') {
  const otherId = directPartners.get(id); if (!otherId) return false;
  directPartners.delete(id); directPartners.delete(otherId);
  const other = io.sockets.sockets.get(otherId);
  if (other) other.emit('direct-chat-ended', { reason });
  return true;
}
function canMatch(me, candidate) {
  if (me.socketId === candidate.socketId || partners.has(me.socketId) || partners.has(candidate.socketId)) return false;
  if (blockedPairs.has(pairKey(me.userId, candidate.userId))) return false;
  const a = preferences.get(me.socketId) || {}; const b = preferences.get(candidate.socketId) || {};
  if (a.region === 'bd' && candidate.country !== 'Bangladesh') return false;
  if (b.region === 'bd' && me.country !== 'Bangladesh') return false;
  return true;
}
function tryMatch(socket) {
  if (!socket.connected) return;
  removeFromQueue(socket.id); endRandom(socket.id, 'next'); endDirect(socket.id, 'next');
  const pref = preferences.get(socket.id) || { region: 'world', country: 'Unknown' };
  const me = { socketId: socket.id, userId: socket.userId, country: socket.geo.country, code: socket.geo.code };
  const index = waiting.findIndex(candidate => canMatch(me, candidate));
  if (index >= 0) {
    const other = waiting.splice(index, 1)[0];
    partners.set(socket.id, other.socketId); partners.set(other.socketId, socket.id);
    admin.event('conv');
    socket.emit('matched', { userId: other.userId, country: other.country, code: other.code });
    io.sockets.sockets.get(other.socketId)?.emit('matched', { userId: me.userId, country: me.country, code: me.code });
  } else {
    waiting.push(me); socket.emit('searching', { waiting: true });
  }
  stats();
}

// Load optional UI animation names safely. The server can still start if this
// static asset is accidentally omitted during a hosting upload.
const ANIMS = (() => {
  try { return require(path.join(__dirname, 'public', 'anims.js')); }
  catch (err) {
    console.warn('Animation list unavailable; continuing without message animations:', err.message);
    return [];
  }
})();
const moderationReason = require(path.join(__dirname, 'public', 'moderation.js'));
function blockedText(socket, text) {
  const hit = moderationReason.detail(text) || (admin.isSpam(socket.userId, text) && { category: 'spam', rule: 'spam.repeat', message: 'একই message বারবার পাঠানো যাবে না।' });
  if (!hit) return false;
  const action = admin.violation(socket.userId, hit);
  socket.emit('message-rejected', hit.message + (action === 'warned' ? ' ⚠ বারবার নিয়ম ভাঙলে Account Suspend হবে।' : ''));
  return true;
}
function reelUrl(raw) {
  let u; try { u = new URL(String(raw).trim().slice(0, 300)); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.port) return null;
  const host = u.hostname.replace(/^(www|m)\./, '');
  const rules = { 'instagram.com': [/^\/reels?\/([\w-]{5,40})\/?$/, 'https://www.instagram.com/reel/'], 'facebook.com': [/^\/(?:reel\/(\d{5,30}))\/?$/, 'https://www.facebook.com/reel/'], 'youtube.com': [/^\/shorts\/([\w-]{11})\/?$/, 'https://www.youtube.com/shorts/'] };
  if (host === 'facebook.com') { const s = u.pathname.match(/^\/share\/r\/([\w-]{5,40})\/?$/); if (s) return `https://www.facebook.com/share/r/${s[1]}/`; }
  const rule = rules[host], m = rule && u.pathname.match(rule[0]);
  return m ? rule[1] + m[1] : null;
}
function relayMessage(socket, target, text, eventName = 'chat-message', style = {}) {
  const anim = ANIMS.includes(style?.anim) ? style.anim : '';
  const color = /^#[0-9a-f]{6}$/i.test(style?.color) ? style.color : '';
  const packet = { anim, color, reel: style?.reel === true, id: crypto.randomUUID(), text, time: Date.now() };
  receipts.set(packet.id, { from: socket.id, to: target.id });
  if (receipts.size > 20000) receipts.delete(receipts.keys().next().value);
  chatLog.set(packet.id, { from: socket.id, to: target.id });
  if (chatLog.size > 20000) chatLog.delete(chatLog.keys().next().value);
  socket.emit('message-sent', packet);
  target.emit(eventName, packet);
}
const geoCache = new Map();
async function lookupCountry(socket) {
  let ip = socket.handshake.address;
  const local = a => /^(::ffff:)?(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)|^(::1|f[cd])/.test(a);
  if (process.env.TRUST_PROXY === '1' || (local(ip) && socket.handshake.headers['x-forwarded-for'])) ip = String(socket.handshake.headers['x-forwarded-for'] || ip).split(',').pop().trim();
  ip = ip.replace(/^::ffff:/, '');
  if (geoCache.has(ip)) return geoCache.get(ip);
  let geo = { country: 'Unknown', code: '' };
  // local test: private IP has no country, so look up this network's public IP
  const target = local(ip) ? '' : encodeURIComponent(ip);
  try {
    const d = await (await fetch(`https://ipwho.is/${target}`, { signal: AbortSignal.timeout(3000) })).json();
    if (d.success) { geo = { country: d.country, code: d.country_code }; if (geoCache.size > 5000) geoCache.clear(); geoCache.set(ip, geo); }
  } catch (e) { console.warn('Country lookup failed:', e.message); }
  if (geo.country === 'Unknown' && local(ip) && process.env.DEV_COUNTRY === 'BD') geo = { country: 'Bangladesh', code: 'BD' };
  return geo;
}

const admin = require('./server/admin')({
  app, io, DATA_DIR,
  users: () => users, requests: () => requests, reports: () => readJson(REPORTS_FILE, []),
  userSockets: () => userSockets, partners: () => partners, directPartners: () => directPartners, waiting: () => waiting, isOnline,
  kick(id, message) { const sid = userSockets.get(id), s = sid && io.sockets.sockets.get(sid); if (!s) return; removeFromQueue(s.id); endRandom(s.id, 'restricted'); endDirect(s.id, 'restricted'); s.emit('account-restricted', message); stats(); },
  reload() { users = readJson(USERS_FILE, {}); requests = readJson(REQUESTS_FILE, []); blockedPairs.clear(); readJson(BLOCKS_FILE, []).forEach(k => blockedPairs.add(k)); }
});
app.use(express.static(path.join(__dirname, 'public')));
app.use('/flags', express.static(path.join(__dirname, 'node_modules', 'flag-icons', 'flags', '4x3')));
app.get('/api/public-config', (_req, res) => res.json(admin.publicConfig()));
app.get('/api/health', (_req, res) => res.json({ ok: true, service: 'StrangerTalk', online: onlineCount(), waiting: waiting.length, bots: false }));

io.use(async (socket, next) => {
  const token = String(socket.handshake.auth?.token || '');
  if (!/^[a-f0-9-]{36}$/i.test(token)) return next(new Error('Invalid session'));
  const h = crypto.createHash('sha256').update(token).digest('hex');
  socket.userId = `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20,32)}`;
  if (!users[socket.userId] && !admin.setting('allowNewUsers')) return next(new Error('Registration closed'));
  socket.ip = String((process.env.TRUST_PROXY === '1' && socket.handshake.headers['x-forwarded-for']) || socket.handshake.address).split(',').pop().trim();
  if ((ipCount.get(socket.ip) || 0) >= 20) return next(new Error('Too many connections'));
  socket.geo = await lookupCountry(socket);
  next();
});

io.on('connection', socket => {
  const isNew = !users[socket.userId];
  const user = ensureUser(socket.userId);
  Object.assign(user, { country: socket.geo.country, code: socket.geo.code });
  admin.touch(socket.userId, isNew);
  const previousSocketId = userSockets.get(socket.userId);
  if (previousSocketId && previousSocketId !== socket.id) {
    const previous = io.sockets.sockets.get(previousSocketId);
    if (previous) previous.disconnect(true);
  }
  userSockets.set(socket.userId, socket.id);
  saveUsers();
  ipCount.set(socket.ip, (ipCount.get(socket.ip) || 0) + 1);
  socket.on('disconnect', () => ipCount.set(socket.ip, Math.max(0, ipCount.get(socket.ip) - 1)));
  let hits = [], sent = [], captcha = null;
  socket.on('captcha-get', (_d, reply) => {
    if (typeof reply !== 'function') return;
    captcha = { ...makeCaptcha(), at: Date.now() }; reply(captcha.svg);
  });
  socket.on('captcha-answer', (d, reply) => {
    if (typeof reply !== 'function') return;
    const age = captcha ? Date.now() - captcha.at : 0;
    const ok = !!captcha && !d?.website && age > 1200 && age < 180000 && d?.code === captcha.code;
    captcha = null;
    if (ok) humans.set(socket.userId, Date.now() + 12 * 3600e3);
    reply(ok);
  });
  socket.on('client-block', d => {   // the browser stopped a message; only the rule id is reported, never the text
    const category = moderationReason.rules[d?.rule]; if (!category || admin.restricted(socket.userId)) return;
    const action = admin.violation(socket.userId, { category, rule: d.rule });
    if (action === 'warned') socket.emit('action-error', '⚠ বারবার নিয়ম ভাঙলে Account Suspend হবে।');
  });
  socket.on('react', d => {
    const m = chatLog.get(d?.id);
    if (!m || (m.from !== socket.id && m.to !== socket.id) || !['❤️','😂','👍','😮','😢','🔥'].includes(d.emoji)) return;
    for (const sid of [m.from, m.to]) io.sockets.sockets.get(sid)?.emit('reaction', { id: d.id, emoji: d.emoji, by: sid === socket.id ? 'me' : 'them' });
  });
  socket.use(([event, data], next) => {
    if (data !== undefined && (data === null || typeof data !== 'object')) return;
    const now = Date.now(); hits = hits.filter(t => now - t < 5000); hits.push(now);
    admin.touch(socket.userId);
    if (GATED.includes(event)) {
      if (admin.restricted(socket.userId)) return socket.emit('account-restricted', admin.state(socket.userId) === 'banned' ? 'তোমার Account Ban করা হয়েছে।' : 'তোমার Account সাময়িকভাবে Suspend করা হয়েছে।');
      if (admin.setting('maintenance')) return socket.emit('account-restricted', 'সাইট এখন Maintenance-এ আছে। একটু পরে আবার চেষ্টা করো।');
    }
    if (['find-stranger','next-stranger','send-request','respond-request','chat-message','direct-message','open-favorite-chat','react','send-reel'].includes(event) && !isHuman(socket.userId)) return socket.emit('need-captcha');
    if (event === 'chat-message' || event === 'direct-message') {
      sent = sent.filter(t => now - t < 5000); sent.push(now);
      if (sent.length > admin.setting('rateMsgs')) return socket.emit('action-error', 'খুব দ্রুত message পাঠাচ্ছ। একটু অপেক্ষা করো।');
    }
    if (hits.length > 60) return socket.emit('action-error', 'একটু ধীরে করো।');
    next();
  });
  const peer = () => io.sockets.sockets.get(partners.get(socket.id) || directPartners.get(socket.id));
  socket.on('typing', d => peer()?.emit('typing', !!d?.on));
  for (const state of ['delivered', 'seen']) socket.on(state, d => {
    const r = receipts.get(d?.id);
    if (r?.to !== socket.id) return;
    io.sockets.sockets.get(r.from)?.emit('receipt', { id: d.id, state });
    if (state === 'seen') receipts.delete(d.id);
  });
  socket.emit('identity', { max: admin.setting('maxFriends'), human: isHuman(socket.userId), userId: socket.userId, ...socket.geo });
  socket.emit('favorites-list', publicFavorites(socket.userId));
  socket.emit('notifications-list', user.notifications);
  stats(); publicFavorites(socket.userId).forEach(p => emitFavorites(p.id));

  socket.on('my-country', d => {
    if (socket.geo.code || !/^[A-Z]{2}$/.test(d?.code)) return;
    socket.geo = { country: clean(d.country, 40), code: d.code }; Object.assign(ensureUser(socket.userId), socket.geo);
    const p = preferences.get(socket.id); if (p) Object.assign(p, socket.geo);
    const w = waiting.find(x => x.socketId === socket.id); if (w) Object.assign(w, socket.geo);
  });
  socket.on('set-preferences', data => {
    preferences.set(socket.id, { region: data?.region === 'bd' ? 'bd' : 'world',  });
  });
  socket.on('find-stranger', () => tryMatch(socket));
  socket.on('next-stranger', () => tryMatch(socket));
  socket.on('leave-chat', () => { removeFromQueue(socket.id); endRandom(socket.id, 'left'); endDirect(socket.id, 'left'); socket.emit('chat-left'); stats(); });

  socket.on('send-request', () => {
    const other = io.sockets.sockets.get(partners.get(socket.id));
    if (!other) return socket.emit('action-error', 'এখন কেউ Connected নেই।');
    const old = between(socket.userId, other.userId);
    if (old?.status === 'declined') requests = requests.filter(x => x !== old);
    else if (old) return socket.emit('action-error', 'Request আগেই আছে।');
    if (limitHit(socket, other.userId)) return;
    requests.push({ id: crypto.randomUUID(), from: socket.userId, to: other.userId, status: 'pending', createdAt: Date.now() }); admin.event('freq');
    save(REQUESTS_FILE, requests); emitFavorites(socket.userId); emitFavorites(other.userId);
    notifyUser(other.userId, { type: 'request', text: 'নতুন Contact Request এসেছে।' });
  });
  socket.on('respond-request', data => {
    const r = requests.find(x => x.id === data?.id && x.to === socket.userId && x.status === 'pending');
    if (!r) return;
    if (data.accept && limitHit(socket, r.from)) return emitFavorites(socket.userId);
    r.status = data.accept ? 'accepted' : 'declined'; r.answeredAt = Date.now(); admin.event(data.accept ? 'facc' : 'fdec');
    save(REQUESTS_FILE, requests); emitFavorites(r.from); emitFavorites(r.to);
    if (data.accept) notifyUser(r.from, { type: 'accepted', text: 'তোমার Contact Request Accept হয়েছে।' });
  });
  socket.on('remove-favorite', data => {
    const r = between(socket.userId, String(data?.userId || ''));
    if (r?.status !== 'accepted') return;
    requests = requests.filter(x => x !== r); save(REQUESTS_FILE, requests); admin.event('removed');
    emitFavorites(r.from); emitFavorites(r.to);
    if (peer()?.userId === data.userId) endDirect(socket.id, 'removed');
  });
  socket.on('open-favorite-chat', data => {
    const targetId = String(data?.userId || '');
    if (!isMutual(socket.userId, targetId)) return socket.emit('action-error', 'Request Accept হলে তবেই Private Chat করা যাবে।');
    const targetSid = userSockets.get(targetId); const target = targetSid && io.sockets.sockets.get(targetSid);
    if (!target) return socket.emit('action-error', 'এই Favourite User এখন Offline।');
    removeFromQueue(socket.id); removeFromQueue(target.id); endRandom(socket.id, 'direct-chat'); endRandom(target.id, 'direct-chat'); endDirect(socket.id, 'switch');
    const existing = directPartners.get(target.id);
    if (existing && existing !== socket.id) endDirect(target.id, 'switch');
    directPartners.set(socket.id, target.id); directPartners.set(target.id, socket.id);
    socket.emit('direct-chat-opened', { ...target.geo, userId: targetId, label: `Stranger #${targetId.slice(0,5).toUpperCase()}` });
    target.emit('direct-chat-invited', { ...socket.geo, userId: socket.userId, label: `Stranger #${socket.userId.slice(0,5).toUpperCase()}` });
  });
  socket.on('send-reel', data => {
    const target = io.sockets.sockets.get(directPartners.get(socket.id));
    if (!target || directPartners.get(target.id) !== socket.id || !isMutual(socket.userId, target.userId)) return socket.emit('action-error', 'Reels শুধু Friend-এর private chat-এ পাঠানো যায়।');
    const url = reelUrl(data?.url);
    if (!url) return socket.emit('message-rejected', 'শুধু Instagram Reel, Facebook Reel বা YouTube Shorts-এর link দেওয়া যাবে।');
    relayMessage(socket, target, url, 'direct-message', { reel: true });
  });
  socket.on('direct-message', data => {
    const text = clean(data?.text, 700); if (!text) return;
    if (blockedText(socket, text)) return;
    const targetSid = directPartners.get(socket.id); const target = targetSid && io.sockets.sockets.get(targetSid);
    if (!target || directPartners.get(targetSid) !== socket.id || !isMutual(socket.userId, target.userId)) return socket.emit('action-error', 'এই Private Chat আর সক্রিয় নেই।');
    relayMessage(socket, target, text, 'direct-message', data);
    notifyUser(target.userId, { type: 'private-message', from: socket.userId, text: 'তোমার Mutual Favourite থেকে নতুন Message এসেছে।' });
  });
  socket.on('chat-message', data => {
    const text = clean(data?.text, 700); if (!text) return;
    if (blockedText(socket, text)) return;
    const partnerId = partners.get(socket.id); if (!partnerId) return;
    const target = io.sockets.sockets.get(partnerId);
    if (!target || partners.get(partnerId) !== socket.id) { endRandom(socket.id, 'disconnected'); return; }
    relayMessage(socket, target, text, 'chat-message', data);
  });
  socket.on('mark-notifications-read', () => {
    ensureUser(socket.userId).notifications.forEach(item => { item.read = true; }); saveUsers(); socket.emit('notifications-list', ensureUser(socket.userId).notifications);
  });
  socket.on('report-user', data => {
    const partnerId = partners.get(socket.id); const report = { id: crypto.randomUUID(), createdAt: new Date().toISOString(), reporter: socket.userId, reportedUser: partnerId ? io.sockets.sockets.get(partnerId)?.userId || 'unknown' : 'unknown', reason: clean(data?.reason || 'Other', 100) };
    const reports = readJson(REPORTS_FILE, []); reports.push(report); save(REPORTS_FILE, reports); admin.event('reports'); admin.notify('report', 'নতুন Report এসেছে');
    removeFromQueue(socket.id); endRandom(socket.id, 'reported'); socket.emit('report-received'); stats();
  });
  socket.on('block-user', () => {
    const partnerId = partners.get(socket.id); if (partnerId) { const target = io.sockets.sockets.get(partnerId); if (target) { blockedPairs.add(pairKey(socket.userId, target.userId)); save(BLOCKS_FILE, [...blockedPairs]); } }
    removeFromQueue(socket.id); endRandom(socket.id, 'blocked'); socket.emit('blocked-confirmed'); stats();
  });
  socket.on('disconnect', () => {
    removeFromQueue(socket.id); endRandom(socket.id, 'disconnected'); endDirect(socket.id, 'disconnected');
    if (userSockets.get(socket.userId) === socket.id) userSockets.delete(socket.userId);
    preferences.delete(socket.id);
    if (!userSockets.has(socket.userId)) { ensureUser(socket.userId).lastSeen = Date.now(); saveUsers(); }
    publicFavorites(socket.userId).forEach(p => emitFavorites(p.id)); stats();
  });
});

server.listen(PORT, '0.0.0.0', () => console.log(`StrangerTalk running at http://localhost:${PORT}`));
for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => { io.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); });

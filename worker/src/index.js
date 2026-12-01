// 芒果工具箱 v3 — Cloudflare Worker + D1 云端同步
// 新增：账号密码登录 + 面板设置（主题模式 / 主题颜色）。
// 登录：默认账号 admin、密码 123456，登录后去“设置”里改。
// CF 面板部署时也可以设账号密码：运行时变量（Settings → Variables and Secrets，
// 注意是运行时那栏，不是构建变量）加 TB_ADMIN_USER、TB_ADMIN_PASS，设了就以 CF 的为准，
// 面板里改密码会提示去 CF 改。密码在 D1 里只存 SHA-256，不存明文。
const SEED_GROUPS = [
  { id: "g-mail", name: "邮箱管理", sort: 1 },
  { id: "g-net", name: "网络工具", sort: 2 },
  { id: "g-nav", name: "收藏导航", sort: 3 },
];
const SEED_ITEMS = [
  { id: "i-mailcenter", group_id: "g-mail", name: "Mail Center", url: "https://mangguo.lele.pp.ua", note: "芒果邮箱管理中心，多邮箱聚合", icon: "邮", color: "c-green", sort: 1 },
  { id: "i-mangomail", group_id: "g-mail", name: "Mango-Mail", url: "https://mango-mail.53424209.workers.dev", note: "独立域名邮箱面板", icon: "M", color: "c-orange", sort: 2 },
  { id: "i-henna", group_id: "g-mail", name: "Henna 邮箱", url: "https://email.070605.xyz", note: "Henna 域名邮箱", icon: "H", color: "c-blue", sort: 3 },
  { id: "i-cloudmail", group_id: "g-mail", name: "Cloud Mail", url: "https://cfmail.151819.xyz", note: "Cloud Mail 域名邮箱", icon: "C", color: "c-teal", sort: 4 },
  { id: "i-tunnel", group_id: "g-net", name: "Tunnel 管理面板", url: "https://tunnelpanel.160706.xyz", note: "Cloudflare Tunnel / CDN 回源管理", icon: "隧", color: "c-dark", sort: 1 },
  { id: "i-singbox", group_id: "g-net", name: "Singbox 工具", url: "https://singbox.lele88.pp.ua", note: "Sing-box / MTProxy 生成工具", icon: "S", color: "c-purple", sort: 2 },
  { id: "i-bookmark", group_id: "g-nav", name: "芒果书签", url: "https://iori-nav01.pages.dev", note: "书签导航，浏览器同步", icon: "书", color: "c-pink", sort: 1 },
];
const COLORS = ["c-green", "c-blue", "c-orange", "c-teal", "c-purple", "c-pink", "c-dark"];
const DEFAULT_ACCENT = "#15803d";

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", ...extraHeaders } });
}
function uid(prefix) {
  return prefix + "-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}
async function sha256hex(str) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function ensureSchema(db) {
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0)"),
    db.prepare("CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, group_id TEXT NOT NULL, name TEXT NOT NULL, url TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', icon TEXT NOT NULL DEFAULT '', color TEXT NOT NULL DEFAULT 'c-green', sort INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT 0)"),
    db.prepare("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)"),
  ]);
  const count = await db.prepare("SELECT COUNT(*) AS n FROM groups").first();
  if (!count || count.n === 0) {
    const now = Date.now();
    for (const g of SEED_GROUPS) {
      await db.prepare("INSERT INTO groups (id, name, sort) VALUES (?, ?, ?)").bind(g.id, g.name, g.sort).run();
    }
    for (const it of SEED_ITEMS) {
      await db.prepare("INSERT INTO items (id, group_id, name, url, note, icon, color, sort, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(it.id, it.group_id, it.name, it.url, it.note, it.icon, it.color, it.sort, now).run();
    }
  }
  const settings = await getSettings(db);
  if (!settings.admin_user) await db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('admin_user', 'admin')").run();
  if (!settings.admin_pass_hash) await db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('admin_pass_hash', ?)").bind(await sha256hex("123456")).run();
  if (!settings.theme_accent) await db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('theme_accent', ?)").bind(DEFAULT_ACCENT).run();
  if (!settings.theme_mode) await db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('theme_mode', 'light')").run();
  if (!settings.site_subtitle) await db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('site_subtitle', ?)").bind("你的项目都在这儿，点卡片就进 · 手机电脑通用").run();
}
async function getSettings(db) {
  const rows = await db.prepare("SELECT key, value FROM settings").all();
  const out = {};
  for (const r of rows.results || []) out[r.key] = r.value;
  return out;
}
async function loadAll(db) {
  const groups = await db.prepare("SELECT * FROM groups ORDER BY sort ASC, name ASC").all();
  const items = await db.prepare("SELECT * FROM items ORDER BY sort ASC, created_at ASC").all();
  return { groups: groups.results || [], items: items.results || [] };
}
// 生效的账号密码：CF 运行时变量优先于 D1
async function effectiveAuth(env) {
  const settings = await getSettings(env.DB);
  const adminUser = (env.TB_ADMIN_USER || settings.admin_user || "admin").trim();
  const passHash = env.TB_ADMIN_PASS ? await sha256hex(env.TB_ADMIN_PASS) : settings.admin_pass_hash;
  const envAuth = Boolean(env.TB_ADMIN_PASS || env.TB_ADMIN_USER);
  return { adminUser, passHash, envAuth, settings };
}
async function sessionToken(passHash) {
  return sha256hex(passHash + "|mango-toolbox-session");
}
function getCookie(request, name) {
  const raw = request.headers.get("Cookie") || "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return "";
}
async function isAuthed(request, env) {
  const auth = await effectiveAuth(env);
  const token = getCookie(request, "tb_session");
  if (!token || !auth.passHash) return null;
  return token === (await sessionToken(auth.passHash)) ? auth : null;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path.startsWith("/api/")) {
      try {
        if (!env.DB) return json({ ok: false, error: "D1 未绑定：去 Cloudflare 面板绑 mango-toolbox-db" }, 500);
        await ensureSchema(env.DB);
        // 登录 / 退出（不需先登录）
        if (path === "/api/login" && request.method === "POST") {
          const b = await request.json();
          const auth = await effectiveAuth(env);
          const user = String(b.user || "").trim();
          const passHash = await sha256hex(String(b.pass || ""));
          if (user !== auth.adminUser || passHash !== auth.passHash) return json({ ok: false, error: "账号或密码不对" }, 401);
          const token = await sessionToken(auth.passHash);
          return json({ ok: true }, 200, { "Set-Cookie": `tb_session=${token}; Path=/; Max-Age=${30 * 24 * 3600}; HttpOnly; SameSite=Lax; Secure` });
        }
        if (path === "/api/logout" && request.method === "POST") {
          return json({ ok: true }, 200, { "Set-Cookie": "tb_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax" });
        }
        // 其余接口都要登录
        const auth = await isAuthed(request, env);
        if (!auth) return json({ ok: false, error: "unauthorized" }, 401);
        if (path === "/api/data" && request.method === "GET") {
          return json({ ok: true, ...(await loadAll(env.DB)) });
        }
        if (path === "/api/settings" && request.method === "GET") {
          return json({ ok: true, admin_user: auth.adminUser, theme_accent: auth.settings.theme_accent || DEFAULT_ACCENT, theme_mode: auth.settings.theme_mode || "light", site_subtitle: auth.settings.site_subtitle || "你的项目都在这儿，点卡片就进 · 手机电脑通用", env_auth: auth.envAuth });
        }
        if (path === "/api/settings" && request.method === "POST") {
          const b = await request.json();
          const accent = String(b.theme_accent || "").trim();
          const mode = String(b.theme_mode || "").trim();
          if (accent && /^#[0-9a-fA-F]{6}$/.test(accent)) await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('theme_accent', ?)").bind(accent).run();
          if (mode === "light" || mode === "dark") await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('theme_mode', ?)").bind(mode).run();
          const subtitle = String(b.site_subtitle || "").trim();
          if (subtitle) await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('site_subtitle', ?)").bind(subtitle).run();
          const newUser = String(b.new_user || "").trim();
          const newPass = String(b.new_pass || "");
          if (newUser || newPass) {
            if (auth.envAuth) return json({ ok: false, error: "CF 面板已设账号密码（TB_ADMIN_USER / TB_ADMIN_PASS），面板里改不了，去 CF 面板改这两个变量" }, 400);
            const currentHash = await sha256hex(String(b.current_pass || ""));
            if (currentHash !== auth.passHash) return json({ ok: false, error: "当前密码不对" }, 400);
            if (newUser) await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('admin_user', ?)").bind(newUser).run();
            if (newPass) {
              if (newPass.length < 4) return json({ ok: false, error: "新密码至少 4 位" }, 400);
              await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('admin_pass_hash', ?)").bind(await sha256hex(newPass)).run();
            }
            // 改了账号密码要重新登录
            return json({ ok: true, relogin: true }, 200, { "Set-Cookie": "tb_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax" });
          }
          return json({ ok: true });
        }
        if (path === "/api/groups" && request.method === "POST") {
          const b = await request.json();
          const name = String(b.name || "").trim();
          if (!name) return json({ ok: false, error: "分组名不能为空" }, 400);
          const id = uid("g");
          const max = await env.DB.prepare("SELECT COALESCE(MAX(sort),0) AS m FROM groups").first();
          await env.DB.prepare("INSERT INTO groups (id, name, sort) VALUES (?, ?, ?)").bind(id, name, (max?.m || 0) + 1).run();
          return json({ ok: true, id });
        }
        const gm = path.match(/^\/api\/groups\/([^/]+)$/);
        if (gm && request.method === "PUT") {
          const b = await request.json();
          const name = String(b.name || "").trim();
          if (!name) return json({ ok: false, error: "分组名不能为空" }, 400);
          await env.DB.prepare("UPDATE groups SET name=? WHERE id=?").bind(name, gm[1]).run();
          return json({ ok: true });
        }
        if (gm && request.method === "DELETE") {
          const all = await loadAll(env.DB);
          let ungrouped = all.groups.find((g) => g.name === "未分组");
          if (!ungrouped) {
            const id = uid("g");
            await env.DB.prepare("INSERT INTO groups (id, name, sort) VALUES (?, ?, ?)").bind(id, "未分组", 99).run();
            ungrouped = { id };
          }
          await env.DB.prepare("UPDATE items SET group_id=? WHERE group_id=?").bind(ungrouped.id, gm[1]).run();
          await env.DB.prepare("DELETE FROM groups WHERE id=?").bind(gm[1]).run();
          return json({ ok: true });
        }
        if (path === "/api/items" && request.method === "POST") {
          const b = await request.json();
          const name = String(b.name || "").trim();
          let itemUrl = String(b.url || "").trim();
          const note = String(b.note || "").trim();
          const group_id = String(b.group_id || "").trim();
          if (!name || !itemUrl || !group_id) return json({ ok: false, error: "名字、网址、分组都要填" }, 400);
          if (!/^https?:\/\//i.test(itemUrl)) itemUrl = "https://" + itemUrl;
          const id = uid("i");
          const icon = (String(b.icon || "").trim() || name).slice(0, 1);
          const color = COLORS[Math.floor(Math.random() * COLORS.length)];
          const max = await env.DB.prepare("SELECT COALESCE(MAX(sort),0) AS m FROM items WHERE group_id=?").bind(group_id).first();
          await env.DB.prepare("INSERT INTO items (id, group_id, name, url, note, icon, color, sort, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(id, group_id, name, itemUrl, note, icon, color, (max?.m || 0) + 1, Date.now()).run();
          return json({ ok: true, id });
        }
        const im = path.match(/^\/api\/items\/([^/]+)$/);
        if (im && request.method === "PUT") {
          const b = await request.json();
          const name = String(b.name || "").trim();
          let itemUrl = String(b.url || "").trim();
          const note = String(b.note || "").trim();
          const group_id = String(b.group_id || "").trim();
          if (!name || !itemUrl || !group_id) return json({ ok: false, error: "名字、网址、分组都要填" }, 400);
          if (!/^https?:\/\//i.test(itemUrl)) itemUrl = "https://" + itemUrl;
          const icon = (String(b.icon || "").trim() || name).slice(0, 1);
          await env.DB.prepare("UPDATE items SET group_id=?, name=?, url=?, note=?, icon=? WHERE id=?").bind(group_id, name, itemUrl, note, icon, im[1]).run();
          return json({ ok: true });
        }
        if (im && request.method === "DELETE") {
          await env.DB.prepare("DELETE FROM items WHERE id=?").bind(im[1]).run();
          return json({ ok: true });
        }
        return json({ ok: false, error: "未知接口" }, 404);
      } catch (e) {
        return json({ ok: false, error: String(e && e.message ? e.message : e) }, 500);
      }
    }
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("静态资源未绑定", { status: 500 });
  },
};

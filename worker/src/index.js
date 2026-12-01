// 芒果工具箱 v1 — Cloudflare Worker + D1 云端同步
// 数据存在 D1（mango-toolbox-db）：groups 分组、items 项目（含 note 备注说明）。
// 首次打开自动建表并写入预览里的 3 组 7 个项目；之后改动都写 D1，手机电脑通用。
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

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8" } });
}
function uid(prefix) {
  return prefix + "-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}
async function ensureSchema(db) {
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0)"),
    db.prepare("CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, group_id TEXT NOT NULL, name TEXT NOT NULL, url TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', icon TEXT NOT NULL DEFAULT '', color TEXT NOT NULL DEFAULT 'c-green', sort INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT 0)"),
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
}
async function loadAll(db) {
  const groups = await db.prepare("SELECT * FROM groups ORDER BY sort ASC, name ASC").all();
  const items = await db.prepare("SELECT * FROM items ORDER BY sort ASC, created_at ASC").all();
  return { groups: groups.results || [], items: items.results || [] };
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path.startsWith("/api/")) {
      try {
        if (!env.DB) return json({ ok: false, error: "D1 未绑定：去 Cloudflare 面板绑 mango-toolbox-db" }, 500);
        await ensureSchema(env.DB);
        // 全部数据
        if (path === "/api/data" && request.method === "GET") {
          return json({ ok: true, ...(await loadAll(env.DB)) });
        }
        // 分组：新建 / 改名 / 删除（删分组时，组内项目移到“未分组”）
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
        // 项目：新增 / 修改（含备注 note）/ 删除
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
    // 静态页面
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("静态资源未绑定", { status: 500 });
  },
};

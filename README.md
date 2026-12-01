# 芒果工具箱

把你的项目集中放一个工具箱里，点一个就进对应的工具。

- **随便加 / 删 / 改项目**：每个项目有名字、网址、分组，还有**备注说明**（卡片上会显示，编辑时能改）。
- **分组**：分组可以新建、改名、删除；删分组时组里的项目移到“未分组”，不会丢。
- **搜索**：顶上搜索框按名字、网址、备注一起搜。
- **云端同步**：数据存在 Cloudflare D1，手机和电脑打开同一个网址看到的都一样，改一次、处处都改。

初始自带 3 组 7 个项目：邮箱管理（Mail Center、Mango-Mail、Henna、Cloud Mail）、网络工具（Tunnel 管理面板、Singbox 工具）、收藏导航（芒果书签）。

## 由什么组成

```
浏览器 ──HTTPS──> Cloudflare Worker（mango-toolbox）
                    ├── 静态页面：worker/public/index.html
                    ├── API：/api/data、/api/groups、/api/items（增删改，含备注 note）
                    └── D1（mango-toolbox-db）：groups、items 两张表
```

只用免费额度：一个 Worker + 一个 D1，不用 KV、R2，不用另外买服务器。

## 部署（Cloudflare 面板直连 Git，Workers Builds）

### 1. 在 Cloudflare 建一个 D1 数据库

1. Cloudflare 面板左侧 → **Workers & Pages** → **D1**。
2. 点 **Create database**，Database name 填 `mango-toolbox-db`，点 **Create**。
3. 建好后在数据库页面复制 **Database ID**（一串 `xxxxxxxx-xxxx-...` 格式的字符），第 3 节要用。

### 2. 连 Workers Builds

1. Cloudflare 面板左侧 → **Workers & Pages** → 点 **Create application**。
2. 选 **Import a Git repository**，选 **GitHub**，按提示授权。
3. 选仓库 `mangguo88/mango-toolbox`，分支选 **main**。
4. 按下面填构建设置（一字不差）：

| 设置项（面板上显示的名字） | 填什么 |
| --- | --- |
| Worker name | `mango-toolbox` |
| Root directory | `worker` |
| Build command | `npm run build` |
| Deploy command | `npm run deploy:builds` |
| Watch paths | `worker/**` |
| Build variables and secrets | 如果导入页面上就有这一栏，直接加 `D1_ID`（类型选 **Secret**，值是第 1 节复制的 Database ID）；如果没有，先留空，点 Save and Deploy，第一次构建失败是正常的，做完第 3 节再重试 |

5. 点 **Save and Deploy**，等构建跑完。

### 3. 加构建变量 D1_ID，再重试部署

1. 点顶上的 **Settings（设置）**，左边找到 **Build（构建）**，里面有一栏 **Build variables and secrets（构建变量和机密）**。
2. 点 **Add variable（添加变量）**，名字填 `D1_ID`，值填第 1 节复制的 D1 的 **Database ID**，类型选 **Secret** 再保存。
3. 注意别加错地方：Settings 里还有一栏叫 **Variables and Secrets（变量和机密）**，那是运行时的变量，构建的时候看不到，`D1_ID` 要放 **Build** 下面那一栏。
4. 回到 **Deployments（部署）** 页，点 **Retry deployment（重试部署）**，等它跑完，构建日志尾部看到成功就行。

部署命令会先建表（`schema.sql`）、再发布 Worker；第一次打开会自动写入上面那 3 组 7 个项目。

### 4. 打开用

打开你的 Worker 地址（`https://mango-toolbox.<你的子域名>.workers.dev`），就能看到工具箱。

- 点卡片上的 **打开 →** 进项目。
- 点卡片右上角 **✎ 编辑** 改名字、网址、分组、**备注说明**。
- 点 **🗑** 删项目；点分组旁边的 **重命名 / 删除分组** 管分组。
- 想绑自己的域名：Workers → `mango-toolbox` → **Settings → Domains** → **Add custom domain**。

## 文件

| 文件 | 作用 |
| --- | --- |
| `worker/public/index.html` | 工具箱页面（分组、搜索、增删改、备注） |
| `worker/src/index.js` | Worker 后端（/api/*，D1 读写，首次自动建表 + 写初始项目） |
| `worker/schema.sql` | D1 建表（groups、items） |
| `worker/wrangler.jsonc` | Worker 配置，D1 ID 用占位符 `REPLACE_D1_DATABASE_ID`，真实 ID 只放面板构建变量 |
| `worker/scripts/render-wrangler.mjs` | 部署时把占位符换成真实 D1_ID 再部署 |
| `worker/package.json` | `npm run deploy:builds`：建表 + 发布 |

## 安全提醒

- 不要把 D1 的 ID、任何密码写进代码或提交进仓库，D1_ID 只填面板构建变量（类型选 Secret）。
- 这个 v1 没有登录页：知道网址的人打开就能改。只自己用没问题；如果要加密码锁，下一版再加。

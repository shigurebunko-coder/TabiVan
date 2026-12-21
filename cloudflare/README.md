# 可选的个人同步服务

默认构建只在本机保存。需要在多台设备之间同步时，可将前端和 API 部署到你自己的同一个 HTTPS 域名，使用一个 Worker 和一个 D1 数据库。每次部署只有一份行程库，持有同步密钥的人可以读取、修改或删除其中的全部行程和收藏。

**公开范围**　网页和随应用构建的地点数据是公开静态文件。请只打包允许公开的素材。同步 API 需要认证。行程中的自选地点、备注、日期和出发地会随行程一起上传。数据库保存压缩后的数据，未做端到端加密。设备上的泊点私人笔记不参与同步。

## 部署

准备自己的 Cloudflare 账号、Node.js 24 和 pnpm。以下命令使用 Wrangler 4，在项目根目录开始。若已有同名 Worker 或数据库，请为新项目选择未使用的名称，修改命令和配置中的对应字段，避免覆盖其他服务。

1. 构建启用同步的网页，登录并创建一份新数据库。

   ```sh
   pnpm install --frozen-lockfile
   pnpm run build:sync
   cd cloudflare
   pnpm dlx wrangler@4 login
   pnpm dlx wrangler@4 d1 create tabivan-sync
   cp wrangler.example.toml wrangler.toml
   ```

2. 用创建命令显示的数据库 UUID 填写 `wrangler.toml` 中的 `database_id`。保留 `DB`、`ASSETS` 和 `/api/*` 的设置。[静态资源配置](https://developers.cloudflare.com/workers/static-assets/binding/) 会将 `../dist` 和 Worker 部署到同一个站点。

3. 在 `cloudflare/` 下应用[数据库迁移](https://developers.cloudflare.com/d1/reference/migrations/)，然后部署。首次部署时网页可打开，API 在设置密钥前返回 503。

   ```sh
   pnpm dlx wrangler@4 d1 migrations apply tabivan-sync --remote
   pnpm dlx wrangler@4 deploy
   ```

4. 用密码管理器生成 32 个随机字节的十六进制串，或在自己的终端中运行 `openssl rand -hex 32`。把生成的 64 个字符存入密码管理器。不要使用示例字符串或手写口令。运行下方命令，按提示粘贴密钥，将其存为 [Worker Secret](https://developers.cloudflare.com/workers/configuration/secrets/)。不要把密钥写到配置、网页、URL、命令参数或提交历史中。

   ```sh
   pnpm dlx wrangler@4 secret put SYNC_SECRET
   ```

5. 在两台设备上打开部署返回的同一 HTTPS 地址，在「行程与同步」输入相同的密钥。先在一台设备收藏一个地点，再到另一台查看，最后点「立即同步并核对」。如果已有本地数据，可先导出备份，再在新网址中导入。主屏幕应用和浏览器可能分别要求登录。

以后更新时从根目录再次运行 `pnpm run build:sync`，在 `cloudflare/` 下应用新增迁移，再执行部署命令。默认的 `pnpm run build` 会切换回本机模式。静态托管不能单独运行此 API。

## 认证与数据

- 同源 `POST /api/session` 接受 JSON 对象中的 `secret` 字段。服务端使用恒定时间比较。登录后浏览器通过 Secure、HttpOnly、SameSite=Strict 的 Cookie 发送随机会话标识，有效期 30 天。D1 只保存会话标识与域名的 HMAC 摘要和到期时间。详见 [Workers Web Crypto](https://developers.cloudflare.com/workers/runtime-apis/web-crypto/) 和 [Cookie 属性](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie)。
- 同源 `DELETE /api/session` 撤销当前会话。密钥泄露时重新生成并设置 `SYNC_SECRET`，原会话将失效。退出登录或轮换密钥都不会清理设备上的离线数据，请只在你信任的设备上使用。
- `GET /api/sync` 下载完整快照。传入 `?since=版本号` 可在内容未变时省略快照。`PUT /api/sync` 采用版本号条件写入。冲突时返回 409，客户端会重新读取并合并。单次请求上限 6 MiB，压缩后载荷上限 1,800,000 字节，为 [D1 单行大小限制](https://developers.cloudflare.com/d1/platform/limits/) 留出空间。
- 如果认证失败，先确认域名、密钥和 Cookie 设置。503 通常表示密钥缺失或格式不符、数据库绑定错误、迁移未执行或数据库暂时不可用。排查前请导出备份，不要清除未上传的数据。
- 在项目根目录运行 `node --test tests/worker.test.mjs`，可用内存 SQLite 验证认证、冲突、删除、双客户端同步和回读。测试不访问线上账号。

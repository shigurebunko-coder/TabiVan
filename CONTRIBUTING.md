# 参与泊野开发

欢迎提交可复现的问题和小范围改动。请用虚构地点复现问题，说明设备、浏览器、操作步骤和预期结果。截图请遮盖真实坐标、账户、网址中的私人参数和行程。不要在公开讨论中附上真实备份、会话凭据或服务器密钥。

## 代码位置

| 目录或文件 | 负责的功能 |
| --- | --- |
| `src/app.js`、`src/editor.js` | 探索、详情、行程编辑与界面切换 |
| `src/planner.js`、`src/meals.js`、`src/stops.js` | 两天一夜的排程、餐饮选择和增删站点 |
| `src/catalog.js`、`src/library.js` | 地点字段校验、查询与本机导入 |
| `src/atlas.js`、`src/zoom.js` | 在线矢量地图、离线概览和地图操作 |
| `src/offline.js`、`tools/sw-template.js` | 离线安装、校验与缓存更新 |
| `src/transfer.js`、`src/reconcile.js`、`src/sync.js` | 备份导入、冲突合并和可选同步 |
| `cloudflare/` | 独立的单用户同步后端与数据库迁移 |
| `tools/build.mjs`、`tools/check.mjs` | 生成发布文件并校验内容和离线资源 |

## 提交前

1. 在 Node.js 24 上用 `pnpm install --frozen-lockfile` 安装依赖。修改 JS 或 CSS 后运行 `pnpm run format`。
2. 为行为变化补上测试，运行 `pnpm run check`。测试只使用示例数据与本地模拟服务。
3. 如果新增运行时资源，检查构建脚本、离线缓存、发布文件清单和 `.dockerignore`。如果改了同步逻辑，另跑一次 `pnpm run build:sync`。
4. 核对即将提交的文件及其来源。只加入有再分发权限的资料，保留第三方署名。不要提交 `dist/`、真实地点库、个人行程、定位记录和部署凭据。
5. 修改界面时，检查手机和桌面布局。可以运行 `BASE_PATH=/TabiVan/ pnpm start`，打开 `http://127.0.0.1:4173/TabiVan/` 确认所有资源路径正确。

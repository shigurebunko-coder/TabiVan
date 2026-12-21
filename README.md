# 泊野 TabiVan

简体中文 · [English](README.en.md) · [日本語](README.ja.md)

![黄昏时停在湖边的露营车](assets/covers/lake.svg)

泊野是一款为日本周末车中泊设计的行程规划器。**先选想住的地方，再把两天一夜排顺。** 从地图上找有温泉、方便吃饭和补给的泊点，看看沿途有什么值得停下来逛一逛。

界面为简体中文。默认版无需登录、数据库或地图密钥。内置的 **8 个泊点和 72 个周边地点都是虚构示例**，供体验规划流程使用。实际出行请[导入自己的地点](docs/data.md)，另行确认过夜许可、预约、营业时间与路况。

## 试一次周末旅行

1. 从「探索」选择「葦音湖畔 RV Park」，点「安排两天一夜」。默认从东京站附近出发，也可以更换车站或日期。
2. 看看第一天的午餐、观光和特色咖啡。规划器优先在泊点安排晚餐，再排晚间温泉或洗浴。没有合适店铺时会尝试替代方案。
3. 点地图上的数字看详情。可以换店、锁定停留点、调整时间，或在地图上添加自己的地点。行程会自动保存到「我的行程」。
4. 想试试导入，打开「地点库」下载[追加示例](data/example.json)，选回这份文件并确认。列表会多出「霧笛の丘 RV Park」。同一编号只会添加一次。

车程按坐标估算，地图上的连线只表示停留顺序。选择道之驿等类别不会验证当地是否允许过夜。应用不会向场地提交预订。

## 在本机运行

使用 Node.js 24 和 pnpm 11.25.0。已有对应版本的 pnpm 可以跳过第一行。

```sh
npm install --global pnpm@11.25.0
pnpm install --frozen-lockfile
pnpm dev
```

打开 [http://127.0.0.1:4173/](http://127.0.0.1:4173/)。开发命令会构建一次并启动预览。修改源码后，再运行 `pnpm run build` 并刷新网页。已安装旧版离线包时，先关闭这个站点的所有窗口，再重新打开。

也可以在仓库根目录运行 Docker Compose。它默认使用同一个本机端口。

```sh
docker compose up --build
```

## 离线与数据

| 内容 | 保存位置与使用方式 |
| --- | --- |
| 行程、收藏 | 默认保存在当前浏览器。换设备前点头像，进入「行程与备份」，导出后妥善保存 |
| 自定义地点、私人笔记 | 仅保存在本机。另存地点 JSON 和笔记，恢复备份前先导入编号一致的地点库 |
| 离线查看 | 首次联网打开后，在头像菜单确认「可离线使用」。可查看行程、收藏、示意路线和日本轮廓 |
| 在线地图 | 联网时从 [OpenFreeMap](https://openfreemap.org/) 请求当前区域的地图瓦片。打开外部导航会将所选坐标交给地图服务 |
| 跨设备同步 | 可选的[自托管 Worker 和 D1](cloudflare/README.md)同步行程与收藏。每次部署只有一个共享行程库，密钥持有人可以读写和删除其中的内容 |

在 iPhone 上用 Safari 打开自己的 HTTPS 站点，选择「分享 → 添加到主屏幕」。从主屏幕联网打开一次并检查离线状态。清除站点数据会清除本机副本。地点文件、坐标和行程备份可能包含私人信息，请不要上传到公开仓库。

## 部署

- **静态网站**　运行 `pnpm run build`，只发布 `dist/`。可放在域名根目录或项目子目录。自定义服务需正确返回各文件的 MIME 类型。
- **GitHub Pages**　在仓库的 Settings → Pages 将来源选为 GitHub Actions，然后到 Actions → GitHub Pages 手动运行[部署工作流](.github/workflows/pages.yml)。普通推送只会运行检查。参见 [GitHub Pages 工作流说明](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)。
- **自有地点库**　浏览器导入只影响本机。使用 `node tools/build.mjs --catalog ./private/places.json` 会替换内置示例，**发布构建产物时其中的地点资料将对访客可见**。详见[地点文件说明](docs/data.md)。
- **同步版**　另备一个独立 HTTPS 域名及自己的数据库，按[自托管说明](cloudflare/README.md)部署。请勿将密钥放进前端或版本库。

## 开发与许可

`pnpm run check` 会构建本机版、运行自动化测试，并模拟断网检查实际产物能否从子目录打开。测试覆盖行程、地点导入、备份合并、地图缩放、离线缓存和同步冲突。代码布局与提交前检查见[贡献指南](CONTRIBUTING.md)。

代码、原创插画与虚构地点采用 [MIT 许可](LICENSE)。第三方组件及地图数据的来源和许可见 [NOTICE.txt](NOTICE.txt)。离线概览使用 [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/) 的日本轮廓。仓库不附带在线地图瓦片。

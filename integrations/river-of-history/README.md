# 历史长河

独立静态地图：https://river-of-history.shoumiren.online/ 。主页板块在太空漫游之后。

上游 https://github.com/DeanChensj/jiangshan-map ，固定提交 `6cf54981df50fc745e534995e13f8b18f21810cc`，本地检出 `H:/CodexStorage/jiangshan-map-prefectures`。不合并到画布源码；不创建Git分支或提交。

`prepare.py <全新上游检出目录>` 用Python与Node运行：保留全部221幅源快照的 `prefectures` / `prefRef`，从源数据重建完整、启动及按朝代加载的地图包和静态专题页；修正部署地址、品牌、返回官网、修改后源码下载与 CHGIS 引用。必须使用全新固定版本检出，只执行一次。

CHGIS 郡 / 州 / 府边界随图发布：它不适用 GPL-3.0，仅限学术、非商业使用且不得再分发，公开发布由站点自行承担许可风险。地图页脚只保留“返回守密人官网”链接和“历史疆域为示意，非权威测绘。”，CHGIS 引用、上游来源与源码下载入口都不在页面上，只记录在 `DEPLOYMENT.md`、`data/atlas/README.md` 和源码包内。不打包上游预览截图，社交预览图由本站自行截取。公开源码包包含未过滤的源数据、完整运行代码、构建脚本与许可，不包含Git元数据或凭据。

`nginx.conf` 是独立域名配置。发布目录与回滚说明见 `ops/releases/website-history.md`。主页不加载地图脚本，只加载独立CSS和封面；资讯发布仍使用既有目录。

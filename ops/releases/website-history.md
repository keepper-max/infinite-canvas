# 官网历史长河

官网新增“历史长河”独立板块，位于太空漫游之后、研究与洞察之前；页脚同步增加入口。完整地图位于 https://river-of-history.shoumiren.online/ ，英文 River of History，保留中文操作及原多语言能力。

## 来源与许可

上游 `DeanChensj/jiangshan-map` 固定提交 `6cf54981df50fc745e534995e13f8b18f21810cc`。遵循上游GPL-3.0，保留原GitHub链接并注明第三方部署；修改后源码在子域名 `/source.tar.gz` 公开下载。全部 221 幅源快照改用未过滤的固定提交重建启动、完整、分朝代地图包，CHGIS 郡 / 州 / 府图层随图发布；地图页脚与 `DEPLOYMENT.md` 标注引用：*CHGIS, Version: 6. © Fairbank Center for Chinese Studies of Harvard University and the Center for Historical Geographical Studies at Fudan University, 2016.* 该图层不适用 GPL-3.0，按 CHGIS 原始条款仅限学术、非商业使用且不得再分发，公开发布由站点自行承担许可风险。保留朝代疆域、一级政区、地名、人物与诗词路线，地图为历史示意，不是权威测绘。

本地源码：未过滤的固定提交检出 `H:/CodexStorage/jiangshan-map-prefectures`（`H:/CodexStorage/jiangshan-map` 为上一版过滤后工作区，仅留作对照）。可重建处理与配置在 `integrations/river-of-history/`，部署包、截图、脚本及验证证据在 `H:/CodexStorage/deployments/river-of-history/`。

## 发布

- 地图与首页发布目录 `/var/www/shoumiren-site/releases/20261127-history-chgis`（`home` 为首页增量，`map` 为独立地图）；上一版 `20261127-history` 原样保留用于回滚。Nginx 站点配置 `/etc/nginx/sites-available/shoumiren-history` 与首页 snippet `/etc/nginx/snippets/shoumiren-homepage.conf` 只把 `releases/20261127-history/` 替换为新目录。
- 发行包 `release-chgis.tgz` 67,205,179 字节，SHA256 `24fae20895c2f7ed76aecabed81ef9becb504fd43a2a0d954d2b941fb6415f02`；发布时按 `manifest.json` 校验 334 个文件，地图 8 个关键资源与首页 3 个资源逐字节哈希一致。
- 备份 `/root/shoumiren-history-chgis-20261127`：`homepage.before` / `history.before` 为切换前配置，`homepage.after` / `history.after` 为激活后配置，另有 `manifest.json`、`release.tgz`；上一版备份 `/root/shoumiren-history-20261127` 保留。
- 资讯发布基线 `ops/releases/website-news-baseline.json` 同步改为新首页目录、首页哈希与 snippet 哈希，避免后续资讯发布被判为线上漂移。独立域名 Nginx 与证书续期未改动；首页 snippet 的精确首页 root、CSS 与封面路由保持原结构。

激活后状态：snippet SHA256 `f097a39bbe4b42fd77536e7f6aecbfc789b3a3749675a4fe1412918dedc2c444`，`shoumiren-history` SHA256 `fd09a5cece1f147774a761a39d3b5cf3ae5003834edcb9cf2f8f8a69a44c616e`，首页 `home/index.html` SHA256 `8e70f8e95df1accdca596ce6d09ff48624ee04c59fa6e77b640e5624933a6a1b`。

## 验证与回滚

- 公网 `https://river-of-history.shoumiren.online/?year=741` 的 `#grp-prefectures` 渲染 114 个州府图形（改造前为 0），与上游同一年份的图形数量一致；`chk-prefectures` 图层开关默认开启，页脚显示 CHGIS V6 引用。
- 首页 `/#history-river` 已无 `.history-note` 节点，正文以“进入历史长河”按钮收尾，桌面截图与公网哈希检查通过；未复查 390 宽首页与全部人物、专题内容。
- 回滚：把 `homepage.before`、`history.before` 装回 `shoumiren-homepage.conf` 与 `shoumiren-history`，`nginx -t && systemctl reload nginx` 即可回到不含郡州府图层的上一版；旧发布目录未改动。首次激活时 `systemctl reload` 未生效（unit 变动需先 `daemon-reload`），自动 trap 已完整还原一次配置，补 `daemon-reload` 后重新激活成功。

未commit、push或创建分支；其他工作区改动保留。TODO已检查，本次无新增工程待办，人工体验范围记入 Pending Tests。

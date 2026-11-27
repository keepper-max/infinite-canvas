# 官网历史长河

官网新增“历史长河”独立板块，位于太空漫游之后、研究与洞察之前；页脚同步增加入口。完整地图位于 https://river-of-history.shoumiren.online/ ，英文 River of History，保留中文操作及原多语言能力。

## 来源与许可

上游 `DeanChensj/jiangshan-map` 固定提交 `6cf54981df50fc745e534995e13f8b18f21810cc`。代码遵循上游 GPL-3.0；修改后源码在子域名 `/source.tar.gz` 公开下载，但页面不再放“GPL-3.0 源码”入口。地图页脚最终只保留“返回守密人官网”链接（指向 `shoumiren.online/#history-river`）和“历史疆域为示意，非权威测绘。”一句：上游项目名与 GPL 链接、CHGIS 引用都已从界面移除，引用文本只保留在 `DEPLOYMENT.md`、`data/atlas/README.md` 与源码包内：*CHGIS, Version: 6. © Fairbank Center for Chinese Studies of Harvard University and the Center for Historical Geographical Studies at Fudan University, 2016.* 全部 221 幅源快照改用未过滤的固定提交重建启动、完整、分朝代地图包，CHGIS 郡 / 州 / 府图层随图发布。该图层不适用 GPL-3.0，按 CHGIS 原始条款仅限学术、非商业使用且不得再分发，公开发布由站点自行承担许可风险；界面去掉署名会进一步降低可用的许可抗辩，后续对外复用需重新评估。

本地源码：未过滤的固定提交检出 `H:/CodexStorage/jiangshan-map-prefectures`（`H:/CodexStorage/jiangshan-map` 为上一版过滤后工作区，仅留作对照）。可重建处理与配置在 `integrations/river-of-history/`，部署包、截图、脚本及验证证据在 `H:/CodexStorage/deployments/river-of-history/`。

## 发布

- 地图与首页发布目录 `/var/www/shoumiren-site/releases/20261127-history-chgis`（`home` 为首页增量，`map` 为独立地图）；上一版 `20261127-history` 原样保留用于回滚。Nginx 站点配置 `/etc/nginx/sites-available/shoumiren-history` 与首页 snippet `/etc/nginx/snippets/shoumiren-homepage.conf` 只把 `releases/20261127-history/` 替换为新目录。
- 发行包三版：首版 `release-chgis.tgz` 67,205,179 字节 / SHA256 `24fae208…`（页脚含完整署名与 CHGIS 引用）；页脚精简版 67,203,225 字节 / `a8be4444…`；恢复“返回守密人官网”后重建为 67,204,142 字节 / SHA256 `d5459645cd1ea3c9b9b93f0761574ae42415ad843fcb8be4c940cc17540bc8e0`。各版都按 `manifest.json` 校验 334 个文件。
- 页脚两次调整都只动 `map/index.html` 与 `map/source.tar.gz`，按增量替换上线，没有重走整包发布。当前线上：`map/index.html` SHA256 `38c6f97f219c5d348b8b8c89dbedf02379a3f4695a112a2a649028aa577cb445`（119,351 字节）、`map/source.tar.gz` SHA256 `d71b820405a814ae84542fe249d210bd91cb1796740cf8f640c617066d4e1b67`；旧文件依次备份为 `map-index.before`、`source.before.tar.gz`、`map-index.before-backlink`、`source.before-backlink.tar.gz`。服务端 `manifest.json` 与 `deployments/river-of-history/manifest-chgis.json` 规范化摘要一致。服务器上的 `release.tgz` 仍是首版整包，未重传。
- 备份 `/root/shoumiren-history-chgis-20261127`：`homepage.before` / `history.before` 为切换前配置，`homepage.after` / `history.after` 为激活后配置，另有 `manifest.json`、`release.tgz` 及上一条列出的 4 个页脚/源码备份；上一版备份 `/root/shoumiren-history-20261127` 保留。
- 资讯发布基线 `ops/releases/website-news-baseline.json` 同步改为新首页目录、首页哈希与 snippet 哈希，避免后续资讯发布被判为线上漂移。独立域名 Nginx 与证书续期未改动；首页 snippet 的精确首页 root、CSS 与封面路由保持原结构。

激活后状态：snippet SHA256 `f097a39bbe4b42fd77536e7f6aecbfc789b3a3749675a4fe1412918dedc2c444`，`shoumiren-history` SHA256 `fd09a5cece1f147774a761a39d3b5cf3ae5003834edcb9cf2f8f8a69a44c616e`，首页 `home/index.html` SHA256 `8e70f8e95df1accdca596ce6d09ff48624ee04c59fa6e77b640e5624933a6a1b`。

## 验证与回滚

- 公网 `https://river-of-history.shoumiren.online/?year=741` 的 `#grp-prefectures` 渲染 114 个州府图形（改造前为 0），与上游同一年份的图形数量一致；`chk-prefectures` 图层开关默认开启。页脚最终形态实测：`noteText` = “返回守密人官网历史疆域为示意，非权威测绘。”，链接 1 个且 `href` 指向 `https://shoumiren.online/#history-river`，页面正文不再出现 `CHGIS`；`/source.tar.gz` 可下载且哈希与站点一致。
- 首页 `/#history-river` 已无 `.history-note` 节点，正文以“进入历史长河”按钮收尾，桌面截图与公网哈希检查通过；未复查 390 宽首页与全部人物、专题内容。
- 回滚：把 `homepage.before`、`history.before` 装回 `shoumiren-homepage.conf` 与 `shoumiren-history`，`nginx -t && systemctl reload nginx` 即可回到不含郡州府图层的上一版；旧发布目录未改动。首次激活时 `systemctl reload` 未生效（unit 变动需先 `daemon-reload`），自动 trap 已完整还原一次配置，补 `daemon-reload` 后重新激活成功。

未commit、push或创建分支；其他工作区改动保留。TODO已检查，本次无新增工程待办，人工体验范围记入 Pending Tests。

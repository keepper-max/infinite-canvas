# 紫微入口移至案例展示区

根据用户最新位置要求，移除首页首屏紫微按钮，改为 `#projects` 案例区第四张独立卡片，与品控、工厂Copilot及互动知识树并列；桌面/平板两列，手机单列。保留导航、页脚和原案例库访问保护。

卡片复用已有 project-card，命盘预览为本站浏览器真实计算的虚构示例，不调用模型、不使用用户出生记录。首页脚本与预览图片采用新版本路径，旧脚本和展厅缓存路径保留。

发布目录 `/var/www/shoumiren-site/releases/20261107-site17-ziwei`，包含index.html及两份白名单资产；原有排盘与模型路由/容器不变。Nginx候选与实际配置通过检查，三文件线上哈希、资讯一致性、旧页面、私有页401、视频Range、无效命盘422通过。公网1440/820/390宽度验证首屏入口已移除、四张案例卡片正常、图片加载、点击进入排盘、无横向溢出和pageerror。

证据在 `H:/CodexStorage/deployments/ziwei-case/`，发布清单见同目录manifest及仓库 `website-ziwei-case-manifest.json`。生产备份 `/root/shoumiren-case-site17` 保留旧snippet、首页、主配置及资讯；失败自动回滚路径沿用既有流程，人工回滚前需核对当前snippet未发生后续变更，保留最新资讯并同步本地baseline。未主动执行回滚演练。

此发布取代site16首屏入口，未commit/push，未构建应用或新增付费模型调用。TODO已核对，入口调整无新增待办。

# 官网太空漫游

首页项目实践之后、研究与洞察之前新增“太空漫游”独立板块，导航和页脚可进入；完整三维应用位于 `/orbit/`，提供返回官网入口。首页仅请求封面与约2 KB样式，不加载约19 MB宇宙应用。

## 来源与改动

基于 https://github.com/ryh842487118-bot/orbit ，版本1.9.0，提交 fb2316a8e679244b594e4679d9448937964967ad。保留上游源码、测试、Apache-2.0/NOTICE、Three.js MIT 与 Solar System Scope CC BY 4.0；修改页面标题、返回官网与署名弹窗，移除第三方访问统计调用及广告账户元数据。宇宙漫游自包含，感知地球沿用上游按需外部数据源与失败展示；未增加刷新、超时或用量限制。

## 验证

- `npm ci`、`npm run build` 成功；`npm test` 308项通过。
- 本地与公网1440、1280、1201、1101、820、390宽度：首页封面、入口与无横向溢出通过。中等桌面宽度导航间距已适配。
- 公网WebGL场景加载、太阳系切换、素材来源弹窗、手机控制面板、返回官网通过；无pageerror或第三方统计请求。截图已检查，证据与验证脚本在 `H:/CodexStorage/deployments/orbit/`。
- 8个公开文件上线哈希、配置校验、动态资讯原样保留、旧入口、受保护页面401、源码404、视频Range及原紫微无效请求422检查通过。导航CSS增量修正单独备份、哈希核验；最终清单为 `website-orbit-manifest.json`。
- 未覆盖物理手机、其它浏览器与所有天体逐项操作；真实天气、台风外部源的持续可用性尚未验证。

## 发布与回滚

静态站增量目录 `/var/www/shoumiren-site/releases/20261113-site18-orbit`；上一版本 `/var/www/shoumiren-site/releases/20261107-site17-ziwei`。边缘Nginx仅切换首页与资讯路径，并增加 `/orbit/` 严格公开文件白名单及独立CSP、样式路由，保留原有应用代理。未改动应用服务器、业务数据或模型计费。

生产备份 `/root/shoumiren-orbit-site18`，包含旧snippet、主配置、首页与资讯；发布锁复用 `/run/lock/shoumiren-website-news.lock`。激活脚本带失败自动恢复：首次因复制回归脚本时误改旧接口错误码断言触发回滚，纠正断言后重新发布成功。未主动进行额外回滚演练。

人工回滚前核对线上snippet仍等于本次清单哈希、无后续版本；持发布锁将新目录最新 `news-current.js` 同步回上一版本，再原子恢复 `homepage.before`，执行 `nginx -t`、reload并验证，最后同步仓库资讯基线。不得回退新产生的资讯。

未commit、push或创建分支，其他未提交改动保留。TODO已核对，本次无新增待办；已更新Unreleased和Pending Tests。

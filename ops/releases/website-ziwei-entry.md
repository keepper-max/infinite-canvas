# 官网紫微首屏入口

首页主视觉区域增加「紫微排盘」按钮，沿用既有 secondary 样式，直接进入 `/ziwei/`。保留导航与页脚入口，手机无需展开菜单即可发现；未新增CSS或脚本。

发布仅含新版 index.html，目录 `/var/www/shoumiren-site/releases/20261107-site16-ziwei`；静态排盘与API继续使用此前路径和进程。首页与动态资讯路径切换至新目录，资讯在发布锁内从上一版本原样保留，基线已同步。当前版本号不变，未重新构建、调用模型或修改应用容器。

生产主配置与snippet校验、私有候选Nginx测试、公开首页哈希、旧入口/访问保护/视频Range/资讯一致性和无效命盘422检查通过。公网1440、820、390宽度下按钮均在首屏可见，点击打开排盘表单；手机菜单入口可用，无横向溢出及pageerror。截图已检查，验证证据在 `H:/CodexStorage/deployments/ziwei-entry/`。

回滚备份位于边缘机 `/root/shoumiren-entry-site16`。确认没有后续配置变更后，将新目录的最新资讯同步回site15，再原子恢复备份homepage.before，nginx测试并reload；同步恢复本地资讯发布基线。发布失败自动回滚已保留，未主动执行生产回滚。

本轮未commit/push，未处理工作区其他改动；TODO已检查，入口调整没有新增待办。

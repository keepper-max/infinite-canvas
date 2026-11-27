DNS 只读核验完成；尚无线上改动。
已新增 canvas2 A 记录 47.104.87.208，RecordId 2115719550582074368，TTL 600；公共 DNS 已解析。边缘备份 /root/shoumiren-canvas2-20261029/nginx-before.tgz，HTTP 站点配置校验/reload 成功。证书签发与 HTTPS 站点激活运行中，InvokeId t-qd071hghvs9a77k。原 canvas A 记录未修改；须新平台申请通过后再切换。
首次证书申请 ACME 连接读超时 45 秒。重试一次处理瞬时网络错误。
重试已成功签发证书，Nginx 校验及 reload 成功。紧邻 reload 的首个 curl 证书检查因旧 worker 短暂返回旧证书失败；后续独立公网严格 HTTPS 检查通过：/api/health/ready ok=true，/ 200，/3d-director/ 200。不等同于真实登录、保存或素材验收，未进行付费模型调用。原 canvas A 未改，等待新平台域名审核通过后切 CNAME。
用户明确确认可以切换；依据最新截图面向全球，canvas 从 A 47.104.87.208 改为默认线路 CNAME cname.token6688.com，TTL600。切换前 canvas2 HTTPS readiness ok。
DNS 接口复核及 223.5.5.5 查询均确认 canvas CNAME cname.token6688.com。新入口严格 HTTPS 检查返回 SEC_E_UNTRUSTED_ROOT，未绕过证书校验，尚不能宣称新站 HTTPS 可用。原 canvas2 readiness 仍 ok。
完成权威 DNS、三个公共递归 DNS、新平台节点 Host 定向请求及现有站点 service-worker 代码搜索。未改解析、未清除浏览器业务数据，未绕过 TLS。需平台处理域名未配置和证书链。
北京时间17:30定时复查：权威dns9、公共1.1.1.1与223.5.5.5 CNAME均正确指向cname.token6688.com；HTTPS严格信任校验仍失败SEC_E_UNTRUSTED_ROOT，未绕过验证，无法确认新平台HTTPS页面。canvas2 readiness ok。一次性检查结束。
用户要求立即测试：权威及两家公共 DNS CNAME 正确。新域严格 HTTPS 已通过并返回307（178.98.18.116），HTTP 301至HTTPS。canvas2 readiness ok。继续跟随跳转验证页面及静态资源。
最终测试：严格HTTPS跟随跳转到 /zh-CN/login 返回200，ssl_verify_result=0；页面含守守画布品牌且为新平台Next静态资源结构，抽查JS资源200。未测试登录、充值或模型调用。域名迁移公开访问验证完成。
用户仍见旧站：四个新平台IP .115-.118逐一严格HTTPS定向请求均200到/zh-CN/login，SSL0。本机解析已为新平台；系统启用127.0.0.1:7897代理，继续比较代理路径，未更改代理设置或清理浏览器数据。
性能抽查（当前电脑）：新站登录HTML未压缩直连3次总耗时1.90/1.51/3.20秒，首字节0.79/0.46/1.56秒；经当前127.0.0.1:7897代理2.71/4.01/2.63秒，首字节1.77/2.75/1.68秒。压缩登录HTML70,724字节约1.21秒；前4个脚本抽查0.35-3.19秒，其中一个首字节2.97秒。旧站小HTML约0.43秒，体积不同不可直接等同全页性能对比。属于网络请求抽查，未测浏览器全页渲染或登录后功能。无线上配置改动。

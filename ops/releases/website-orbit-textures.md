# 太空漫游贴图恢复

## 根因与修复

渐进加载为非地球天体创建1×1占位纹理。用户在原图下载完成前进入太阳系或聚焦天体时，占位可能先上传GPU；后续只修改Three.js纹理image并置needsUpdate，并不重建WebGL不可变存储，2048宽的原图上传到1像素存储会触发GL_INVALID_VALUE，天体持续灰白。木星等天体、土星环及共享材质均可能受影响，取决于请求和首次绘制时序。

真实WebGL最小复现已证实：先绘制白色1×1贴图，再切换红色4×2图片，修复前采样仍为[255,255,255,255]，并出现Offset overflows texture dimensions；修复后采样为[255,0,0,255]且无GPU错误。证据位于 `H:/CodexStorage/deployments/orbit-texture-fix/before.json` 与 `after.json`。

最小修复是在更新image之前对原纹理调用dispose，释放旧GPU分配；保持纹理对象本身与共享材质引用，再置needsUpdate，由下一次渲染按真实尺寸重新分配。首屏地球优先、高清后台加载、指纹缓存、现有分辨率与请求方式保留。

## 验证

- 构建成功；313项测试通过且无跳过，含新增真实WebGL像素回归与占位释放顺序断言。后续单独复验GPU项再次通过。
- 单元测试之外，真实浏览器阻塞非地球和8K请求，先进入天体场景让占位实际绘制，再恢复请求：木星条纹恢复、轨迹场景正常，未出现pageerror、GL_INVALID或尺寸溢出警告。本地与公网截图、测试脚本见上述证据目录。
- 37个公开文件上线哈希一致，旧资讯原样保留，原有入口、视频Range、401权限、源码404与无效紫微请求422回归通过。未进行物理手机、多显卡与其它浏览器验收。
- GPU回归源码在 `website/orbit/tests/texture-upload.browser.js` 与 `texture-upload.test.js`。设置ORBIT_PLAYWRIGHT_MODULE和ORBIT_CHROMIUM_EXECUTABLE可执行；无本机浏览器配置时该项显式跳过，其余测试照常运行。

## 发布与回滚

新版静态目录 `/var/www/shoumiren-site/releases/20261113-site21-orbit-textures`，旧版site20保留。生产备份 `/root/shoumiren-orbit-site21-textures`，发布清单见 `website-orbit-textures-manifest.json`。沿用资讯锁、旧配置哈希校验、独立目录、Nginx候选检查与失败回滚；未改应用服务器、数据和计费。

首次准备脚本因路径拼接错误在复制旧首页前停止，线上未切换；核对已保存的旧snippet/主配置后，从原备份继续准备并完成发布。未额外演练生产回滚。

回滚前确认线上snippet未被后续发布修改；持既有资讯锁，把site21最新news-current.js同步到site20，再原子恢复备份homepage.before，nginx -t、reload并回读验证，同步本地资讯基线。保留新旧目录和指纹资源。已打开旧页面需要刷新以加载新指纹脚本。

Unreleased与Pending Tests已追加；TODO已核对无新增事项。未commit、push或建分支，其他工作区改动保留。

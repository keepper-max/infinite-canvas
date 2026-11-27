# 太空漫游

来源：https://github.com/ryh842487118-bot/orbit ，版本1.9.0，提交 fb2316a8e679244b594e4679d9448937964967ad。

保留 Apache-2.0、NOTICE、Three.js MIT 与纹理 CC BY 4.0。全分辨率纹理字节不变，导航缩略图由原图缩小后无损编码，修改见 NOTICE。

执行 `npm ci`、`npm run build` 生成 dist 与 public-files.json；`npm test` 运行测试。只有白名单文件可公开。页面、脚本、样式与纹理分离；地球先显示，其他天体和8K地表在首帧后下载，纹理失败保留占位并提示刷新，8K失败保留2K地表。

指纹资源使用一年 immutable 缓存，HTML每次校验。构建保留dist中通过哈希验证的旧指纹资源；部署必须连同白名单一起打包，并保留线上旧指纹文件，保证已打开页面继续可用。不得原地覆盖同名指纹文件。

宇宙漫游无第三方数据依赖，感知地球沿用 Open-Meteo、NASA EONET、GDACS 及其失败状态。发布、验证与回滚见 ../../ops/releases/website-orbit-fast.md。

真实GPU回归：设置 `ORBIT_PLAYWRIGHT_MODULE` 为本机 Playwright 模块路径、`ORBIT_CHROMIUM_EXECUTABLE` 为Chromium可执行文件，再运行 `npm test`。未设置时该项跳过，其余测试正常执行；该项验证已经渲染过的1×1占位纹理升级后最终像素正确。

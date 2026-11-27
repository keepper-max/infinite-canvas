# 守密人在线课堂

入口：https://classroom.shoumiren.online/ 。基于 https://github.com/TNTcraftHIM/Piik ，固定上游提交 `e79e658d5f2430e2b40534b1dfe20b2d20d344b0`，MIT许可保留。

独立源码工作区：`H:/CodexStorage/Piik-classroom`。`upstream.patch` 保存品牌与课堂文案修改；新文件见 `public/`。恢复时在固定提交的干净副本中应用补丁，再复制这两个public文件；依赖与缓存放H盘。

使用Node 24、Go 1.27.4；`npm ci`、`npm run typecheck`、`npm run build:web` 后，`CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -buildvcs=false -o classroom-server ./cmd/piik-server`。Go缓存目录应显式设在H盘。标题、翻译与路由回归：`npx vitest run tests/document-title.test.ts tests/copy.test.ts tests/route-transition.test.ts`。

运行配置、发布证据、验证范围与回滚见 `ops/releases/website-classroom.md`。主页仍由主仓库website维护，不由Piik的site目录发布。

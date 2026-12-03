# Crucibot 血红邦国

本项目用 Keyteki 的规则运行血红邦国封臣 E·威尔森陪练和本地训练。包内包含牌组、当前 `bloodred-v4` 模型权重及匿名化训练对手配置。模型采用规则和参数评分，运行与训练均无需大模型 API。

## 在新机器安装

1. 将 ZIP 解压到新目录，或克隆 Git 仓库。Windows 建议使用较短的路径，例如 `C:\KeyForgeAI`，以免 npm 嵌套路径过长。
2. 安装 Node.js 22.12 至 24.x。Windows 使用系统的 `tar.exe`。Linux 和 macOS 需要 `unzip`。若要在本地浏览器打牌，再安装 Docker Compose，或自行提供本地 PostgreSQL 和 Redis。
3. 在项目目录打开终端。首次安装 npm 依赖需要联网。

```sh
npm run setup
npm test
```

迁移 ZIP 内有固定版本的 Keyteki 源码缓存。直接从 Git 检出的副本会下载同一提交。安装依赖使用该提交的 npm 锁文件。新版 Node 若无法安装上游的原生 `canvas` 依赖，可使用 Node.js 22 LTS，或按 npm 的错误提示安装本机编译依赖。

## 本地打牌与训练

```sh
npm run local
```

首次运行会启动本地 PostgreSQL 和 Redis、初始化牌库，并导入血红邦国。访问 [本地大厅](http://127.0.0.1:4000/play)，以 `test0` 登录，演示密码是 `password`。建立普通房间并选择血红邦国，机器人 `test1` 入座后可点击开始。大厅与游戏节点仅绑定本机。终端按 `Ctrl+C` 停止陪练和大厅，使用 `docker compose down` 停止数据库容器，数据库卷会保留。

```sh
npm run test:network
npm run train -- --generations 3 --population 5
```

前一条在本地大厅自动打一场完整镜像局，需先停止 `npm run local`。后一条从随包模型继续本地训练，结果和检查点写入 `work/training/runs/`。本地批量训练只需 Node 和已安装的依赖。候选模型写入 `outputs/policy-bloodred-candidate.json`，通过训练脚本的评估门槛后才可能更新 `outputs/policy-alternative.json`。

如果自行运行 PostgreSQL 和 Redis，创建用户和数据库 `keyteki`，并使用 `npm run local -- --external-db`。数据库默认端口为 `54320`，Redis 为 `16379`。可通过 `CRUCIBOT_DB_PORT`、`CRUCIBOT_DB_PASSWORD`、`CRUCIBOT_REDIS_PORT`、`CRUCIBOT_LOBBY_PORT` 和 `CRUCIBOT_GAME_PORT` 调整。卡图在可用时可通过 `npm run local -- --images` 从上游下载。

## 上线陪练

先在目标服务器的机器人账号中导入血红邦国，记下该服务器分配的牌组 ID。牌组 UUID 和服务器内部牌组 ID 是两个字段。将 `work/training/official-account.example.json` 或 `remote-account.example.json` 复制为去掉 `.example` 的文件，再填写该服务器的地址、账号、密码和数字 `deckId`。实际账号文件由 `.gitignore` 排除。

```sh
npm run host:tco
npm run host:server
```

TCO 使用 Competitive，开场告知 AI 身份。自建服使用 Casual。两处房间名称均为 `AI training`，赛后发送 `gg`。在前台按 `Ctrl+C` 停止。启动时也可传入 `--stop-at`，后接带时区的 ISO 8601 截止时间。迁移同一账号时，先结束旧电脑的陪练进程再在新电脑启动。

## GitHub 与依赖来源

仓库可用作私有备份或迁移源。仓库只提交源码、模型、血红邦国公开牌表和匿名化训练对手牌表。目标服务器的账号文件、数据库、重放、私有日志及已安装的依赖留在各机器本地。

使用已提交的本地仓库时，可用 GitHub CLI 登录并创建私有仓库。把 `crucibot-bloodred` 换成你希望使用的仓库名。

```sh
gh auth login
gh repo create crucibot-bloodred --private --source . --remote origin --push
```

- 规则引擎使用固定的 [Keyteki 源码提交](https://github.com/keyteki/keyteki/tree/361c085bcd401c20976ee9bcc4e4e5b8c061d56c)，随包附有 `KEYTEKI-LICENSE`。
- 项目起点为 [原版 Crucibot](https://github.com/thomasvillano/crucibot)。血红邦国使用 JavaScript 陪练与策略模块，因此迁移版无需旧 Java 机器人。
- 牌组数据对应 [血红邦国公开牌表](https://decksofkeyforge.com/decks/64b32fc8-92a6-4156-a596-873605f6fd5b)。

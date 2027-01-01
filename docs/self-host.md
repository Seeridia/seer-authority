# SEER Authority 单机自托管

以下镜像安装步骤使用 [v0.4.0](https://github.com/Seeridia/seer-authority/releases/tag/v0.4.0) 和同标签的部署文件。[历史版 v0.1.0](https://github.com/Seeridia/seer-authority/releases/tag/v0.1.0) 请配套使用 `v0.1.0` 标签，不支持同页登录，也没有新版的来源证明。

此方案在一台 Linux 主机上运行一个 Web 实例、独立 TLS 网关和 PostgreSQL 17。新实例没有预置账号或默认管理员。无需外部提供方即可启动和检查 OIDC。**从空库完成首管引导需要能收到验证邮件**，请提前准备支持隐式 TLS 的 SMTP 账号。

以下命令从仓库根目录在同一个 Bash 会话执行。使用非 root 用户，安装 Node.js 24、OpenSSL 3 或更高版本、带 BuildKit 的 Docker Engine 25+ 和 Compose 2.24+。使用常规 Linux Docker UID 映射。运行用户需要能访问 Docker，同时应当独占部署目录。Docker 管理权也意味着可以读取部署秘密。

**从 [v0.3.0](https://github.com/Seeridia/seer-authority/releases/tag/v0.3.0) 升级时**，先备份并保留现有配置和数据卷，跳过初始化。使用 v0.4.0 的部署文件和配套镜像，同时更新 Web 和网关。本版没有新增数据库迁移或权限变更。

**从 [v0.2.1](https://github.com/Seeridia/seer-authority/releases/tag/v0.2.1) 或更早版本升级时**，跳过初始化，先按第 5 节备份并在隔离环境演练。用 v0.4.0 的部署文件和镜像执行迁移 `0016` 及配套的 `grants` 授权任务。升级前未完成的第三方授权需要重新发起。

## 1. 初始化与启动

用自己控制的两个 HTTPS 域名替换示例。地址必须为规范的 HTTPS 源，无路径、查询或尾斜杠。省略 `--service` 时，服务域名为公开主机名前加 `access.`。客户端使用的 issuer 为**公开源加 `/api/auth`**，上线后更换它会改变身份标识。

```bash
node deploy/setup.mjs --origin https://id.example.com --service https://access.id.example.com

authority_compose() {
  docker compose --env-file deploy/.env -f deploy/compose.yaml "$@"
}
authority_compose config --quiet
```

从源码构建时执行以下命令。使用发行镜像时先按下文验证并载入镜像，跳过 `build`，再从 `up` 开始执行。

```bash
authority_compose build web migrate
authority_compose up -d --no-build --wait --wait-timeout 180
authority_compose ps -a
```

初始化生成 `deploy/.env` 和 `deploy/.state/`，再次运行会拒绝覆盖。前者包含随机 Compose 项目名、公开配置与运行 UID/GID，后者保存每个角色的独立凭据和实验 PKI。目录权限为 `0700`，私有文件为 `0600`。保留项目名以便重用正确的 PostgreSQL 卷。不要把这两处内容提交、打进镜像或复制到公共日志。执行前清除同名 shell 环境覆盖项。

**使用发行镜像时**，在 `linux/amd64` 主机上按[镜像校验指南](images.md)下载同一版本的 `release.json`、`SHA256SUMS`、`images.env`、`offline.env` 和 `seer-authority-linux-amd64.tar.gz`。用 GitHub CLI 验证 `release.json` 和 `SHA256SUMS` 的来源证明，再执行 `sha256sum -c SHA256SUMS`。任一校验失败都应停止。以下两种方式任选其一。

**从 GHCR 拉取**。对 `images.env` 中的 `SEER_IMAGE`（Web 和网关）及 `SEER_JOBS_IMAGE`（任务）分别执行 `docker pull`，将两条完整的 `@sha256` 引用写入 `deploy/.env`。镜像路径仍是 `ghcr.io/seeridia/seer-authority-oss` 和 `ghcr.io/seeridia/seer-authority-oss-jobs`。启动时不会自动更新应用镜像。

**离线载入**。将校验过的归档和 `offline.env` 带到离线主机，在归档目录执行以下命令。

```bash
docker load --input seer-authority-linux-amd64.tar.gz
cat offline.env
```

将输出的两条镜像引用写入相应版本的 `deploy/.env`，不覆盖原有的其他字段。按上面的命令启动并保留 `--no-build`。此归档包含 Web 和任务镜像。PostgreSQL 仍需预先拉取或另行载入 Compose 中固定摘要的版本。

### 启动顺序和权限

| 服务 | 身份和职责 | 正常结果 |
| --- | --- | --- |
| `db` | 专用 PostgreSQL 卷，首次建库和建角色 | healthy |
| `migrate` | `seer_migrate` 拥有业务数据库，执行 Drizzle 迁移 | 退出 0 |
| `grants` | 同一所有者执行 [授权脚本](../ops/grants.sql) | 退出 0 |
| `keys` | `seer_keys` 检查密钥环，仅在空环且没有签名历史时初始化 | 退出 0 |
| `web` | `seer_web` 执行业务查询，只读 JWKS，仅监听共享网络空间的 `127.0.0.1:3000` | healthy |
| `edge` | 只接收 TLS、客户端信任根和入口证明，不挂数据库或应用主密钥 | healthy |

数据库不发布端口。启动包装脚本把宿主机私有文件复制到内存盘，在[官方 PostgreSQL 入口](https://github.com/docker-library/postgres/blob/master/17/bookworm/docker-entrypoint.sh)切到数据库用户前准备好属主和权限。只有空卷才创建角色。Web、网关和离线任务都用初始化用户的非零 UID/GID 运行，根文件系统只读，临时目录和 Next.js 缓存使用内存盘。不要用放宽密钥权限的方式解决 UID 不匹配。

`job` 使用 `seer_operator` 做首管、客户端凭据交付和维护，只有它能写入宿主机的 `.state/bootstrap/`。`mail` 使用 `seer_mail`，`backup` 使用只读的 `seer_backup`，`restore` 使用迁移所有者。工具服务按需执行，勿用 `--profile tools up` 一次性启动全部工具。

## 2. 检查网关与证书

初始证书用于本机演练，叶证书有效期为 90 天。示例假设使用上面的域名和默认端口。`--connect-to` 只改变 TCP 连接目的地，保留要求的 SNI、Host 和证书校验。

```bash
state=deploy/.state
curl --noproxy '*' -fsS --cacert "$state/authority/tls.ca" \
  --connect-to id.example.com:443:127.0.0.1:8443 \
  https://id.example.com/api/auth/.well-known/openid-configuration

curl --noproxy '*' -fsS --cacert "$state/authority/tls.ca" \
  --cert "$state/clients/ops-client.crt" --key "$state/clients/ops-client.key" \
  --connect-to access.id.example.com:443:127.0.0.1:9444 \
  https://access.id.example.com/internal/health/ready
```

核对发现文档的 `issuer` 为 `https://id.example.com/api/auth`，`jwks_uri` 为该地址加 `/jwks`。就绪响应应为 HTTP 200、`status=ready`，其 `issuerFingerprint` 为完整 issuer 的 SHA-256 十六进制摘要。它检查数据库、签名、验签和客户端状态。还应检查 `unregistered` 及各客户端的 `configured`。同一运维入口的 `/internal/health/live` 检查进程，`/internal/health/metrics` 提供队列和错误计数。去掉客户端证书或换用 service 证书必须在 TLS 层失败。公开入口请求就绪地址应为 404。

| 回环端口 | Host 与服务器证书 | 客户端与路由 |
| --- | --- | --- |
| 8443 | 公开域名，`edge/public.crt` 和 `.key` | 公开浏览器入口，不开放管理或内部路由 |
| 8444 | 同一公开域名 | `private.ca`，受控管理网络上的 `/admin` 和 `/api/management/v1/` |
| 9443 | 服务域名，`edge/service.crt` 和 `.key` | `service.ca`，服务间访问控制 |
| 9444 | 同一服务域名 | `ops.ca`，运维健康检查 |

四个端口只发布到宿主机回环。需要改宿主机端口时设置 `SEER_PUBLIC_PORT`、`SEER_PRIVATE_PORT`、`SEER_SERVICE_PORT`、`SEER_OPS_PORT`。公开网络只转发到 8443，优先使用 TCP 透传。若前置代理终止公开 TLS，须重新验证上游证书，固定 SNI 与 Host，并清除外来转发头。网关使用直连对端地址，代理后可能共享限流额度。管理网络可用分区 DNS 将同一公开域名的 443 经独立私有监听器透传至 8444。不要让公网请求选择私有上游，也不要给公网代理配置管理证书。服务与运维监听器同样保持隔离。

正式使用前，替换 `.state/edge/` 中的两组服务器 PEM 证书链和配对私钥，叶证书在前，SAN 必须匹配。为 private、service、ops 分别配置独立的单一客户端 CA 与带 `clientAuth` 用途的客户端证书，严禁共用根密钥。只给实际调用者分发对应的客户端证书和私钥，签发私钥离线保管。更新后执行 `authority_compose up -d --no-deps --force-recreate edge`，改用实际信任链重复正反向检查。提前监测服务器证书、客户端证书与 CA 到期时间。撤销受损的客户端信任时轮换对应根及客户端，重新加载网关。

### 独立管理域名（可选）

默认配置在身份中心的私网入口管理。若需要独立的管理域名，在 `deploy/.env` 中设置 `SEER_ADMIN_ORIGIN=https://admin.example.org`，重新创建 Web 和 edge 两个服务。使用单独的 HTTPS 主机，不能与身份中心、登录框或服务入口共用。只从私网通过双向 TLS 转发至管理监听器。保留原始 Host 和 Origin，回源 SNI 固定为身份中心域名。

管理设备访问身份中心的 `GET /.well-known/webauthn` 时，响应中的 `origins` 必须包含这个管理来源。此请求使用身份中心的标准 HTTPS 端口，需通过私网路由到管理监听器，并满足客户端证书要求。公开入口不会列出独立管理域名。管理员在个人中心绑定安全密钥，在独立域名上单独登录。浏览器不支持关联来源时，可切换到一次性密码。

### 同页登录（可选）

使用 Authority v0.2.0 或更高版本，前后端 SDK 使用相同版本，至少 0.2.0。同页使用安全密钥需要 SDK 0.3.0 或更高版本。

在 `deploy/.env` 按需设置以下来源。Web（`web`）和网关（`edge`）必须读取相同的配置。更改后重新创建这两个服务。未配置的入口保持关闭。

| 用途 | Web 和网关 | 应用后端 SDK |
| --- | --- | --- |
| 公网 | `SEER_FRAME_ORIGIN=https://login.example.org` | `SEER_FRAME_ORIGIN=https://login.example.org` |
| 私网 | `SEER_PRIVATE_FRAME_ORIGIN=https://login-private.example.org` | `SEER_FRAME_ORIGIN=https://login-private.example.org` |

两个登录框各用独立的 HTTPS 主机名，也不能与身份中心、管理入口、服务接口或接入网站共用。仅改端口不算隔离。每个应用后端只设置一个 `SEER_FRAME_ORIGIN`，不接收来源列表或浏览器指定的地址。

公网登录框即使经私网代理转发也不能获得私网证明。私网应用必须选用私网登录框，仅经受限的私网入口和双向 TLS 访问。为各入口配置有效证书，只转发 `GET /api/v1/frame?…`、`POST /api/v1/frame` 和 `GET /api/v1/frame/assets/<name>`。保留原始 Host、Origin 和浏览器请求头，上游 TLS 仍使用身份中心域名验证证书。禁止缓存响应或记录查询参数、表单和 Cookie。

登记完整回调地址和允许嵌入的网站来源。网站的 CSP `frame-src` 允许 `'self'` 和所选登录框来源。发起登录的页面使用 `Referrer-Policy: same-origin`。遇到 `invalid_origin` 时核对表单的 Origin，不要放行空来源。

从接入设备按实际网络路径请求身份中心的 `GET /.well-known/webauthn`。私网应用须通过私网访问身份中心，确认 `origins` 包含私网登录框来源。公网响应只列公开来源，不能泄漏私网登录框和管理域名。网站若设置了 `Permissions-Policy`，只向所选登录框开放 `publickey-credentials-get`。浏览器不支持跨来源验证时，可在原位置切换到一次性密码。

## 3. 邮件和外部登录

在 `deploy/.env` 设置 `SEER_SMTP_HOST` 和 `SEER_SMTP_PORT`。只支持隐式 TLS，默认 465，需有效的主机名和受信证书链。SMTP 用户名应为发件邮箱。用秘密管理工具分别写入 `deploy/.state/web/SEER_SMTP_USER` 与 `SEER_SMTP_PASSWORD`，各一个单行值，属主为部署用户，权限 `0600`。不使用 SMTP 时四项都留空且不创建凭据文件。只配置一部分会阻止正常启动。

```bash
authority_compose run --rm --no-deps -T mail
authority_compose up -d --no-build --force-recreate --wait web edge
```

第一条命令检查 TLS 和认证，不发送消息。第二条命令重新读取配置。用受控邮箱注册并确认收件。Web 会尝试处理邮件队列，需要补充消费时运行 `authority_compose run --rm --no-deps -T mail mail:drain`。遇到 `unknown` 先核对投递结果，避免重复发送。可选的 GitHub 登录需要在 `.state/web/` 放置 `GITHUB_CLIENT_ID` 与 `GITHUB_CLIENT_SECRET`，提供方回调为公开源加 `/api/v1/identity/github/callback`。

### 第三方登录连接

从 Authority v0.3.0 起，系统保留原有 GitHub 凭据、回调地址和账户绑定。凭据齐全且未保存过策略时，GitHub 仍默认启用。新建的 Google 和通用 OIDC 连接默认关闭，管理员测试通过后可按应用启用。

[迁移 `0016`](../drizzle/0016_connection_policy.sql) 会先核对既有绑定与占位邮箱。若出现 `Migration blocked. 0016`，保留统计数量和 `ref`，在隔离副本检查重复归属、无效身份和占位邮箱。核实归属并修复后再迁移，不要删除绑定或按邮箱合并用户。

**只接入 Google 时**，在 Google 创建 Web 应用客户端，登记精确回调 `https://id.example.com/api/v1/identity/google/callback`，域名换成中心的公开域名。将 `GOOGLE_CLIENT_ID` 与 `GOOGLE_CLIENT_SECRET` 分别写入 `deploy/.state/web/` 下的同名文件，权限 `0600`。保留原有 GitHub 文件，无需填写 `SEER_CONNECTIONS`。重新加载后按本节末尾的步骤测试并启用。业务应用只需要在中心登记自己的回调，例如 Blog 的 `/auth/callback`。

**QQ 仅预留，无法启用。** 即使在下方数组中声明 `{"id":"qq","adapter":"qq","credentials":"QQ"}`，控制台也只显示预留状态，不开放登录、测试或授权回调。

**接入其他 OIDC 服务时**，以只向 Blog 开放校园账号为例。在上游创建 Web 客户端，登记完整回调 `https://id.example.com/api/v1/identity/campus/callback`。

在 `deploy/.state/web/SEER_CONNECTIONS` 写入以下 JSON 数组。也可以把同一数组压成一行，作为 `deploy/.env` 中的 `SEER_CONNECTIONS`。挂载文件优先。整个文件必须是有效的 JSON 数组，否则 Web 无法启动。

```json
[
  {
    "id": "campus",
    "adapter": "oidc",
    "credentials": "CAMPUS",
    "issuer": "https://login.example.com/tenant",
    "label": "Campus"
  }
]
```

`credentials` 是凭据名前缀。用秘密管理工具在 `deploy/.state/web/` 分别写入 `CAMPUS_CLIENT_ID` 和 `CAMPUS_CLIENT_SECRET`，每个文件一个单行值，部署用户所有，权限 `0600`。Compose 仅向 Web 只读挂载这个目录。凭据只在部署端提供，勿写入 JSON、镜像、控制台或 Blog。内置连接会自动识别 `GITHUB_CLIENT_ID` 与 `GITHUB_CLIENT_SECRET`、`GOOGLE_CLIENT_ID` 与 `GOOGLE_CLIENT_SECRET`。

- 连接 ID 以小写字母开头，只含小写字母、数字和连字符，最多 32 个字符。避开 `passkey`、`password`、`email`、`qq` 等保留名。每条连接使用独立前缀和唯一 ID。前缀以大写字母开头，只含大写字母、数字和下划线，最多 64 个字符。同一个 OIDC issuer 只声明一次。重复项会失效，其他有效连接仍可加载。
- 通用 OIDC 要求公网 HTTPS 域名和默认端口。发现文档的 issuer 必须与声明完全一致。授权、令牌和 JWKS 端点须与 issuer 同源，地址不能带账号、查询或片段。服务端拒绝内网地址和重定向。上游需支持授权码、S256 PKCE、nonce、`client_secret_basic` 或 `client_secret_post`，以及 RS256、ES256 或 PS256 签名的 ID Token。Google 使用内置端点。

确认迁移和数据库授权均已成功，再重新加载配置。

```bash
authority_compose up -d --no-build --force-recreate --wait web edge
```

1. 完成第 4 节的首管引导后，进入管理端「设置 → 第三方登录」，核对「查看设置」中的回调。选择「测试授权」，在弹窗中完成授权，回到同一管理会话刷新结果。测试不会登录或关联中心账号。若失败，检查回调、凭据、issuer 和端点限制，修正后重新加载并测试。
2. 测试通过后，在「平台开放范围」取消「全部应用」，仅勾选 Blog。确认受影响的应用后选择「启用登录」。在 Blog 和未选中的应用各检查一次。应用可以关闭继承的登录方式，不能扩大平台范围。
3. 先为仅依赖此连接的用户补充备用登录方式，再选「计划下线」。已有会话保留至到期。若凭据泄露，选「紧急停用」撤销可识别的来源会话和相关令牌，并检查业务站点自身的会话。两种操作都保留账号绑定。
4. 回退时恢复原连接 ID、issuer 和可信凭据，泄露的凭据须先轮换。重新加载，再次测试并核对原开放范围与应用例外后启用。已撤销的会话需要重新登录。

## 4. 只引导一次首位管理员

先在公开入口注册专用账号，验证邮箱、设置密码、启用 TOTP，离线保存恢复码并确保至少还有两枚可用。进入受控终端，关闭命令跟踪。以下查询只接受一个确切的已验证邮箱。首位注册者不会自动获得任何管理权限。

```bash
set +x
read -r -s -p '管理员邮箱 ' admin_email
printf '\n'
SEER_BOOTSTRAP_USER_ID=$(printf '%s' "$admin_email" | authority_compose run --rm --no-deps -T job bootstrap:lookup)
unset admin_email

bootstrap_admin() {
  : "${SEER_BOOTSTRAP_USER_ID:?请先核对目标账户}"
  authority_compose run --rm --no-deps -T \
    -e SEER_BOOTSTRAP_USER_ID="$SEER_BOOTSTRAP_USER_ID" job bootstrap:admin "$1"
}
bootstrap_admin issue
```

看到 `bootstrap: issued` 后保留同一会话，在 10 分钟内完成下列操作。单次授权文件位于 `.state/bootstrap/first-admin`，不需要打开它。使用未消费过的 TOTP 时间步。示例使用 Python 3 的隐藏输入，三项证明仅通过管道进入容器。

```bash
python3 -c 'import getpass,json
print(json.dumps(dict(password=getpass.getpass("Password "),
                      code=getpass.getpass("TOTP "),
                      backupCode=getpass.getpass("Recovery code ")), ensure_ascii=False))' |
  bootstrap_admin complete
unset SEER_BOOTSTRAP_USER_ID
```

`completed` 表示已消耗一枚恢复码、封存引导并清理授权文件。用 private 客户端证书从私有入口访问 `/admin`，复核普通用户无权访问。尽快建立第二位管理员并验证独立的恢复渠道。`denied` 表示条件不满足或引导已关闭。`cleanup-required` 表示数据库已提交，须核对角色和残留文件，不要重发授权。若过期且尚未安装管理员，先确认授权状态，再把旧文件移入私有隔离目录后重新签发。不要删除数据库中的封存记录。

### 管理员验证和个人访问令牌

在「个人中心 → 登录与安全」绑定身份验证器。添加安全密钥后可以选择首选方式，也可以跟随管理台「设置」中的平台默认值。调整默认值和签发令牌都需要在确认后单独验证身份。切换本次验证方式不会改动首选项。

1. 使用私网入口访问「开发者 → 个人访问令牌」。先选只读权限和必要的应用，再创建令牌。完整值只在创建或轮换时显示一次。永久令牌默认关闭。只有在 `deploy/.env` 中明确设置 `SEER_ALLOW_PERMANENT_TOKENS=true` 并重建 Web 容器后，才可选择「永不过期」。
2. 在本地服务进程中设置 `SEER_URL=https://id.example.com`，通过密钥管理工具注入 `SEER_TOKEN`。使用上面的分区 DNS 保留身份中心域名。直接连接要求双向 TLS 的私网监听器时，设置 `SEER_CLIENT_CERT_FILE` 和 `SEER_CLIENT_KEY_FILE` 指向管理客户端的 PEM 证书链与私钥。如使用私有服务器 CA，配置 `SEER_CA_FILE`。这些值是本机文件路径。不要把证书内容或令牌写入代码、参数和 Agent 提示词。
3. 先请求 `GET /api/management/v1/me/permissions`，核对持有人、应用范围和权限。公网入口对管理 API 返回 404。私网网关识别的是直连对端的地址。经过代理时，请先核对网关实际收到的来源，再配置 IP 限制。
4. 默认写入需要令牌持有人在 10 分钟内前往详情页批准。客户端凭据通过独立流程交付。令牌不能签发其他令牌、读取私钥或替用户完成二次验证。响应丢失时先查操作记录，使用原幂等键和相同内容核对结果。

详见[管理 API](https://authority-docs.seeridia.top/management/api/)、[MCP 配置](https://authority-docs.seeridia.top/management/mcp/)和[本版本接口契约](contracts/management.openapi.json)。

## 5. 备份、恢复和升级

**备份**。在外部加密存储准备仅部署用户可访问的 `BACKUP_DIR`，设置全新路径，停止写流量与离线任务。先记录源版本、两个镜像摘要、issuer、项目名、活动密钥 ID 和管理员封存状态。部署密钥与数据库备份分开加密保存。备份一份匹配的 `deploy/.env` 和 `deploy/.state/`，保留文件权限，注意其中可能包含待交付的凭据和短时授权。

```bash
authority_compose run --rm --no-deps -T keys ops:keys status
(
  set -euC
  umask 077
  : "${BACKUP_DIR:?请选择仓库外的受限备份目录}"
  authority_compose run --rm --no-deps -T backup > "$BACKUP_DIR/authority.dump"
  test -s "$BACKUP_DIR/authority.dump"
)
```

**恢复演练**。在另一台禁止外发、隔绝用户流量的主机上准备原版本部署文件和镜像。恢复同批配置与密钥，核对文件属主、UID/GID 和权限。指定全新的 Compose 项目名并确认数据库卷为空。不要重新执行 setup，导入前只启动数据库。只恢复可信且校验通过的备份，恢复命令不清空现有库。

```bash
(
  set -eu
  export COMPOSE_PROJECT_NAME="seer-restore-$(openssl rand -hex 8)"
  printf 'Restore project %s\n' "$COMPOSE_PROJECT_NAME"
  authority_compose up -d --wait db
  authority_compose run --rm --no-deps -T restore < "${BACKUP_DIR:?}/authority.dump"
  authority_compose up -d --no-build --wait --wait-timeout 180
  authority_compose run --rm --no-deps -T keys ops:keys status
)
```

在后续演练命令中继续指定该恢复项目名。确认密钥 ID 和发现文档未变，检查运维 mTLS、首管封存、管理登录和应用授权。核对备份时间点之后发生的会话撤销、权限变化、凭据轮换与待投递任务，处理旧会话和已失效的凭据后才能切流。不要并行对外运行两个相同 issuer 的独立数据库。

**升级**。先完成恢复演练。维护窗口内停止流量、Web 和网关，保留数据库并取得最终备份。换用匹配的部署文件和两份新镜像，执行 `config --quiet` 后再 `up -d --no-build --wait --wait-timeout 180`。检查迁移、授权和签名任务全部退出 0，再做发现、就绪、登录和退出测试。只在确认数据库兼容时直接切回旧镜像。迁移不兼容时，使用升级前的备份和旧版本在隔离的新卷恢复，核对期间写入损失后切回。不要用 `down -v` 修复失败的迁移。

**签名密钥轮换**。使用 `authority_compose run --rm --no-deps -T keys ops:keys status` 检查状态。用同一命令前缀依次运行 `stage <active-kid>`、`activate <next-kid>`、`retire <previous-kid>`。预发布和重叠期各至少一天，激活前确认所有验证方已刷新 JWKS，预发布超过 29 天需 `republish <next-kid>` 并重新等待。结果不明时先查状态。保留原 `BETTER_AUTH_SECRET`，它还保护数据库中的加密材料。

## CI 验收

在带 Docker 的非 root Ubuntu runner 上安装 Node.js 24、OpenSSL、curl 和 jq，从仓库根目录运行 `bash deploy/smoke.sh`。它构建 [Dockerfile](../ops/Dockerfile) 的 `release` 和 `jobs` 目标，用两个随机 Compose 项目和动态回环端口验证发现、JWKS、mTLS、访问隔离和备份恢复。退出时仅回收本次创建的项目、卷、镜像标签和临时目录。该测试不发布镜像，也不会验证真实 SMTP 投递或公网代理。

## 限制管理令牌可登记的应用

默认情况下，管理员可按环境登记应用。如果管理令牌只能操作预设应用，在 Web 和交付凭据的作业中同时设置 `SEER_REGISTRATION_MODE=restricted` 和 `SEER_ALLOWED_CALLBACKS`。后者必须是非空 JSON 对象。示例只允许预设的 Blog 回调。

```json
{"blog":{"name":"Blog","callbacks":["https://blog.example.org/auth/callback"],"purpose":"reader","group":null,"private":false,"listed":true,"scopes":["openid","profile","email"],"entryPath":"/login"}}
```

受限模式下每个标识只对应一个 production 应用。私网控制台仍可登记普通应用，管理令牌不能替它登记或修改自定义应用。可选的 `entryPath` 指向回调同一来源下的路径。切换前逐项核对已有应用的回调、范围、权限组和私网限制。配置不匹配会阻止授权。

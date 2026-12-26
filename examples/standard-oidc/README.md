# Spring Security 原生 OIDC 登录

这个示例用 Spring Boot 3.5.16、Spring Security 6.5.11 和 JDK 21 完成整页登录。Java 应用仅依赖 Spring Web 和 OAuth2 Client，使用自己的 Servlet 会话，无需 SEER SDK、私有站点或内部准入接口。

## 在主仓运行浏览器测试

在非 root 用户下使用 Node 24、npm、JDK 21（含 `keytool`）、Maven 3.9+ 和支持 `req -addext` 的 OpenSSL。Ubuntu CI 从仓库根目录运行以下命令。已有依赖、Chromium 和本次构建的 standalone 产物时，只需最后一行。

```sh
npm ci
npx playwright install --with-deps chromium
npm run build
node --import tsx scripts/standard-oidc.ts
```

[测试脚本](../../scripts/standard-oidc.ts) 在临时目录构建应用，复用 `tests/support` 的临时 PostgreSQL、HTTPS 和 `.next/standalone/server.js`。每次新建测试账户和公开站点的机密客户端，使用随机端口。无需 Docker、现有数据库、环境文件或真实凭据。首次构建需要访问 Maven Central，依赖使用 Maven 本地缓存。

脚本只给测试 JVM 配置临时 hosts、证书信任库和直连参数。Chromium 使用实验环境的域名映射及证书公钥指纹。测试成功、失败或收到 SIGINT / SIGTERM 后，脚本关闭浏览器、Spring、身份中心和数据库，并回收临时目录。

测试从匿名访问 `/me` 返回 401 开始。Chromium 点击 **Sign in**，填写隔离身份中心的登录表单并确认授权。脚本检查授权请求中的回调、scope、state、nonce 与 S256，核对响应中的 code、state 和 iss，并要求真实的发现、Basic 换码、JWKS 和 UserInfo 请求均返回 200。刷新后 `/me` 必须返回测试账户的 issuer 与 subject。点击 **Sign out** 后，`/me` 再次返回 401。

## 接入自己的测试实例

在身份中心注册机密 Web 客户端，精确登记 `${SEER_APP_URL}/login/oauth2/code/seer`。只给 Java 进程提供以下变量。

| 变量 | 取值 |
| --- | --- |
| `SEER_ISSUER` | 完整签发方 URL，保留路径，例如 `https://authority.test/api/auth` |
| `SEER_CLIENT_ID` | 客户端标识 |
| `SEER_CLIENT_SECRET` | 服务端密钥，由运行环境注入 |
| `SEER_APP_URL` | 固定 HTTPS 站点源，例如 `https://reader.test`，末尾无斜杠 |

将本目录复制到独立工作目录，运行 `mvn -B package` 和 `java -jar target/standard-oidc.jar`。默认监听 `127.0.0.1:8080`，需从配置好的 HTTPS 入口访问，或像测试脚本一样给 Spring 配置 TLS。会话 Cookie 要求 HTTPS。

- [配置](src/main/resources/application.properties) 使用 issuer 自动发现端点，指定 `authorization_code`、`client_secret_basic` 和 `openid profile`。回调由固定站点源生成，不依赖请求 Host。
- [应用](src/main/java/example/Application.java) 显式启用 `withPkce()`，让机密客户端也发送 S256。Spring 在 OIDC 流程中生成 state 和 nonce，处理授权码、ID Token 验证与 UserInfo。密钥和令牌留在服务端。
- 此示例只覆盖单实例内存会话和带 CSRF 校验的本地 POST 退出。退出仅清除应用会话，身份中心会话可继续使用。未覆盖跨站统一退出、弹窗或多副本部署。

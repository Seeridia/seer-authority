# SEER Authority

[中文文档](https://authority-docs.seeridia.top/) · [SDK 源码](https://github.com/Seeridia/seer-sdk) · [版本与镜像](https://github.com/Seeridia/seer-authority-oss/releases) · [English](README.md)

公开预览包含自托管身份中心、个人账户安全、独立管理控制台，以及可在其他网站内使用的同源登录组件。支持密码、通行密钥、TOTP 和 GitHub 首次无邮箱注册。网站自行判断用户能否访问业务资源。

管理员可在私网控制台创建个人访问令牌。参见[管理 API](https://authority-docs.seeridia.top/management/)、[MCP 接入](https://authority-docs.seeridia.top/management/mcp/)和 [OpenAPI 契约](docs/contracts/management.openapi.json)。

## 本地体验

准备 Node.js 24、npm 11、OpenSSL 和普通用户环境。运行以下命令。

```sh
npm ci --ignore-scripts
npx --no-install playwright install chromium
npm run demo:sso
```

在自动打开的浏览器中使用合成账户。先在 Blog 写草稿，弹窗登录后保存，再去 Notes 验证单点登录。GitHub 由本地模拟，关掉演示浏览器后自动清理。无需连接生产数据库、邮箱或 OAuth 应用。无图形环境可执行 `npm run build && npm run test:sso`。

## 部署与接入

在 Linux AMD64 上可下载 [v0.1.0 镜像归档](https://github.com/Seeridia/seer-authority-oss/releases/tag/v0.1.0)。先用 `SHA256SUMS` 校验，再按[离线安装步骤](https://authority-docs.seeridia.top/self-host/)载入两个应用镜像。

请先阅读[自托管指南](docs/self-host.md)。管理入口和服务准入分别使用受限的 TLS 入口，首次管理员需要离线授权和多项凭据验证。没有默认管理员。新应用默认停用，按环境登记完整回调、绑定访问策略并单独交付凭据。新账户自动适用每个应用的默认访问设置。同页登录需要从当前主分支构建身份中心，配合 SDK 0.2.0 使用。v0.1.0 镜像不支持同页登录。详见[自托管指南](docs/self-host.md)。支持标准 OIDC 客户端和[官方 SDK](https://github.com/Seeridia/seer-sdk/blob/main/README.zh-CN.md)。

公开版本面向新实例。已有部署应先使用脱敏环境演练迁移，明确检查所有权限和撤销路径。文档入口位于 [apps/docs](apps/docs)，发布使用 GitHub Actions。请通过[私密安全入口](SECURITY.md)报告漏洞。

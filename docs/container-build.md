# 容器镜像构建

两个入口都从同一个 Git 提交构建 Linux amd64 镜像，使用同一份 Dockerfile，把镜像推到 `ghcr.io/<owner>/<repository>`。每次构建用独立的标签，1Panel 部署时使用日志给出的 `ghcr.io/<owner>/<repository>@sha256:...`。服务器另行提供数据库连接和认证密钥，运行时的 `DATABASE_PROVIDER` 与构建参数保持一致。

## 主入口 · GitHub Actions

1. 在站点仓库添加 Actions 变量 `VITE_APP_URL`，值为正式 HTTPS 域名。需要其他数据库时设置 `DATABASE_PROVIDER`，两个入口默认 `postgresql`。
2. 在 Actions 打开 **Build and publish container image**，选择要构建的分支或标签，点 **Run workflow**。工作流提交到默认分支后，该按钮才会出现。
3. 用 GitHub Actions 任务摘要中的镜像 digest 部署。首次发布后核对 GHCR 包可见性和 1Panel 的读取权限。

工作流使用 GitHub 的 `GITHUB_TOKEN` 推送 GHCR，并缓存 Docker 构建层。每次发版才手动启动。

## 备用入口 · Google Cloud Build

GitHub Actions 因额度或计费无法启动时，从电脑直接提交 Google Cloud Build。它从本地 Git 取指定提交，能在 GitHub Actions 无法排队时独立运行。

一次性准备以下项目。

- 在选定的 Google Cloud 项目启用 Cloud Build 和 Secret Manager，确认项目的结算和预算。默认池使用 Google 文档所列的默认机器。源码暂存和出站流量可能产生费用。
- 创建专用构建服务账号，允许它写 Cloud Logging，对 Secret Manager 中的 `ghcr-push-token` 单个秘密授予访问权，并按项目配置允许读取 Cloud Build 的暂存源码。调用方需要能提交构建并以该服务账号运行。
- 在 `ghcr-push-token` 放可写该 GHCR 包的 GitHub classic PAT，使用 `write:packages` 权限。凭证只交给 Google 的推送步骤。若首次镜像由 Google 构建，核对 GHCR 包已关联 GitHub 仓库，并给仓库 Actions 写权限。
- 本机安装并登录 Google Cloud CLI。把以下变量写成真实值，再选和主入口相同的 Git 提交。

```bash
export GOOGLE_CLOUD_PROJECT=my-build-project
export CLOUD_BUILD_SERVICE_ACCOUNT=container-build@my-build-project.iam.gserviceaccount.com
export GHCR_REPOSITORY=github-owner/product-repository
export GHCR_USERNAME=github-publisher
export VITE_APP_URL=https://app.example.com
export DATABASE_PROVIDER=postgresql

bash scripts/submit-cloud-build.sh <完整提交SHA>
```

`CLOUD_BUILD_REGION` 未设置时使用 `global`。脚本上传提交里的跟踪文件，忽略当前工作区的改动和未跟踪文件。用构建日志里的 GHCR digest 更新 1Panel。切换构建入口时，核对提交 SHA、公开域名、数据库类型和服务器架构相同。

参考 [Cloud Build 凭证](https://cloud.google.com/build/docs/securing-builds/use-secrets)、[Cloud Build 定价](https://cloud.google.com/build/pricing) 和 [GHCR 认证](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry)。

Node 构建只对本次客户端构建清单内的带哈希资源设置一年 immutable 缓存。已有 Cache-Control 或 Set-Cookie 的响应不覆盖。发布后抽查一个带哈希的 JS 和一个普通公开文件，并核对认证页的 X-Robots-Tag 为 noindex, nofollow。Workers 构建保持原缓存配置。

# 反馈引擎问题

先[搜索已有问题](https://github.com/fanjing188/xianfeng_TanStack/issues)。同一问题可以在原帖补充复现条件。站点自己的业务问题请交给该站点维护者。

1. 在项目根目录运行 `pnpm --silent template:report`，复制生成的 Markdown。命令只在本地读取引擎基线、声明的能力和运行环境，不上传数据。
2. 用测试数据写出最短复现步骤，说明预期与实际结果。无法确认的版本保留 `UNKNOWN`。例如，标题可写成“后台用户列表点击姓名后，详情页返回 404”。
3. 检查正文、截图和日志片段，删除身份信息、私有地址及凭据。[新建引擎 Issue](https://github.com/fanjing188/xianfeng_TanStack/issues/new?template=engine-bug.md)，用清单替换预填正文，确认后提交。

没有该命令时可直接填写[问题清单](.github/ISSUE_TEMPLATE/engine-bug.md)。没有仓库访问权限时，将脱敏清单私下交给维护者。请勿附上整份日志、环境文件、数据库或用户上传的内容。

**安全问题请私下报告。** 如果疑似存在越权、数据泄露或支付风险，请通过已有的私密支持渠道联系维护者，避免在 Issue 中公开复现细节。

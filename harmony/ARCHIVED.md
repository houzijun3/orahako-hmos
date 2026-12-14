# 项目停更公告：请迁移至官方 HarmonyOS 版本

发布日期：2026-12-14

官方上游 [Youwenqwq/orahako](https://github.com/Youwenqwq/orahako) 已提供 HarmonyOS 原生支持与 HAP 安装包。本第三方鸿蒙移植项目 `houzijun3/orahako-hmos` 自即日起停止维护并归档，不再同步上游、修复问题或发布新版本。

感谢原作者及社区的开发与支持。后续请关注并使用官方版本：

- [官方 Releases：下载 HarmonyOS HAP](https://github.com/Youwenqwq/orahako/releases)
- [官方 HarmonyOS 安装指南](https://github.com/Youwenqwq/orahako/blob/main/docs/HARMONY_INSTALL.md)
- 已核实的官方版本：[v0.15.0-canary.33](https://github.com/Youwenqwq/orahako/releases/tag/v0.15.0-canary.33)，包含 `app-harmony-0.15.0-canary.33-unsigned.hap`。后续版本以官方 Releases 为准。

## 现有用户迁移

官方当前提供的 HAP 为未签名包，请按官方安装指南完成签名和安装。

本移植版与官方版本之间的覆盖安装、签名、数据和插件兼容性未经验证。迁移前请备份需要保留的信息；如安装流程要求卸载旧版，请先确认备份完成，卸载会清除应用本地数据。

本项目旧版客户端不会自动迁移至官方版，应用内更新源仍保留最后发布的 HarmonyOS 0.1.10；请自行前往官方 Releases 获取后续更新。本次公告不发布新的 HAP，也不修改历史安装包或更新清单。

## 归档与开源

本仓库保留历史源码、提交记录、Releases、构建说明、GPL-3.0 许可证及版权与来源声明，供查阅与依法使用。归档后仓库进入只读状态，不再受理本移植版的维护请求。

归档可以由仓库所有者取消；当前维护状态仍为停更。官方版本的问题请按官方项目的反馈规则提交，并注明使用的官方版本。

# 来源与边界

主项目来自 Youwenqwq/orahako，沿用仓库根目录 GPLv3 LICENSE。
移植起点：`v0.15.0-canary.11`，commit `6dbbcf9c75952b96c9d9c14313edccb9945326fc`。
当前源码已同步至 `0.15.0-canary.22` / SDK `0.3.6`，commit
`5795735c334279f1cdb19ea14f6e81b7f7d2885a`（2026-12-09）；
当前上游信息记录在 `provenance.json`。移植仓库为 `houzijun3/orahako-hmos`，
保留上游 Git 历史、LICENSE 和已有版权声明。鸿蒙移植及开发流程修改日期为 2026-12-04；
修改范围见 [NOTICE](NOTICE) 和 Git 提交差异。整体继续按 GPL-3.0 开放源码。

本地旧燕大终端移植工程
`E:/CodexFile/2026-11-10/new-chat/work/ysu-client-20261123/harmony/portable/runtime/src/main/ets`
中的通用 ArkTS 基础代码用于本工程的 `entry/src/main/ets/base`：
Types、BinaryFiles、Directories、Vault、SerialQueue、Files。
本次增加/调整了独立应用命名空间、加密存储失败处理和文件导出返回值。
未复制旧工程签名配置、证书、profile、密钥、用户凭证或设备数据。

Network、NativeHost、ArkWeb 页面和文档起始桥用于本次 Orahako 0.15 移植，
按本项目的能力清单及 HTTP 单跳/CookieJar 契约实现。

开发工具、HarmonyOS SDK、DevEco、Node、pnpm 及第三方依赖保持各自许可证，
不随源码归档重新分发。示例插件是本次用于验证 Harmony ZIP 加载的测试源码。

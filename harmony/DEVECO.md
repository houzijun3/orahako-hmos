# DevEco Studio + Codex + GitHub

本机主工作区为 `E:/DevEcoProjects/orahako`。旧中文路径保留为迁移备份，
后续修改、构建、提交均使用新目录。897 个源码文件迁移时逐一校验一致。

## 打开工程与 Codex

首次在仓库根目录执行：

```powershell
powershell -ExecutionPolicy Bypass -File ./harmony/deveco.ps1 -Action Open
```

DevEco 打开的是当前源码内的 `harmony/app`，实际编译也在此目录。
不要继续编辑 `E:/CodexBuild/orahako-harmony`；它仅是早期编译副本。
React/插件页面仍在仓库根目录的 app/packages 中，ArkTS 宿主在 harmony/app 中。
需要编辑 Web 文件时可通过 IDE 的 Open File 打开对应源码。

在 DevEco 内置 Terminal（默认位于 harmony/app）启动 Codex：

```powershell
powershell -ExecutionPolicy Bypass -File ../deveco.ps1 -Action Codex
```

继续已有会话时加 `-Resume`，在选择器中选择相应会话。
脚本将 Codex 工作目录设为完整 Git 仓库根目录，因此能同时修改 Web 与 ArkTS 并读取根 AGENTS.md。
当前采用已安装并验证可运行的 Codex CLI；没有把未经验证的 IDE 插件作为前置条件。

## 构建、签名和真机安装

在同一个 DevEco Terminal 中：

```powershell
# 完整验证、Web 静态导出、ArkTS 编译、生成 unsigned HAP
powershell -ExecutionPolicy Bypass -File ../deveco.ps1 -Action Build

# 完整构建后签名、校验签名、hdc 覆盖安装、启动
powershell -ExecutionPolicy Bypass -File ../deveco.ps1 -Action Run -Device 192.168.5.14:44491
```

地址随无线调试变化；只有一台已连接设备时可省略 -Device。
验证已通过且只做调试构建时可以加 -SkipValidation。
IDE 原生 Build/Run 不会自动重新导出 React 资源；改过 Web 后先执行：

```powershell
powershell -ExecutionPolicy Bypass -File ../deveco.ps1 -Action Prepare
```

首次使用 IDE 的 Run 按钮还需在 Signing Configs 配置自己的自动签名。
推荐以上 Run 命令，它会重建 Web、签名并直接使用 hdc，确保界面源码与 HAP 一致。
源码与 HAP 位于 E 盘工作区，构建缓存、依赖下载和临时文件统一使用 `E:/CodexCache`。
上述入口会先加载 `toolchain/environment.ps1`，并为新启动的 DevEco 指定 E 盘 system/log
目录；已有 IDE 进程不会自动继承新环境，需关闭后通过脚本重新打开。
Web 使用 Node 26，原生编译保持 DevEco 配套 Node/JBR。现有签名配置只按绝对路径读取，
不会复制进公开源码。直接运行独立构建命令前也应先加载该环境脚本，不能回退 C 盘。

## 签名配置与版本边界

仓库仅维护 `harmony/app/build-profile.template.json5`。
setup/构建脚本生成的 `harmony/app/build-profile.json5` 被 Git 忽略，
DevEco 可以在这个本地文件中保存签名配置。新的 SDK 或 product 改动应同步模板。

`harmony/signing/local.json` 只引用已有签名工具、现有凭据配置和本项目 profile 路径。
脚本在本机调用签名器时读取现有凭据；没有复制私钥或明文密钥密码到本工作区。
该文件、证书、profile、HAP、截图和日志都不提交。
这套本机配置依赖用户已有的签名工具；其他开发者应配置自己的开发者签名。

当前已测试的 HAP 使用绑定开发设备的调试 profile，仅供本机验收。
正式发布安装包前需按目标分发方式准备相应签名，并完成设备验收。

## GitHub 与开源

- `origin`: `houzijun3/orahako-hmos`，完整鸿蒙移植源码与 Releases。
- `fork`: `houzijun3/orahako`，跟踪/获取上游的 fork。
- `upstream`: `Youwenqwq/orahako`，原作者仓库。
- 开发分支：`codex/harmonyos7-port`；移植起点为 `v0.15.0-canary.11`。

在 DevEco 的 Git 窗口或仓库根目录终端使用正常的 diff / commit / push。
只提交本次修改文件，英文 Conventional Commits；提交前必须完成根 AGENTS.md 中的检查。
同步时先 fetch upstream，再在开发分支合并或挑选需要的改动，重新验证后推送 origin。

保留上游 LICENSE 与作者声明，额外来源见 ATTRIBUTION.md。
每个公开二进制版本应关联确切源码 commit/tag，并提供对应的完整源码归档与构建说明；
不能用一个持续变化的分支链接替代对应版本源码。
`node harmony/package-source.mjs` 生成不含私钥、凭据和构建缓存的源码包。
不在公开 Releases 上传绑定个人设备的调试 profile。

创建 `hmos-v*` tag 并推送时，Harmony source release workflow 会归档该 tag 的
完整 Git 源码并写入 SOURCE_COMMIT 与 SHA256SUMS。
本次通过发布脚本补齐 HAP、元数据与校验和，验证后再同步公开更新清单；具体步骤见 [发布流程](RELEASE.md)。
公开提供未签名 HAP，由接收者使用自己的证书签名；个人设备调试 HAP 不公开。
上游 Android/OTA 发布 workflow 保留用于上游同步，但在本仓库受 repository 条件限制。

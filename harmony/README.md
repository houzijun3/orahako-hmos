> [!WARNING]
> **本第三方移植项目已于 2026-12-14 停更并归档，以下为历史实现与构建记录。** 后续请使用 [官方 HarmonyOS HAP](https://github.com/Youwenqwq/orahako/releases)，并按 [官方安装指南](https://github.com/Youwenqwq/orahako/blob/main/docs/HARMONY_INSTALL.md) 签名安装。
> 迁移前请备份，覆盖安装及数据兼容性未经验证。详见 [停更公告](ARCHIVED.md)。

# HarmonyOS 7 移植

基于上游 `0.15.0-canary.27` 及标签之后的更新，SDK 0.3.9（`09cf83f599f3e7462f25167eedf7eb45bacb2d0f`）。
0.1.10 收录慢启动插件诊断、安全模式恢复、底部布局契约及长 README 收起改进。
独立包名 `me.uwen.orahako`，HAP 版本 `0.1.10`；可与旧燕大终端并存。
React/插件页面随 HAP 离线打包，ArkWeb 通过文档起始桥连接 ArkTS。

## 当前范围

- 保留全部内置业务页面和学校协议，包括登录、MFA、课表、成绩等。
- 原生 HTTP 使用 RCP 单跳请求，保留空响应 302、多个 Set-Cookie 和二进制响应。
  JS CookieJar 继续负责会话隔离、重定向和会话恢复；不依赖 ArkWeb CookieManager。
- 敏感存储使用应用独立 HUKS AES-256-GCM 密钥及加密文件。密钥丢失、解密或写入失败会报错，
  不回退到网页明文存储；普通界面偏好仍使用本地网页存储。
- 支持文件选择、图片保存、文本/ICS 导出、返回键、前后台状态、深链和触感。
- ZIP 和市场插件必须在清单和市场 release 中明确声明 `platforms: ["harmony"]`。
  API、应用版本、原生能力及 SHA-256 校验继续生效，重启时也复核已安装包。
- 关于页链接指向本项目，并提供离线开源鸣谢（项目、版本、许可全文、搜索）。
- 仅手动「检查更新」读取本仓库 Releases；有新版自动下载并校验 HAP，之后可通过系统选择器保存。
  公开 HAP 未签名，需自行签名安装；应用不调用安装器。详见 [发布说明](RELEASE.md)。
- Harmony 不执行 Android OTA、APK 安装或 PWA 更新。后台通知、提醒、系统日历同步与桌面卡片
  暂未实现，相关入口按原生能力隐藏；ICS 文件导出可用。

真机登录、课表、成绩及杀进程后恢复已通过核心流程验收；其他能力的验证边界见
[验证记录](VERIFICATION.md)。

## 构建

需要 Node.js 26、PowerShell、带 API 26 / `26.0.1` SDK 的 DevEco Studio。
本次环境为 DevEco Studio `26.0.1.750`、SDK `26.0.1.130`。
`compatibleSdkVersion` 是 `6.1.0(23)`，当前验收目标为 HarmonyOS 7 / API 26。

在仓库根目录执行：

```powershell
./harmony/build.ps1 -DevEcoStudio 'E:/Program Files/Huawei/DevEco Studio' -InstallDependencies
```

已安装依赖后省略 `-InstallDependencies`。脚本默认运行类型、lint、架构、格式、单元测试，
再构建 Web 和原生 HAP。最近一次门禁通过且源码未变化时，可用 `-SkipValidation`。
也支持 `-CommandLineTools <解压目录>`，该工具包必须具有匹配的 `26.0.1` SDK。

上游根 lockfile 尚不含完整 workspace 解算；本移植使用随附
`toolchain/pnpm-lock.yaml` 冻结安装，不通过 `pnpm run` 触发隐式依赖重装。
构建不执行依赖安装脚本；Next 使用已安装的预构建依赖。

推荐在英文路径的 Git 工作区开发；此时直接编译 `harmony/app`，供 DevEco 和 Codex 共用。
原生编译器不支持中文目录，只有此情况才默认在同盘 `CodexBuild/orahako-harmony` 生成编译副本。
可通过 `-BuildDirectory E:/OtherAsciiPath/orahako` 指定位置。
`stage-app.mjs` 保留编译副本中已有的 DevEco 签名配置。

Web 构建使用 Node 26，原生构建使用 DevEco 配套 Node/JBR。默认使用各工具的
标准缓存位置；需要统一管理时，可在当前进程设置 `ORAHAKO_CACHE_ROOT` 为自选的
绝对目录。build/deveco/sign 入口会应用该可选配置，不限制盘符。
独立运行工具时，设置变量后加载 `. ./harmony/toolchain/environment.ps1`。

浏览器测试可通过 `PLAYWRIGHT_BROWSERS_PATH` 指定安装目录，或通过
`PLAYWRIGHT_CHROMIUM_EXECUTABLE` 指定浏览器。

产物：`harmony/artifacts/orahako-0.15.0-canary.27-harmony-0.1.10-unsigned.hap`。
`inspect-hap.mjs` 检查实际 HAP 的包名、ArkTS、Web 资源和桥脚本，输出大小及 SHA-256。

## 本项目调试签名和安装

日常工作流见 [DevEco 工作流](DEVECO.md)。在 DevEco Studio 打开源码内的 `harmony/app`，同步工程。
首次打开前运行 `harmony/deveco.ps1`，由模板生成本地 build-profile。
进入 `File → Project Structure → Project → Signing Configs`，勾选自动签名，
通过 `Sign In` 登录开发者账号，再 Apply/OK。必须为 `me.uwen.orahako` 创建和使用
本项目的调试 profile；开发者证书可以由同一账号管理。
实际 `build-profile.json5` 和 signing 目录均被 Git 忽略，仓库只维护不带签名的 template。

`compileSdkVersion` 与本机 SDK 不一致时先使用匹配 SDK，本工程现在指定 `26.0.1`。
签名完成后可在 IDE 直接 Run，或生成签名 HAP 后使用 SDK 的 hdc：

```powershell
$hdc = 'E:/Program Files/Huawei/DevEco Studio/sdk/default/openharmony/toolchains/hdc.exe'
& $hdc tconn '<设备无线调试地址>'
& $hdc -t '<设备无线调试地址>' install -r '<本项目已签名HAP路径>'
& $hdc -t '<设备无线调试地址>' shell aa start -a EntryAbility -b me.uwen.orahako
```

签名证书、profile、密钥密码不能提交或包含在交付归档中。无需在聊天中提供账号密码。

## 外部插件示例

```powershell
node --import tsx scripts/plugin.ts pack harmony/examples/hello harmony/artifacts/harmony-hello-1.0.0.zip
node harmony/examples/create-market.mjs
```

在「插件」页导入生成的 ZIP，安装后打开 `/?route=harmony-hello`。
示例页面不需要学校登录。`create-market.mjs` 生成 schema-v1 测试索引，ZIP 与索引可放在
同一个 HTTPS 目录，并在插件管理的市场设置中填写该目录下的索引地址。
现有市场是否已发布 Harmony 插件取决于对应作者和 registry，不能把 web/android 包改名绕过检查。

Harmony CSP 不允许运行时 eval/WASM 编译。外部 ESM 使用纯 JS lexer，配置使用
`@cfworker/json-schema` draft-07 解释器。默认值支持 properties、tuple items、allOf、
本地 JSON Pointer `$ref`、then/else；anyOf 的匹配分支与 oneOf 的唯一匹配分支填充默认值。
not/if 中的默认值仅作为注解。
带命名 anchor 的默认值引用目前会报错；不要依赖 Ajv 扩展关键字或动态生成代码。
外部插件与宿主共享 JS 权限，清单与 SHA-256 不是不可信代码的隔离沙箱。

## 验收步骤

1. 断网冷启动，完成首次引导，确认没有 Android 权限提示或 Android 更新入口。
2. 联网后由用户在手机输入学校账号，验证登录和二次认证。
3. 查课表、成绩、考试及其他已授权业务；退出再登录。
4. 强制结束进程并重启，检查加密会话恢复和插件恢复。
5. 验证启动检查与手动登录并发、退出后迟到响应不覆盖新会话。
6. 验证返回键、深链、ZIP 选择、图片保存、ICS 导出和窄屏/平板布局。

自动测试：`node --test harmony/tests/bootstrap.test.mjs harmony/tests/native-host.test.mjs`。
`browser-smoke.mjs` 另需 `harmony/.tools/web` 中的 Playwright 和 Chromium；
可设置 `PLAYWRIGHT_CHROMIUM_EXECUTABLE`，该测试使用模拟原生桥，不替代真机验收。

原生通用文件/加密基础代码的来源和改动见 [来源记录](ATTRIBUTION.md)。

## 匿名统计版本信息

开启「参与匿名统计」后，启动载荷保留 Web 版本字段 `version`，另带鸿蒙版本字段
`harmonyVersion`。后者从原生应用清单在构建时注入，与已安装 HAP 版本对应。
关闭统计时不触发启动上报；Debug 环境快照仍不自动上传。

## Debug 系统与运行环境

关于页连续点击版本号七次进入 Debug。页面按系统版本、系统构建、设备、应用、ArkWeb
和 Web 运行环境分组，可搜索中文名称、API 字段和值。进入时采集，使用统一页面刷新操作
重新读取；不后台轮询，不持久化或上传快照，不新增敏感权限。

版本号来自设备或已安装包；编译/目标/最低 SDK 来自本次构建实际采用的 default product，
由 prepare-app.mjs 提取到离线资源。API 26 新增字段按实际系统支持情况读取；
最低兼容 SDK 仍为 6.1.0(23)，不支持的字段分别标记，而不是填造版本。
Promise.withResolvers 等显示的是当前 API 可用性，可能包含文档起始兼容补丁；
WebAssembly 等接口存在并不代表 CSP 允许执行。系统序列号、UDID、ODID、账号和凭据不采集。

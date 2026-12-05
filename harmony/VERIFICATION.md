# 验证记录（2026-12-04）

交付基础为 `0.15.0-canary.11`，Harmony HAP `0.1.0`，包名 `me.uwen.orahako`。

| 检查 | 结果与边界 |
| --- | --- |
| 冻结依赖安装 | 随附 toolchain lockfile，pnpm 12.26.0，`--ignore-scripts`，通过 |
| 全部 Vitest | **564 / 564 通过**，包含平台、ZIP 安装恢复、配置解释器、安全存储回归 |
| 桥接与 ArkTS 服务契约 | **7 / 7 通过**；VM/模拟 RCP 和 Vault，不是系统 HUKS 真机测试 |
| 类型检查 | Next typegen、应用 tsc、packages tsc 通过 |
| 架构 | 48 个 API v1 包通过 |
| ESLint | 0 错误；插件管理页已有 1 个 useEffect 依赖警告 |
| Prettier | 仓库 TS/TSX 只读检查通过 |
| Next 静态导出 | Harmony deployment、根 base path，成功 |
| 原生 HAP | DevEco 26.0.1.450 / SDK 26.0.1.130 / API 26，ArkTS 编译与 HAP 打包成功 |
| HAP 内容 | ABC、根入口、文档起始桥、固定 Web 资源齐全；资源清单与本次导出完全一致；包名正确 |
| 离线浏览器回归 | Chromium + 模拟原生桥；禁止外部浏览器请求；首次引导、登录页、刷新恢复通过 |
| 外部插件实际执行 | 浏览器导入真实 ZIP、Blob ESM 执行、刷新后恢复通过；手机和桌面截图已检查 |
| 原生网络专项 | 模拟 RCP：空体 302、多 Set-Cookie、二进制、取消通过；既有 CookieJar/重定向测试通过 |
| Android Gradle | 已尝试 verifyNativeComposition/testDebugUnitTest；Gradle 8.14.4 分发下载超时，**未执行成功** |
| Harmony 真机连接 | hdc 成功连接；设备报告 OpenHarmony-7.0.0.111、API 26，型号 KLE-AL00U |
| 签名/安装/运行 | 调试签名完成；官方 hap-sign-tool verify-app / codesign 校验通过；设备已安装并启动 |
| 真实账号登录/课表/成绩 | 用户在手机完成并明确确认均成功；MFA 是否触发未单独记录 |
| 强制结束进程后恢复 | hdc force-stop 后新进程启动，自动恢复已登录总览、课表与考试数据；原生教务请求返回 302/200 |

浏览器测试遇到并修复了 CSP 阻止动态 JSON Schema 编译，以及外部页面恢复前登录门禁误跳转。
CSP 保持不允许 eval/WASM；使用纯 JS lexer 和 draft-07 解释器解决。
浏览器测试等待宿主完成正常启动标记后再刷新，避免连续快速重载触发既有安全模式。
成绩抽卡测试补齐了懒加载模块的 React act 边界；没有改变成绩业务行为。

原生构建仍有可抛异常、可选系统能力等 ArkTS 编译警告，以及资源重名警告。
构建成功不证明系统运行时能力、文件选择授权或 RCP 实际 Cookie 响应行为。
后台提醒、系统日历同步和桌面卡片尚未实现，也不计入通过项。

`test-results/tests.json`、`browser-smoke.json`、构建日志及截图保存在本地。
最终 HAP 的大小、SHA-256、资源数量见 `artifacts/hap-inspection.json`；
源码归档的大小和 SHA-256 见 `artifacts/source-inspection.json`。
签名后需另记录签名包 SHA-256 和真机验收结果，不能沿用未签名包的结论。

## 真机验收补记

2026-12-04，KLE-AL00U / HarmonyOS 7.0.0.111 / API 26。
用户确认登录、课表、成绩查询均成功。强制结束进程后无需重新输入账号，
应用恢复已登录页面并重新发起教务网络请求；HUKS 加密存储和原生网络在此核心流程中已实际使用。
空 302、多 Set-Cookie 的全部边界仍以契约测试为依据，未在真机逐项注入异常响应。
日志中有一次 native/invoke code=0 警告；未阻断上述流程，尚未定位具体能力。

首次通过真机验收的签名包现归档于
`artifacts/device-tested/orahako-0.15.0-canary.11-harmony-0.1.0-signed.hap`，4,462,755 字节。
SHA-256：`e8a99557987a0f01ebcfb42478c7ab8eec0a0219944fe0cfd6814556a44b868d`。
本次使用小白调试助手已登录开发者账号，为 me.uwen.orahako 创建独立调试 profile，
使用该账号的开发证书签名；没有复用旧应用的 profile。
签名凭据保留在既有签名工具配置目录；工作区的 signing/local.json 只引用本机路径。
验签导出的证书链和 profile、真机截图和日志均被 Git 忽略。
文件导入/导出、异常登录竞态、后台能力与外部插件真机测试仍待分别验收。

后续开发入口见 [DevEco 工作流](DEVECO.md)。

## 英文路径工作区重建

主工作区为 `E:/DevEcoProjects/orahako`，原生工程在 `harmony/app` 直接编译。
迁移后冻结安装、564 项单元测试、7 项桥接契约、类型、格式、lint、架构检查及 HAP 构建通过。
Windows PowerShell 5.1 下本地签名脚本执行成功，官方 SDK 验签和 HAP 资源检查通过。

重建未签名包 SHA-256：`8462775ef490591d22747d1a6283c69d12bbf927c3ad461a606dbb0abca043af`。
重建签名包 SHA-256：`334cdee18e39ed59f384404654cd02305628827a7e7763315d23ae7f83eb20cd`。
新包尚未重新安装；上述真机业务结果对应首次验收包，不能据此认定重建包已完成真机复测。
所有 HAP 及含个人数据的验收材料仅保留在本地。

## 0.1.1 / versionCode 2 发布验证

2026-12-04，Web 基础保持 0.15.0-canary.11。

- 全量 Vitest 571/571、桥接/原生服务契约 11/11、应用与包类型、48 包架构、格式检查通过。
  ESLint 0 错误，保留插件管理页原有的 1 项警告。
- API 26 ArkTS 与 unsigned HAP 构建通过；本地调试签名经官方工具验证。
  本版未改动 Android 原生实现，未声称 Android Gradle 检查通过。
- Chromium 在手机/桌面、浅色/深色下验证关于页与鸣谢页，搜索与许可弹层通过，
  无页面异常或横向溢出。目录含 426 个第三方依赖版本及上游项目/GPL/移植声明。
- 模拟原生桥验证仅手动检查、有新版本自动下载、保存操作和无安装调用。
  原生 VM 测试覆盖分块 SHA-256、大小/哈希失败删除、取消与文件选择器取消/保存。
- KLE-AL00U / HarmonyOS 7.0.0.111 / API 26：覆盖安装本地调试包成功，实际 bundle
  信息为 0.1.1/code2。关于页、离线鸣谢、搜索、MIT 全文弹层已在 ArkWeb 验证。
  发现出口 IP 的匿名 GitHub API 限流，改用发布后同步的公开静态清单；
  真机手动检查清单未发布时的 404/暂无版本状态通过。
- 真机调试使用隔离编译副本临时开启 ArkWeb 远程调试；公开 HAP 的源码没有开启此能力。
  发布后的真实原生下载、校验及系统保存补验通过，具体路径与边界见末尾补记。

最终 unsigned HAP 大小与 SHA-256 以 Release 的 harmony-update.json / SHA256SUMS 为准。
本机签名验收材料仅保存在被忽略的 test-results 与 artifacts 目录，不随公开源码发布。

## 0.1.1 公开发布与设备恢复补记

2026-12-04，已将实现推送至 houzijun3/orahako-hmos 的 main 与 codex/harmonyos7-port。
公开预发布 hmos-v0.1.1 固定对应源码 8c91d778c5587639221094674d35bd713621a4d8；
后续验收文档提交不改变已发布标签和附件。

- GitHub Actions 47330281799 的质量检查与 Harmony Web 构建通过。
- 发布的未签名 HAP、对应源码、提交标识、更新元数据和校验文件已核对。
  电脑端匿名访问公开更新清单、下载公开 HAP，并校验长度与 SHA-256 通过。
- KLE-AL00U / HarmonyOS 7.0.0.111 / API 26：解锁后，真实关于页手动检查公开清单，
  原生 bundle 0.1.1/code2 正确显示“已是最新鸿蒙版本”。
- 为验收同版本公开文件，使用隔离调试包直接调用真实 files/downloadHap 服务，
  从公开 Release 下载 5,462,636 字节 HAP，原生 request.agent、分块 SHA-256 与长度校验
  返回 verified:true；通过真实系统文件选择器保存至 Download，返回 saved:true。
  这不是跨版本 UI 升级测试；发现新版后自动下载的控制器流程由单元测试和模拟桥浏览器覆盖。
- 已调用取消接口清理私有下载副本，并通过 hdc install -r 恢复最终 0.1.1/code2 本地签名包。
  保留原应用数据；临时调试进程与 tcp:9223 转发已移除。最终包启动成功，
  其进程未暴露 ArkWeb 远程调试 socket。本版未重新验收账号登录、课表与成绩，
  此前业务验收对应 0.1.0。

恢复包为 artifacts/orahako-0.15.0-canary.11-harmony-0.1.1-signed.hap，5,501,907 字节，
SHA-256 为 e9d2d75e35eef6c83916eb4cec90ecec93db5fe55178f9d771173369c6524235。
该个人调试签名包及含设备信息的截图和报告仅在本机保留，未上传 GitHub。

## 0.1.2 / versionCode 3 系统环境诊断

2026-12-04，Web 基础保持 0.15.0-canary.11。Debug 新增系统版本、系统构建、
设备环境、应用环境、ArkWeb 和 Web 运行环境六组信息，本机完整展示 80 项。
支持名称/API 字段/值搜索、折叠和统一页面刷新。没有新增权限，不读取设备唯一标识、
账号或凭据；快照不持久化、不上传，不后台轮询。

- 全量 Vitest 574/574、桥接/原生契约 13/13、应用与包类型、48 包架构、格式检查通过。
  ESLint 0 错误，仍有插件管理页原有的 1 项 useEffect 依赖警告。
- DevEco SDK 26.0.1 的 ArkTS 编译、Web 静态导出、HAP 打包和资源逐字节检查通过。
  本地签名经官方工具验证。本版未改变 Android 原生实现，未重复执行 Android Gradle。
- Chromium 模拟桥验证六组信息、0/false、不可用状态、搜索空态与刷新；
  412/1366 宽度的浅色/深色截图已检查，没有横向溢出或页面异常。
  原有首次启动、离线资源、更新下载/保存、鸣谢和插件导入/重载回归通过。
- KLE-AL00U / HarmonyOS 7.0.0.111 真机：实际系统 API 为 26.0.0，
  ArkWeb 档位 M144 (3)，evergreen 接口返回 true。应用为 0.1.2/code3，
  编译与目标 SDK 为 26.0.1，最低 SDK 为 6.1.0(23)。字段保持系统原值；
  新 kernelVersion 要求 26.0.1，此设备标记为 unsupported，没有伪造版本。
- 真机验证 80 个字段、搜索、次/补丁版本 0、appDebug false、无匹配空态、
  实际触摸下拉刷新后采集时间更新，以及离开再进入重新采集，均通过，无页面异常。
  兼容低于 API 26 的字段分支由原生契约测试覆盖，未宣称在其他系统真机验收。
- 调试过程使用隔离编译副本临时打开 ArkWeb 调试。验收后 install -r 恢复最终
  本地签名 0.1.2，保留应用数据并恢复已登录总览；移除 tcp:9223 转发。
  最终进程没有暴露 ArkWeb 调试 socket。未重复进行登录、课表和成绩完整业务验收。

最终 unsigned HAP 为 5,487,831 字节，SHA-256：
`65c54c8c9390929be8e1e5362ae7d199d5290c3a9541274c849614e4b231cbe7`。
手机恢复的本地 signed HAP 为 5,525,417 字节，SHA-256：
`8de30f60cf0b95062d1ecc8fad901161099138546b7b3c102ab03c43dc51e0d3`。
个人签名包、系统信息快照、设备截图与日志只保存在忽略目录，不公开上传。
发布附件的对应源码与 SOURCE_COMMIT.txt 以本版标签为准。

### 0.1.2 公开发布补记

实现提交为 dd02a1b6a495e16d6f72747c86276fd1fe302d17，已推送 main 与 codex/harmonyos7-port。
hmos-v0.1.2 标签固定对应此提交，后续文档不移动标签。GitHub Actions 47341198853
质量检查与 Harmony Web 构建通过。公开预发布的五个附件经服务器 SHA-256 和下载字节
逐项核对通过；匿名访问更新清单、下载公开 HAP 并校验长度/哈希通过。
harmony-updates 清单提交为 030a1a8f501679cabcd517e2df7036916ee93ec5，版本为 0.1.2/code3。
源码归档含 GPL 及构建模板，不含本机签名配置、个人证书、设备快照或截图。
本次发布后未再次进行手机更新下载/保存流程验收；该流程的此前真机结果见 0.1.1 记录。

## 0.1.3 / versionCode 4 上游同步

2026-12-05，Web 基础升级至 0.15.0-canary.12。同步选定的上游 8 个提交，
截止 ba4fd7a3e8def812895c4b22dd80f7d91f70a0fa；没有继续合入其后的 main 提交。

- 同步自研插件微内核、按需激活页面与启动动画；公共 npm 包契约升级到 0.2.0。
  保留鸿蒙平台识别、原生网络、加密存储、硬件返回、插件平台/能力校验和下载边界。
- 配置校验统一使用 draft-07 解释器，保持禁止 eval 的 CSP；配置与声明不变异。
  保留本地引用、tuple、allOf、if/then/else，补齐上游 anyOf/oneOf 默认值语义。
  单测覆盖分支引用校验、声明不可变与有歧义 oneOf 拒绝。
- 学校 CAS 出口 IP 冻结归类为限流，避免误判为登录过期。正常退出和真正的会话失效
  仍按上游流程处理；异常响应、启动时序由回归测试覆盖，未在学校服务端主动制造 IP 冻结。
- 全量 Vitest **593/593**、桥接/原生契约 **13/13**、应用和 packages 类型、
  48 包架构、只读格式检查通过。ESLint 0 错误，保留插件管理页既有 1 项警告。
- Web 静态导出、API 26 ArkTS 编译、HAP 打包和 84 份 Web 资源逐字节检查通过。
  本地调试签名经官方 SDK 工具验证。保留可选系统能力等 ArkTS 编译警告。
  本次没有修改 Android 原生代码，未重复执行 Android Gradle 验证。
- Chromium 模拟桥的离线启动、首次引导、登录页恢复、更新下载/保存、鸣谢与 Debug
  搜索/刷新回归通过；插件管理页直接启动及刷新、真实 ZIP 导入/执行/重载均通过。
  手机/桌面浅色深色截图及启动动画退出后的插件页面已检查，无页面异常或横向溢出。
- 真机 hdc 覆盖安装成功，系统 bundle 信息确认 **0.1.3/code4**。本轮设备处于锁屏，
  系统拒绝启动，尚未完成本版真实账号登录、课表/成绩、冷启动会话恢复复测。
  已覆盖恢复最终普通签名包，保留应用数据；临时 ArkWeb 调试包没有作为最终安装保留，
  本轮没有建立调试端口转发。既有业务真机结果不能替代本版验收。

最终 unsigned HAP 为 5,474,682 字节，SHA-256：
`3abe4e1cabe58f0af779383530c0af3a018be50aba10207ba1912ec10a0a6334`。
手机安装的本地 signed HAP 为 5,510,407 字节，SHA-256：
`671b05d79dc3bcd699851c320beb9e1936e51bec81884be549ecdd7e0b36d923`。
离线鸣谢目录包含 425 个生产依赖版本，缺失许可证正文为 0。个人签名包、凭据、
设备快照和日志均保存在忽略目录；公开发布包保持 unsigned，提供完整对应源码和校验清单。

### 0.1.3 公开发布补记

2026-12-05，合并提交为 f45d442d0f812eae82842716856f6e8eb76bf7d3，已推送
main 和 codex/harmonyos7-port；hmos-v0.1.3 固定对应此提交。GitHub Actions
47423856760 的质量检查与 Harmony Web 构建通过。五个公开附件在草稿阶段经
服务器 SHA-256 与逐字节下载核对后公开发布，源码归档检查含 1,326 个条目，
未发现签名凭据、设备资料或本地产物。标签自动源码发布 workflow 已恢复 active。

harmony-updates 清单提交为 ffac449e953b78bed83e75212cbe313184fc944b，版本为
0.1.3/code4，指向上述确切源码提交与 HAP。匿名读取公开清单、下载公开 HAP，
并核对长度和 SHA-256 均通过。本版的真实手机启动与业务复测仍受前述锁屏限制，
没有将匿名电脑下载结果作为手机端更新下载/保存的验收。
## 0.1.4 / versionCode 5 上游同步

2026-12-05，Web 升级至 0.15.0-canary.14。仅同步 ba4fd7a 之后选定的 5 个
上游提交，截止 692e270f95f1a78444cdf1877a806b005811701d。

- 同步系统语言自动选择、手动语言偏好持久化及英文外观设置的窄屏布局修复。
  SDK 新增 PluginLocalePreference 及语言偏好接口，全部内置消费者同步更新。
- 移除 Capgo，合入上游 Android 原生 OTA 和资源优化；Harmony 的组合仅声明
  files/webview/haptics 三项现有原生能力，不声明 native.ota。
  更新服务直接调用也会在桥接前拒绝 OTA、APK、重启应用更新和恢复内置资源操作。
  鸿蒙更新继续为手动检查、自动下载及校验 HAP、保存文件，不调用安装器。
- 保留本仓库既有 .github/workflows/release.yml 的 Android ZIP 步骤；本次不采用
  上游该步骤的 PWA 排除调整。鸿蒙附件使用 harmony/prepare-release.mjs 独立打包。
- 全量 Vitest **596/596**、桥接/原生契约 **13/13**、应用和 packages 类型、
  48 包架构、只读格式检查通过。ESLint 0 错误，保留插件管理页既有 1 项警告。
- Web 静态导出、API 26 ArkTS 编译、HAP 打包和 83 份 Web 资源逐字节检查通过。
  本地签名经官方 SDK 工具验证；编译/目标 SDK 为 26.0.1，最低 SDK 为 6.1.0(23)，
  鸿蒙桥协议仍为 1。可选系统能力等既有 ArkTS 编译警告仍存在。
- Chromium 模拟桥验证离线启动、首次引导、登录页重载、HAP 下载/保存、鸣谢、
  Debug、真实 ZIP 导入/执行/重载和插件管理页直接进入/刷新，均通过。
  英文手动选择重载保持、Auto 跟随语言变化及手动覆盖通过；360/412/1366 宽度
  浅色/深色英文外观布局没有横向溢出，截图已检查，没有页面异常或 OTA 桥接调用。
- KLE-AL00U / HarmonyOS 7.0.0.111 / API 26.0.0：覆盖安装确认 **0.1.4/code5**。
  已有账号恢复、课表和成绩查询及真实触摸下拉刷新通过；强制结束后冷启动恢复总览，
  无需重新输入账号。未重新输入凭据或验收新的登录/二次认证，也未制造 CAS IP 冻结。
- 真机英文设置及重载保持、Auto 恢复系统中文、英文外观布局、插件管理页直接进入/
  重载、Debug 版本与 appDebug false、离线鸣谢均通过，无页面异常。
  手机系统语言保持中文；系统语言变化的自动响应由浏览器与单元测试覆盖。
  发布前原生检查旧公开清单正常；未将此结果当作本版发布后的下载/保存验收。
- 隔离副本曾临时打开 ArkWeb 调试。验收后覆盖恢复最终普通签名包，保留应用数据，
  重新启动显示已登录总览；移除 tcp:9223 转发，确认最终进程没有 ArkWeb 调试 socket。
- Android 的 verifyNativeComposition/testDebugUnitTest 已尝试，但 Gradle 8.14.4
  分发下载在 10 秒后网络超时，任务未实际执行，不能声称 Android 检查通过。
  本版公开产物为 Harmony HAP，此环境限制不作为 Harmony 验收通过的证据。

最终 unsigned HAP 为 5,342,497 字节，SHA-256：
`c51f796d40d8b87fac4dc08c35c04a07367ed5a369981b40cfe61cfaee21a6f5`。
手机恢复的本地 signed HAP 为 5,379,239 字节，SHA-256：
`16454f9df210ccb756db3409260aa77bbca544ebde460adeae8c694312e84619`。
离线鸣谢目录含 424 个生产依赖版本，缺失许可证正文为 0。
个人签名包、凭据、设备截图、系统快照及日志仅保存在忽略目录，不公开上传。
公开附件提供 unsigned HAP、完整 GPL 对应源码和校验文件。
### 0.1.4 公开发布补记

2026-12-05，合并提交为 e4e5e4768add420d296e96c8f88d9fcfb861a3e4，已推送
main 与 codex/harmonyos7-port；hmos-v0.1.4 固定对应此提交，不随后续文档移动。
GitHub Actions 47501181604 的质量检查与 Harmony Web 构建通过。

五个附件在草稿阶段逐项核对服务器 SHA-256、大小及下载字节后公开为预发布版。
源码归档包含 1,334 个条目，未发现本机签名配置、个人证书、设备信息、截图或构建产物。
标签自动源码发布 workflow 已恢复 active。

harmony-updates 清单提交为 5c3f3aed20a6707550cc0830c965a2fe285e84bc，版本为
0.1.4/code5，固定指向上述源码与 unsigned HAP。匿名访问公开清单、下载公开 HAP，
核对 5,342,497 字节及 SHA-256 均通过。GitHub 附件直连下载曾超时，使用电脑已配置
的本地代理后完成下载核对；没有改动应用代理设置或用户网络配置。
本次发布后未重新验收手机端 HAP 下载/保存；该流程的历史真机结果见 0.1.1。
## 0.1.5 / versionCode 6 上游同步

2026-12-05，Web 升级至 0.15.0-canary.16。固定同步 692e270 之后的 10 个上游提交，
截止 258cfbd73e6590a08098e45968506f7c5c9e0bd5，不继续合入之后的 main。

- 同步 SDK 0.3.0、Capacitor 9、Android 构建升级及 Web 依赖更新。
  NativeCompanionService/invokeCapability 保留鸿蒙桥分发，全部内置消费者同步。
  Android 改用 native.secure-storage@1；鸿蒙继续通过原有 secure 桥调用 HUKS，
  加密文件、密钥和会话命名空间不变，不声明尚未实现的能力，也不降级明文存储。
- Web 使用经官方 SHA-256 核对的 Node 26.14.0，CI 配置同步 Node 26。
  ArkTS 保持 DevEco 配套 Node/JBR；Android、鸿蒙和 Web 版本仍独立管理。
- 新增统一 Windows 缓存入口，构建、DevEco 启动及签名脚本先加载环境。
  本轮 TEMP/TMP、npm、pnpm store、Gradle、Hvigor、OHPM、Playwright、Java
  及工具链下载均在 E:/CodexCache，原生/网页构建输出仍在 E 盘工作区。
  记录 17 项有效路径及 Node/Java 临时目录；C 盘缓存根目录在创建文件前被拒绝。
  Chromium 重新安装到 E 盘，测试不再默认使用 C 盘浏览器。
- 冻结依赖安装、全量 Vitest **598/598**、桥接/原生契约 **13/13**、应用和
  packages 类型、48 包架构、只读格式检查通过。ESLint 0 错误，保留插件管理页
  既有 1 项 useEffect 警告。ESLint 9 暂与上游保持一致，后续随 Next 配置支持升级。
- Web 静态导出、API 26 ArkTS 编译、HAP 打包与 86 份 Web 资源逐字节检查通过，
  本地签名经官方 SDK 工具验证。编译/目标 SDK 26.0.1、最低 SDK 6.1.0(23)、
  鸿蒙桥协议 1 不变；可选系统能力等既有 ArkTS 编译警告仍存在。
- Chromium 模拟桥验证离线启动、首次引导、登录页重载、HAP 下载/保存、鸣谢、
  Debug、真实 ZIP 导入/执行/重载及插件管理页直接进入/刷新，均通过。
  语言自动选择与手动偏好、360/412/1366 宽度浅色/深色布局通过，无页面异常或
  Android OTA 桥调用；本版截图已检查。模拟原生传输不等于真机下载验收。
- Android Gradle 9.8.2 已成功下载至 E 盘。首次检查遇到上游生成模块路径与
  本地 lockfile-dir 安装布局不同；用本地忽略的 init script 映射至实际模块后，
  配置停在缺少 JDK 21 toolchain，verifyNativeComposition/testDebugUnitTest
  未执行成功。没有降低编译要求或修改上游 Android 源码绕过此限制。
- 按用户要求保留手机上的 0.1.4，供发布后手动检查更新、下载和保存 HAP。
  本轮未覆盖安装、未开启 ArkWeb 调试，也未将 0.1.4 的登录、课表、成绩和冷启动
  结果当作 0.1.5 的真机验收。新版本安装及业务恢复等待用户手动更新后验证。

最终 unsigned HAP 为 5,358,529 字节，SHA-256：
`3908d5cbe9dbaa69dee2ac38a658c6913b24c0b4acdaf9563bfc3b5c9243c781`。
本机 signed HAP 为 5,395,961 字节，SHA-256：
`95e68d507dd195244076645a2ee73e5ae257e2347560b97e9528a26410da8939`。
离线鸣谢目录含 422 个生产依赖版本，缺失许可证正文为 0。
个人签名包、凭据、截图、报告和本机路径配置不公开上传。

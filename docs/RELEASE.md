# 发布流程与版本规范

## 版本号

- **Web 版本**（`package.json`）：SemVer，按预发布标识自动映射更新通道（客户端层级包含：`stable < beta < canary`）：
  - `stable`（稳定版）：无预发布后缀，如 `0.16.0`
  - `beta`（预览版）：`-beta.*` / `-rc.*`，如 `0.16.0-beta.1`、`0.16.0-rc.1`
  - `canary`（金丝雀）：`-alpha.*` / `-canary.*` 等其他预发布后缀，如 `0.16.0-canary.1`、`0.16.0-alpha.1`
- **APK versionName**（`android/app/build.gradle`）：独立 SemVer，如 `1.6.0`。
- **APK versionCode**：`major*1000000 + minor*10000 + patch*100 + stageCode`
  - stable：`99`
  - alpha N：`1..19`
  - beta N：`20 + N`（`21..49`）
  - rc N：`50 + N`（`51..98`）

## 更新说明模板

```markdown
## 更新说明

### 破坏性变更

- **旧写法 → 新写法**（`minAppVersion: >= v0.x.y`）：说明变更的公共接口或推荐替代能力，方便社区插件按 `minAppVersion` 跟进

### 新功能

- **标题加粗**：描述功能是什么、用户如何使用

### Bug 修复

- **标题加粗**：详细描述问题原因和修复方案

### 改进

- **标题加粗**：描述改动了什么、带来了什么好处

**Full Changelog**: https://github.com/Youwenqwq/orahako/compare/v{PREV}...v{CURR}
```

- 分类顺序固定为：破坏性变更 → 新功能 → Bug 修复 → 改进；没有内容时省略该分类。
- 面向终端用户与 OTA 更新弹窗撰写，语言简洁：功能与改进写清用户可见行为；Bug 修复用通俗语言写清问题因果与修复效果即可，避免堆砌内部函数名、Cookie 名、字段名等实现细节（代码级差异通过 `Full Changelog` 查看；仅在 `破坏性变更` 中点明需要插件作者跟进的公共接口）。
- 末尾保留 `**Full Changelog**` 链接。

## 发布步骤

1. 按需更新独立管理的版本号：Web 版本修改 `package.json`；只有 Android 壳自身发生变化时，才修改 `android/app/build.gradle` 的 `versionName` / `versionCode`。双方版本互不联动，发布 Web 或 OTA 不要机械递增 Android 壳版本。无论双方是否有更新，Release Actions 都按当前 tag 全量构建 Web 与 APK 产物。
2. 运行 `pnpm run typecheck`。
3. 运行 `./scripts/release.sh`：预检（stable 必须来自 `main`、工作区干净、提交已推送、tag 不存在）→ 创建草稿 → 编辑 notes → 发布。
4. 用 `gh run watch` 等待 `.github/workflows/release.yml` 完成。
5. 用 `gh release view` 确认 `dist.zip` 与 `app-release-*.apk` 已上传，且 `/api/version` 已同步最新通道元数据。
6. 发布后修改 notes 时，重新运行 `release.yml` 以同步 `/api/version`；草稿阶段的编辑不会触发构建。

GitHub Release 始终保存不可变构建产物（`dist.zip`、`app-release-*.apk`）作为权威归档；当配置了与 `plugin-registry` 同名的 Cloudflare R2 凭证（`R2_ENDPOINT`、`R2_BUCKET`、`R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY`，公开域名由 `vars.DISTRIBUTION_BASE_URL` 控制，默认 `https://orahako-cdn.uwen.me`）时，`release.yml` 会将产物同步上传至 `releases/<channel>/<tag>/`（不可变长缓存），并在 `/api/version` 切换完成后自动清理同通道更早的旧版本（每个通道保留最近 2 个 tag）；未配置 R2 凭证时自动回退至 GitHub Release 下载地址。

OTA 更新清单由 EdgeOne `/api/version`（`STATS_KV` 按 `stable` / `beta` / `canary` 通道独立存储，写入由 `RELEASE_TOKEN` 鉴权）实时合成，与 `scripts/deploy-website.sh` 静态部署解耦。

## 产物校验和

`/api/version` 中的每个通道条目必须同时携带两个 SHA-256（小写十六进制）：

- `webChecksum`：`dist.zip` 的 SHA-256，客户端传给 `native.ota@1` 的 `download` 方法校验。
- `apkChecksum`：签名 APK 的 SHA-256，原生 `native.files.downloadApk` 下载完成后校验，不匹配会删除文件并拒绝安装。

两者由 `release.yml` 在 APK 签名完成后计算，随 `sync-version` 写入通道元数据；Edge Function 对缺失、格式错误或与下载 URL 不成对的校验和直接返回 `400`。不要手工构造 manifest，否则会 fail-closed。

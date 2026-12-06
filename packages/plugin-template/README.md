# 插件模板

复制本目录，修改 `manifest.json` 后实现 `src/index.tsx`。打包后可在应用「我的 → 插件 → 安装 ZIP」侧载。

```bash
# 独立插件仓库
pnpm add -D @orahako/sdk @orahako/ui-primitives @orahako/cli
pnpm exec orahako pack <你的插件目录>

# 宿主仓库根目录
pnpm plugin pack <你的插件目录>
```

插件组件可直接使用 Tailwind 工具类（打包器会自动编译为 `dist/tailwind.css` 并映射宿主主题 Token），自定义 CSS 可通过 `import "./style.css"` 引入；无需自行配置 Tailwind 构建。公共 API 见 [SDK 指南](../core/sdk/README.md)。

插件自身的 Web/DOM 逻辑（在 `ctx.effect` 中清理）、端能力降级以及插件间通过 `provides`/`Slot` 互扩均可自主实现；若确实受限于宿主公开能力，请直接提交 [能力扩展 Issue](https://github.com/Youwenqwq/orahako/issues/new?template=plugin-capability-request.yml)，不要去耦合或探测宿主内部实现。

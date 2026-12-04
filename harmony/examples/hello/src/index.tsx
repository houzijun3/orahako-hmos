import { defineDictionary, definePlugin, PLUGIN_API_VERSION } from "@orahako/sdk"

const dictionary = defineDictionary({
  zh: { title: "Harmony 插件已加载" },
  en: { title: "Harmony plugin loaded" },
})

export default definePlugin({
  manifest: {
    id: "org.example.harmony-hello",
    name: "Harmony 插件验证",
    version: "1.0.0",
    apiVersion: PLUGIN_API_VERSION,
    kind: "feature",
    entry: "dist/index.js",
    platforms: ["harmony"],
    inject: ["ui"],
    providerIndependent: true,
  },
  inject: ["ui"] as const,
  apply(ctx) {
    ctx.ui.registerPage(
      { id: "index", route: "harmony-hello", requiresProvider: false, dictionary },
      ({ t }) => <p>{t("title")}</p>
    )
  },
})

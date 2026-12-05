import {
  definePlugin,
  PLUGIN_API_VERSION,
  resolveContributionText,
  type ObservableSource,
  type PluginHostPreferenceSnapshot,
  type PluginLocale,
  type PluginLocalePreference,
  type PluginManifest,
  type PluginSettingsCategory,
} from "@orahako/sdk"
import "./slots-declare"
import { settingsDictionary } from "./dictionary"
import { HapticsDebugPanel } from "./haptics-debug-panel"
import { HapticsSettingsSection } from "./haptics-settings"
import { UserAgentDebugPanel } from "./debug-panel"
import { CategoryPage, categoryPageChildren } from "./pages/category-page"
import { SettingsPage, settingsPageChildren } from "./pages/settings-page"
import {
  applyCustomUserAgentHeader,
  normalizeCustomUserAgent,
  resolveEffectiveUserAgent,
  settingsStore,
  type SettingsStoreState,
} from "./store"

export {
  applyCustomUserAgentHeader,
  normalizeCustomUserAgent,
  resolveEffectiveUserAgent,
  settingsDictionary,
  settingsStore,
  type SettingsStoreState,
}

const EMPTY_PREFERENCE_SNAPSHOT: PluginHostPreferenceSnapshot = {}

const STATIC_PREFERENCE_SOURCE: ObservableSource<PluginHostPreferenceSnapshot> = {
  getSnapshot: () => EMPTY_PREFERENCE_SNAPSHOT,
  subscribe: () => () => {},
}

export const SETTINGS_PLUGIN_ID = "orahako.settings"

export const manifest: PluginManifest = {
  id: SETTINGS_PLUGIN_ID,
  name: "设置",
  version: "1.0.0",
  apiVersion: PLUGIN_API_VERSION,
  kind: "feature",
  entry: "index.js",
  providerIndependent: true,
  required: true,
  inject: ["ui", "slots", "settings", "router", "i18n", "storage", "http"],
}

function readDefaultBrowserUserAgent(): string {
  return typeof navigator !== "undefined" ? navigator.userAgent : ""
}

export const uiSettingsPlugin = definePlugin({
  manifest,
  inject: ["ui", "slots", "settings", "router", "i18n", "storage", "http"] as const,
  optionalInject: ["packageRuntime", "native", "haptics"] as const,
  apply(ctx) {
    const store = settingsStore.create(ctx.storage)
    ctx.effect(() => () => {
      store.dispose()
    })

    ctx.on("http/request", (request) =>
      applyCustomUserAgentHeader(request, store.source.getSnapshot())
    )

    const resolveCategoryTitle = (category: PluginSettingsCategory, locale: PluginLocale): string =>
      resolveContributionText({
        dictionary: category.dictionary,
        key: category.titleKey,
        literal: category.title ?? category.id,
        locale,
        pluginId: category.pluginId,
        i18n: ctx.i18n,
      })

    const resolveCategoryDescription = (
      category: PluginSettingsCategory,
      locale: PluginLocale
    ): string =>
      resolveContributionText({
        dictionary: category.dictionary,
        key: category.descriptionKey,
        literal: category.description,
        locale,
        pluginId: category.pluginId,
        i18n: ctx.i18n,
      })

    ctx.ui.registerPage(
      {
        id: "settings",
        route: "settings",
        title: "设置",
        titleKey: "title",
        requiresProvider: false,
        parent: "me",
        dictionary: settingsDictionary,
        children: settingsPageChildren,
        inject: () => ({
          hooks: {
            categories: ctx.settings.state,
            preference: ctx.packageRuntime?.preferenceState ?? STATIC_PREFERENCE_SOURCE,
            localePreference: ctx.i18n.localePreference,
          },
          setLocalePreference: (preference: PluginLocalePreference) => {
            ctx.i18n.setLocalePreference(preference)
          },
          categoryHref: (categoryId: string) =>
            ctx.router.href({ route: "settings-category", params: { category: categoryId } }),
          navigateToCategory: (categoryId: string) => {
            ctx.router.push({ route: "settings-category", params: { category: categoryId } })
          },
          aboutHref: ctx.router.href({ route: "about" }),
          navigateToAbout: () => {
            ctx.router.push({ route: "about" })
          },
          resolveCategoryTitle,
          resolveCategoryDescription,
          getStartupPage: () =>
            ctx.packageRuntime?.preferenceState?.getSnapshot().startupPage ??
            ctx.packageRuntime?.getStartupPage?.() ??
            ctx.packageRuntime?.defaultLanding?.(),
          setStartupPage: (route: string | undefined) => {
            ctx.packageRuntime?.setStartupPage?.(route)
          },
        }),
      },
      SettingsPage
    )

    ctx.ui.registerPage(
      {
        id: "category",
        route: "settings-category",
        title: "插件设置",
        titleKey: "sectionPluginSettings",
        requiresProvider: false,
        parent: "settings",
        dictionary: settingsDictionary,
        children: categoryPageChildren,
        inject: () => ({
          hooks: {
            location: ctx.router.current,
            categories: ctx.settings.state,
          },
          settingsHref: ctx.router.href({ route: "settings" }),
          navigateToSettings: () => {
            ctx.router.push({ route: "settings" })
          },
          resolveCategoryTitle,
          resolveCategoryDescription,
        }),
      },
      CategoryPage
    )

    ctx.slots.inject("debug.panels", () =>
      ctx.slots.register(
        {
          id: "settings-user-agent-debug",
          slot: "debug.panels",
          order: 20,
          dictionary: settingsDictionary,
          store,
          inject: () => ({
            getDefaultUserAgent: readDefaultBrowserUserAgent,
          }),
        },
        UserAgentDebugPanel
      )
    )

    const haptics = ctx.haptics
    if (ctx.native?.isNative === true && haptics) {
      ctx.slots.inject("settings.general", () =>
        ctx.slots.register(
          {
            id: "settings-haptics",
            slot: "settings.general",
            order: 5,
            dictionary: settingsDictionary,
            inject: () => ({
              hooks: { enabled: haptics.enabled },
              setEnabled: haptics.setEnabled,
              perform: haptics.perform,
              getCapabilities: haptics.getCapabilities,
            }),
          },
          HapticsSettingsSection
        )
      )

      ctx.slots.inject("debug.panels", () =>
        ctx.slots.register(
          {
            id: "settings-haptics-debug",
            slot: "debug.panels",
            order: 30,
            dictionary: settingsDictionary,
            inject: () => ({
              hooks: { enabled: haptics.enabled },
              perform: haptics.perform,
              getCapabilities: haptics.getCapabilities,
            }),
          },
          HapticsDebugPanel
        )
      )
    }
  },
})

export const settingsPlugin = uiSettingsPlugin
export default uiSettingsPlugin

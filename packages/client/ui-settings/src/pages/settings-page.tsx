import { ChevronRight, Globe, Info, LayoutDashboard } from "lucide-react"
import {
  GroupedList,
  GroupedListIcon,
  handleSpaClick,
  SettingsSection,
  ToggleGroup,
  ToggleGroupItem,
} from "@orahako/ui-primitives"
import type {
  DerivedComponentProps,
  ObservableSource,
  PluginHostPreferenceSnapshot,
  PluginLocale,
  PluginLocalePreference,
  PluginSettingsCategory,
  SlotComponent,
} from "@orahako/sdk"
import "../slots-declare"
import type { SettingsDictionary } from "../dictionary"

export const settingsPageChildren = {
  "settings.appearance": { kind: "list" },
  "settings.startupOptions": { kind: "list" },
  "settings.general": { kind: "list" },
  "settings.account": { kind: "list" },
} as const

export interface SettingsPageInject {
  readonly hooks: {
    readonly categories: ObservableSource<readonly PluginSettingsCategory[]>
    readonly preference: ObservableSource<PluginHostPreferenceSnapshot>
    readonly localePreference: ObservableSource<PluginLocalePreference>
  }
  readonly setLocalePreference: (preference: PluginLocalePreference) => void
  readonly categoryHref: (categoryId: string) => string
  readonly navigateToCategory: (categoryId: string) => void
  readonly aboutHref: string
  readonly navigateToAbout: () => void
  readonly resolveCategoryTitle: (category: PluginSettingsCategory, locale: PluginLocale) => string
  readonly resolveCategoryDescription: (
    category: PluginSettingsCategory,
    locale: PluginLocale
  ) => string
  readonly getStartupPage: () => string | undefined
  readonly setStartupPage: (route: string | undefined) => void
}

export type SettingsPageProps = DerivedComponentProps<
  Record<string, never>,
  SettingsDictionary,
  typeof settingsPageChildren,
  undefined,
  SettingsPageInject
>

export const SettingsPage: SlotComponent<SettingsPageProps> = (props) => {
  const { t, locale, renderSlot } = props
  const categories = props.useCategories()
  const preference = props.usePreference()
  const localePreference = props.useLocalePreference()
  const startupPage = preference.startupPage ?? props.getStartupPage() ?? ""

  const startupOptionsNode = renderSlot("settings.startupOptions")
  const appearanceNode = renderSlot("settings.appearance")
  const generalNode = renderSlot("settings.general")
  const accountNode = renderSlot("settings.account")

  return (
    <div className="flex flex-col gap-5 md:gap-6" data-page="settings">
      <h1 className="hidden text-lg font-semibold md:block">{t("title")}</h1>

      <SettingsSection title={t("sectionPreferences")}>
        <GroupedList inset="edge" contentClassName="px-4 py-1">
          {startupOptionsNode !== null && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
              <GroupedListIcon>
                <LayoutDashboard className="size-4" />
              </GroupedListIcon>
              <span className="min-w-0 flex-1 text-[15px] md:text-sm">{t("startupPage")}</span>
              <ToggleGroup
                type="single"
                value={startupPage}
                onValueChange={(value) => {
                  if (!value) return
                  props.setStartupPage(value)
                }}
                variant="outline"
                size="sm"
                className="shrink-0"
              >
                {startupOptionsNode}
              </ToggleGroup>
            </div>
          )}

          {appearanceNode}

          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
            <GroupedListIcon>
              <Globe className="size-4" />
            </GroupedListIcon>
            <span className="min-w-0 flex-1 text-[15px] md:text-sm">{t("language")}</span>
            <ToggleGroup
              type="single"
              value={localePreference}
              onValueChange={(value) => {
                if (value === "zh" || value === "en" || value === "system") {
                  props.setLocalePreference(value)
                }
              }}
              variant="outline"
              size="sm"
              className="shrink-0"
            >
              <ToggleGroupItem value="zh" className="px-2.5 text-xs">
                {t("languageZh")}
              </ToggleGroupItem>
              <ToggleGroupItem value="en" className="px-2.5 text-xs">
                {t("languageEn")}
              </ToggleGroupItem>
              <ToggleGroupItem value="system" className="px-2.5 text-xs">
                {t("languageSystem")}
              </ToggleGroupItem>
            </ToggleGroup>
          </div>

          {generalNode}
        </GroupedList>
      </SettingsSection>

      {categories.length > 0 && (
        <SettingsSection title={t("sectionPluginSettings")}>
          <GroupedList inset="icon">
            {categories.map((category) => {
              const Icon = category.icon
              const href = props.categoryHref(category.id)
              const title = props.resolveCategoryTitle(category, locale)
              const description = props.resolveCategoryDescription(category, locale)
              return (
                <a
                  key={`${category.pluginId}:${category.id}`}
                  href={href}
                  data-category-id={category.id}
                  onClick={(event) =>
                    handleSpaClick(event, () => props.navigateToCategory(category.id))
                  }
                  className="group flex items-center gap-3 px-4 py-3 transition-colors active:bg-muted/60"
                >
                  <GroupedListIcon className="transition-colors group-hover:bg-primary/10 group-hover:text-primary">
                    <Icon className="size-4" />
                  </GroupedListIcon>
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="text-[15px] font-medium md:text-sm">{title}</span>
                    {description && (
                      <span className="truncate text-xs text-muted-foreground">{description}</span>
                    )}
                  </div>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground/70 transition-transform group-hover:translate-x-0.5" />
                </a>
              )
            })}
          </GroupedList>
        </SettingsSection>
      )}

      {accountNode !== null && (
        <SettingsSection title={t("sectionAccount")}>
          <GroupedList inset="edge" contentClassName="px-4 py-1">
            {accountNode}
          </GroupedList>
        </SettingsSection>
      )}

      <SettingsSection title={t("sectionAbout")}>
        <GroupedList inset="icon">
          <a
            href={props.aboutHref}
            onClick={(event) => handleSpaClick(event, props.navigateToAbout)}
            className="flex items-center gap-3 px-4 py-3 transition-colors active:bg-muted/60"
          >
            <GroupedListIcon>
              <Info className="size-4" />
            </GroupedListIcon>
            <span className="flex-1 text-[15px] md:text-sm">{t("about")}</span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground/70" />
          </a>
        </GroupedList>
      </SettingsSection>
    </div>
  )
}

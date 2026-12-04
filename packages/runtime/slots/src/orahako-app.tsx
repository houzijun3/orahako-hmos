import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import {
  parseRouteLocation,
  pluginPageHref,
  type AppComposition,
  type AppearanceSnapshot,
  type HapticEffect,
  type ObservableSource,
  type PluginAppearanceService,
  type PluginHapticsService,
  type PluginHostPreferenceSnapshot,
  type PluginI18nRegistryService,
  type PluginLocale,
  type PluginNavigationService,
  type PluginPageContribution,
  type PluginRouterService,
  type PluginShellContribution,
  type PluginSlotRegistryService,
  type PluginSlotRegistrySnapshot,
  type PluginUIRegistryService,
  type PluginUIServiceSnapshot,
  type RenderPageOptions,
  type RouteLocation,
} from "@orahako/sdk"
import { KernelRecovery, PageStatusView } from "./recovery-views"
import { ContributionOutlet, ShellErrorBoundary, useObservable } from "./renderer"

const NOOP_SUBSCRIBE = () => () => {}

const STATIC_EMPTY_SLOTS: PluginSlotRegistrySnapshot = {
  declarations: [],
  contributions: [],
}

const STATIC_EMPTY_SLOTS_SOURCE: ObservableSource<PluginSlotRegistrySnapshot> = {
  getSnapshot: () => STATIC_EMPTY_SLOTS,
  subscribe: NOOP_SUBSCRIBE,
}

const STATIC_EMPTY_UI: PluginUIServiceSnapshot = {
  pages: [],
  navigation: [],
  themes: [],
  shells: [],
}

const STATIC_EMPTY_UI_SOURCE: ObservableSource<PluginUIServiceSnapshot> = {
  getSnapshot: () => STATIC_EMPTY_UI,
  subscribe: NOOP_SUBSCRIBE,
}

const STATIC_LOCALE_SOURCE: ObservableSource<PluginLocale> = {
  getSnapshot: () => "zh",
  subscribe: NOOP_SUBSCRIBE,
}

const STATIC_ZERO_SOURCE: ObservableSource<number> = {
  getSnapshot: () => 0,
  subscribe: NOOP_SUBSCRIBE,
}

const STATIC_EMPTY_ARRAY: readonly unknown[] = []

const STATIC_EMPTY_ARRAY_SOURCE: ObservableSource<readonly unknown[]> = {
  getSnapshot: () => STATIC_EMPTY_ARRAY,
  subscribe: NOOP_SUBSCRIBE,
}

const STATIC_EMPTY_PREFERENCE: PluginHostPreferenceSnapshot = {
  marketEnabled: false,
  customMarketUrl: "",
}

const STATIC_EMPTY_PREFERENCE_SOURCE: ObservableSource<PluginHostPreferenceSnapshot> = {
  getSnapshot: () => STATIC_EMPTY_PREFERENCE,
  subscribe: NOOP_SUBSCRIBE,
}

const STATIC_NULL_APPEARANCE_SOURCE: ObservableSource<AppearanceSnapshot | null> = {
  getSnapshot: () => null,
  subscribe: NOOP_SUBSCRIBE,
}

const ROOT_ROUTE_LOCATION: RouteLocation = parseRouteLocation("/")

const STATIC_ROOT_LOCATION_SOURCE: ObservableSource<RouteLocation> = {
  getSnapshot: () => ROOT_ROUTE_LOCATION,
  subscribe: NOOP_SUBSCRIBE,
}

const selectPullRefreshIndicator = (snapshot: AppearanceSnapshot | null) =>
  snapshot?.pullRefreshIndicator

const selectRootSlotSignature = (snapshot: PluginSlotRegistrySnapshot): string => {
  let sig = ""
  for (const c of snapshot.contributions) {
    if (c.slot === "root") {
      sig += `${c.pluginId}:${c.id}:${c.generation}:${c.priority ?? ""};`
    }
  }
  return sig
}

const selectActiveShell = (s: PluginHostPreferenceSnapshot) => s.activeShell
const selectActiveTheme = (s: PluginHostPreferenceSnapshot) => s.activeTheme
const selectStartupPage = (s: PluginHostPreferenceSnapshot) => s.startupPage

const EMPTY_OWNER: Record<string, never> = {}

function isObservableSource<T = unknown>(value: unknown): value is ObservableSource<T> {
  return (
    typeof value === "object" &&
    value !== null &&
    "getSnapshot" in value &&
    typeof value.getSnapshot === "function" &&
    "subscribe" in value &&
    typeof value.subscribe === "function"
  )
}

function isPluginRouterService(value: unknown): value is PluginRouterService {
  return (
    typeof value === "object" &&
    value !== null &&
    "current" in value &&
    isObservableSource(value.current) &&
    "replace" in value &&
    typeof value.replace === "function" &&
    "push" in value &&
    typeof value.push === "function"
  )
}

function isPluginNavigationService(value: unknown): value is PluginNavigationService {
  return (
    typeof value === "object" &&
    value !== null &&
    "state" in value &&
    isObservableSource(value.state) &&
    "resolve" in value &&
    typeof value.resolve === "function" &&
    "landing" in value &&
    typeof value.landing === "function"
  )
}

function isPluginHapticsService(value: unknown): value is PluginHapticsService {
  return (
    typeof value === "object" &&
    value !== null &&
    "perform" in value &&
    typeof value.perform === "function"
  )
}

function isPluginAppearanceService(value: unknown): value is PluginAppearanceService {
  return (
    typeof value === "object" &&
    value !== null &&
    "state" in value &&
    isObservableSource(value.state)
  )
}

function isStartingPluginState(entry: unknown): boolean {
  return (
    typeof entry === "object" && entry !== null && "status" in entry && entry.status === "starting"
  )
}

function shellQualifiedKey(shell: PluginShellContribution): string {
  return `${shell.pluginId}:${shell.id}`
}

function shellBoundaryKey(shell: PluginShellContribution): string {
  return `${shellQualifiedKey(shell)}:${shell.generation}`
}

export interface OrahakoHostPreferencesLike {
  readonly state?: ObservableSource<PluginHostPreferenceSnapshot>
  getActiveShell(): string | undefined
  setActiveShell(shellId: string | undefined): void
  getActiveTheme?(): string | undefined
  setActiveTheme?(themeId: string | undefined): void
  getStartupPage?(): string | undefined
}

export interface OrahakoHostLike {
  readonly composition: AppComposition
  readonly preferences?: OrahakoHostPreferencesLike
  readonly runtime?: {
    readonly state: ObservableSource<readonly unknown[]>
    readonly context?: {
      get(name: string): unknown
    }
  }
  readonly ui?: PluginUIRegistryService
  readonly slots?: PluginSlotRegistryService
  readonly i18n?: PluginI18nRegistryService
  readonly router?: PluginRouterService
  readonly navigation?: PluginNavigationService
  readonly appearance?: PluginAppearanceService
  readonly haptics?: PluginHapticsService
  readonly bootstrapError?: string
  activatePlugin?(id: string): Promise<void>
}

export interface OrahakoAppProps {
  readonly host: OrahakoHostLike
  readonly children?: ReactNode
  readonly activeShell?: string
  readonly onSelectShell?: (shellId: string | undefined) => void
}

export function OrahakoApp({
  host,
  children,
  activeShell: controlledShell,
  onSelectShell,
}: OrahakoAppProps): ReactNode {
  const runtimeStates = useObservable(host.runtime?.state ?? STATIC_EMPTY_ARRAY_SOURCE)

  const slots = host.slots
  const ui = host.ui
  const i18n = host.i18n

  const runtimeRouterCandidate = host.router ?? host.runtime?.context?.get("router")
  const router = isPluginRouterService(runtimeRouterCandidate) ? runtimeRouterCandidate : undefined

  const runtimeNavigationCandidate = host.navigation ?? host.runtime?.context?.get("navigation")
  const navigation = isPluginNavigationService(runtimeNavigationCandidate)
    ? runtimeNavigationCandidate
    : undefined

  const performHaptic = useMemo(() => {
    return (effect: HapticEffect): void => {
      const candidate = host.haptics ?? host.runtime?.context?.get("haptics")
      if (isPluginHapticsService(candidate)) candidate.perform(effect)
    }
  }, [host.haptics, host.runtime])

  const appearanceCandidate = host.appearance ?? host.runtime?.context?.get("appearance")
  const appearanceStateSource: ObservableSource<AppearanceSnapshot | null> =
    isPluginAppearanceService(appearanceCandidate)
      ? appearanceCandidate.state
      : STATIC_NULL_APPEARANCE_SOURCE
  const pullRefreshIndicator = useObservable(appearanceStateSource, selectPullRefreshIndicator)

  const rootSlotSignature = useObservable(
    slots ? slots.state : STATIC_EMPTY_SLOTS_SOURCE,
    selectRootSlotSignature
  )
  const uiSnapshot = useObservable(ui ? ui.state : STATIC_EMPTY_UI_SOURCE)
  const routeLocation = useObservable(router ? router.current : STATIC_ROOT_LOCATION_SOURCE)
  const navRevision = useObservable(navigation ? navigation.state : STATIC_ZERO_SOURCE)
  const locale = useObservable(i18n ? i18n.locale : STATIC_LOCALE_SOURCE)
  const i18nRevisionSource = useMemo<ObservableSource<number>>(
    () =>
      i18n
        ? {
            getSnapshot: i18n.getSnapshot,
            subscribe: i18n.subscribe,
          }
        : STATIC_ZERO_SOURCE,
    [i18n]
  )
  const i18nRevision = useObservable(i18nRevisionSource)
  void rootSlotSignature
  void navRevision
  void i18nRevision

  const preferences = host.preferences
  const preferenceState = preferences?.state
  const activeShellPref = useObservable(
    preferenceState ?? STATIC_EMPTY_PREFERENCE_SOURCE,
    selectActiveShell
  )
  const activeThemePref = useObservable(
    preferenceState ?? STATIC_EMPTY_PREFERENCE_SOURCE,
    selectActiveTheme
  )
  const startupPagePref = useObservable(
    preferenceState ?? STATIC_EMPTY_PREFERENCE_SOURCE,
    selectStartupPage
  )
  const preferenceSnapshot = useMemo(
    () => ({
      activeShell: activeShellPref,
      activeTheme: activeThemePref,
      startupPage: startupPagePref,
    }),
    [activeShellPref, activeThemePref, startupPagePref]
  )

  const [memoryShell, setMemoryShell] = useState<string | undefined>(() =>
    preferences?.getActiveShell()
  )

  const selectShell = useCallback(
    (shellId?: string) => {
      preferences?.setActiveShell(shellId)
      if (!preferenceState) setMemoryShell(shellId)
      onSelectShell?.(shellId)
    },
    [preferenceState, preferences, onSelectShell]
  )

  const preferredShellId =
    controlledShell !== undefined
      ? controlledShell
      : preferenceState
        ? preferenceSnapshot.activeShell
        : (preferences?.getActiveShell() ?? memoryShell)

  const defaultLanding =
    (preferenceState ? preferenceSnapshot.startupPage : preferences?.getStartupPage?.()) ??
    host.composition.defaults.landing ??
    ""

  const activePage = useMemo<PluginPageContribution | undefined>(() => {
    if (children !== undefined) return undefined
    void navRevision
    const pages = uiSnapshot.pages
    const lookupPage = (pluginId: string, pageId: string): PluginPageContribution | undefined =>
      ui?.findPage(pluginId, pageId) ??
      pages.find((candidate) => candidate.pluginId === pluginId && candidate.id === pageId)

    if (routeLocation.route) {
      if (navigation) {
        const target = navigation.resolve(routeLocation.route)
        return target ? lookupPage(target.pluginId, target.pageId) : undefined
      }
      return pages.find((candidate) => candidate.route === routeLocation.route)
    }

    if (routeLocation.pluginId) {
      const pageId = routeLocation.pageId ?? "index"
      if (navigation && !navigation.available(routeLocation.pluginId, pageId)) return undefined
      return lookupPage(routeLocation.pluginId, pageId)
    }

    if (navigation) {
      const target =
        (defaultLanding ? navigation.resolve(defaultLanding) : undefined) ?? navigation.primary()
      return target ? lookupPage(target.pluginId, target.pageId) : undefined
    }

    return undefined
  }, [
    children,
    defaultLanding,
    navRevision,
    navigation,
    routeLocation.pageId,
    routeLocation.pluginId,
    routeLocation.route,
    ui,
    uiSnapshot.pages,
  ])

  useEffect(() => {
    if (!activePage || !host.activatePlugin) return
    void host.activatePlugin(activePage.pluginId)
  }, [activePage, host])

  useEffect(() => {
    if (children !== undefined || !router) return

    if (routeLocation.route && activePage) {
      const canonicalHref = pluginPageHref(activePage.pluginId, activePage.id, routeLocation.params)
      const currentSnap = router.current.getSnapshot()
      if (parseRouteLocation(router.href(canonicalHref)).href !== currentSnap.href) {
        router.replace(canonicalHref)
      }
      return
    }

    if (!routeLocation.route && !routeLocation.pluginId && navigation) {
      const currentSnap = router.current.getSnapshot()
      if (currentSnap.route || currentSnap.pluginId) return
      const landingHref = navigation.landing(defaultLanding)
      if (!landingHref) return
      const nextParsed = parseRouteLocation(router.href(landingHref))
      if (nextParsed.href !== currentSnap.href) {
        router.replace(landingHref)
      }
    }
  }, [
    activePage,
    children,
    defaultLanding,
    navRevision,
    navigation,
    routeLocation.params,
    routeLocation.pluginId,
    routeLocation.route,
    router,
  ])

  const activeThemeEntry = useMemo(() => {
    const requestedTheme = preferenceState
      ? preferenceSnapshot.activeTheme
      : preferences?.getActiveTheme?.()
    if (!requestedTheme) return undefined
    const matched = uiSnapshot.themes.find(
      (item) => `${item.pluginId}:${item.id}` === requestedTheme || item.id === requestedTheme
    )
    return matched && matched.css.trim().length > 0 ? matched : undefined
  }, [preferenceSnapshot.activeTheme, preferenceState, preferences, uiSnapshot.themes])

  const themeElement = activeThemeEntry ? (
    <style data-plugin-theme={`${activeThemeEntry.pluginId}:${activeThemeEntry.id}`}>
      {activeThemeEntry.css}
    </style>
  ) : null

  const isRuntimeLoading =
    Boolean(host.runtime) &&
    (runtimeStates.length === 0 || runtimeStates.some((entry) => isStartingPluginState(entry)))

  const pageErrorFallback = useMemo(
    () => <PageStatusView kind="error" locale={locale} i18n={i18n} />,
    [i18n, locale]
  )

  const rootErrorFallback = useMemo(
    () => <KernelRecovery message={host.bootstrapError} />,
    [host.bootstrapError]
  )

  const handleShellFailure = useCallback(() => {
    if (preferredShellId) {
      selectShell(undefined)
    }
  }, [preferredShellId, selectShell])

  const renderPage = useCallback(
    (pluginId: string, pageId: string, options?: RenderPageOptions): ReactNode => {
      void navRevision
      if (host.activatePlugin) {
        queueMicrotask(() => {
          void host.activatePlugin?.(pluginId)
        })
      }
      const page =
        ui?.findPage(pluginId, pageId) ??
        uiSnapshot.pages.find(
          (candidate) => candidate.pluginId === pluginId && candidate.id === pageId
        )
      if (!page || (navigation && !navigation.available(pluginId, pageId))) {
        return (
          options?.fallback ?? (
            <PageStatusView
              kind={isRuntimeLoading ? "loading" : "unavailable"}
              locale={locale}
              i18n={i18n}
            />
          )
        )
      }
      return (
        <ContributionOutlet
          key={`${page.pluginId}:${page.id}:${page.generation}`}
          entry={page}
          owner={EMPTY_OWNER}
          slots={slots}
          i18n={i18n}
          performHaptic={performHaptic}
          pullRefreshIndicator={pullRefreshIndicator}
          errorFallback={options?.fallback ?? pageErrorFallback}
        />
      )
    },
    [
      host,
      i18n,
      isRuntimeLoading,
      locale,
      navRevision,
      navigation,
      pageErrorFallback,
      performHaptic,
      pullRefreshIndicator,
      slots,
      ui,
      uiSnapshot.pages,
    ]
  )

  const rootContributions = slots ? slots.select("root") : []
  const shells = uiSnapshot.shells
  const defaultShell =
    shells.find((item) => shellQualifiedKey(item) === host.composition.defaults.shell) ?? shells[0]
  const selectedShell = preferredShellId
    ? shells.find(
        (item) => shellQualifiedKey(item) === preferredShellId || item.id === preferredShellId
      )
    : undefined
  const activeShellEntry = selectedShell ?? defaultShell

  const effectiveForcedColorMode =
    rootContributions.length > 0
      ? (activeThemeEntry?.forcedColorMode ?? null)
      : (activeShellEntry?.forcedColorMode ??
        (activeShellEntry?.supportsThemes === true
          ? activeThemeEntry?.forcedColorMode
          : undefined) ??
        null)

  const appearanceService = isPluginAppearanceService(appearanceCandidate)
    ? appearanceCandidate
    : undefined

  useEffect(() => {
    appearanceService?.setForcedColorMode?.(effectiveForcedColorMode)
  }, [appearanceService, effectiveForcedColorMode])

  useEffect(() => {
    return () => {
      appearanceService?.setForcedColorMode?.(null)
    }
  }, [appearanceService])

  if (rootContributions.length > 0) {
    const rootEntry = rootContributions[0]!
    return (
      <Fragment>
        {themeElement}
        <ContributionOutlet
          key={`${rootEntry.pluginId}:${rootEntry.id}:${rootEntry.generation}`}
          entry={rootEntry}
          owner={EMPTY_OWNER}
          slots={slots}
          i18n={i18n}
          activePageKey={activePage ? `${activePage.pluginId}:${activePage.id}` : ""}
          errorFallback={rootErrorFallback}
        />
      </Fragment>
    )
  }

  if (!activeShellEntry) {
    return (
      <Fragment>
        {themeElement}
        <KernelRecovery message={host.bootstrapError} />
      </Fragment>
    )
  }

  const fallbackShell =
    selectedShell &&
    defaultShell &&
    shellQualifiedKey(selectedShell) !== shellQualifiedKey(defaultShell)
      ? defaultShell
      : undefined

  const resolvedChildren: ReactNode =
    children !== undefined ? (
      children
    ) : activePage ? (
      <ContributionOutlet
        key={`${activePage.pluginId}:${activePage.id}:${activePage.generation}`}
        entry={activePage}
        owner={EMPTY_OWNER}
        slots={slots}
        i18n={i18n}
        performHaptic={performHaptic}
        pullRefreshIndicator={pullRefreshIndicator}
        errorFallback={pageErrorFallback}
      />
    ) : (
      <PageStatusView
        kind={isRuntimeLoading ? "loading" : "unavailable"}
        locale={locale}
        i18n={i18n}
      />
    )

  return (
    <Fragment>
      {activeShellEntry.supportsThemes === true ? themeElement : null}
      <ShellErrorBoundary
        key={shellBoundaryKey(activeShellEntry)}
        shell={activeShellEntry}
        fallback={fallbackShell}
        slots={slots}
        i18n={i18n}
        selectShell={selectShell}
        renderPage={renderPage}
        activePageKey={activePage ? `${activePage.pluginId}:${activePage.id}` : ""}
        recoveryMessage={host.bootstrapError}
        onFailure={handleShellFailure}
      >
        {resolvedChildren}
      </ShellErrorBoundary>
    </Fragment>
  )
}

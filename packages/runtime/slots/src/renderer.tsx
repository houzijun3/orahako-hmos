import {
  Component,
  memo,
  useCallback,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react"
import {
  resolveDictionaryMessage,
  type ChildrenSpec,
  type DefinedDictionary,
  type DictionaryMessages,
  type HapticEffect,
  type ObservableSource,
  type PagePullRefresh,
  type PluginI18nRegistryService,
  type PluginLocale,
  type PluginShellContribution,
  type PluginSlotRegistryService,
  type PluginSlotRegistrySnapshot,
  type PullRefreshIndicatorConfig,
  type RenderPageOptions,
  type RenderSlotOptions,
  type SlotComponent,
  type SlotContribution,
  type SlotKind,
  type SlotName,
  type StoreInstance,
} from "@orahako/sdk"
import { PullRefreshSurface } from "./page-pull-refresh"
import { KernelRecovery } from "./recovery-views"

const SOURCE_HOOK_CACHE = new WeakMap<
  ObservableSource<never>,
  <R>(selector?: (value: never) => R) => R
>()

const EMPTY_SLOT_SNAPSHOT: PluginSlotRegistrySnapshot = {
  declarations: [],
  contributions: [],
}

const NOOP_UNSUBSCRIBE = () => {}
const NOOP_HAPTIC = (): void => {}
const NOOP_SUBSCRIBE = () => NOOP_UNSUBSCRIBE

const STATIC_EMPTY_SLOTS_SOURCE: ObservableSource<PluginSlotRegistrySnapshot> = {
  getSnapshot: () => EMPTY_SLOT_SNAPSHOT,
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

/**
 * Subscribes a React component to a framework-agnostic `ObservableSource`.
 * `UIRenderer` is the sole module in the system invoking `useSyncExternalStore`.
 */
export function useObservable<T>(source: ObservableSource<T>): T
export function useObservable<T, R>(source: ObservableSource<T>, selector: (value: T) => R): R
export function useObservable<T, R = T>(
  source: ObservableSource<T>,
  selector?: (value: T) => R
): T | R
export function useObservable<T, R = T>(
  source: ObservableSource<T>,
  selector?: (value: T) => R
): T | R {
  const cacheRef = useRef<{
    source: ObservableSource<T>
    initialized: boolean
    prevRaw: T
    prevSelected: R
    prevSelector: ((value: T) => R) | undefined
  } | null>(null)

  const getSelectedSnapshot = useCallback((): T | R => {
    const raw = source.getSnapshot()
    if (!selector) return raw
    let cache = cacheRef.current
    if (!cache || cache.source !== source) {
      cache = {
        source,
        initialized: false,
        prevRaw: raw,
        prevSelected: undefined as R,
        prevSelector: undefined,
      }
      cacheRef.current = cache
    }
    if (cache.initialized && Object.is(raw, cache.prevRaw) && cache.prevSelector === selector) {
      return cache.prevSelected
    }
    const selected = selector(raw)
    if (cache.initialized && Object.is(selected, cache.prevSelected)) {
      cache.prevRaw = raw
      cache.prevSelector = selector
      return cache.prevSelected
    }
    cache.initialized = true
    cache.prevRaw = raw
    cache.prevSelected = selected
    cache.prevSelector = selector
    return selected
  }, [source, selector])

  return useSyncExternalStore(source.subscribe, getSelectedSnapshot, getSelectedSnapshot)
}

/**
 * Returns a referentially stable selector hook `useX(selector?)` bound to a
 * specific `ObservableSource` instance.
 */
export function createObservableHook<T>(
  source: ObservableSource<T>
): <R = T>(selector?: (value: T) => R) => R {
  const key = source as ObservableSource<never>
  const existing = SOURCE_HOOK_CACHE.get(key)
  if (existing) {
    return existing as <R = T>(selector?: (value: T) => R) => R
  }
  const useBoundSource = <R = T,>(selector?: (value: T) => R): R =>
    useObservable(source, selector) as R
  SOURCE_HOOK_CACHE.set(key, useBoundSource as <R>(selector?: (value: never) => R) => R)
  return useBoundSource
}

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

function isStoreInstance(
  value: unknown
): value is StoreInstance<unknown, Record<string, (...args: never[]) => unknown>> {
  return (
    typeof value === "object" &&
    value !== null &&
    "source" in value &&
    isObservableSource(value.source) &&
    "actions" in value &&
    typeof value.actions === "object" &&
    value.actions !== null
  )
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isDictionaryMessages(value: unknown): value is DictionaryMessages {
  return isPlainObject(value)
}

function isDefinedDictionary(value: unknown): value is DefinedDictionary {
  return isPlainObject(value) && isDictionaryMessages(value.zh) && isDictionaryMessages(value.en)
}

function interpolateFallback(
  template: string,
  params?: Readonly<Record<string, string | number>>
): string {
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match
  )
}

function isChainSlotKind(kind: SlotKind): boolean {
  return kind === "chain"
}

type PageAwareSlotRegistryService = PluginSlotRegistryService & {
  selectForPage?: (
    name: SlotName,
    itemKey: string | undefined,
    activePageKey: string
  ) => readonly SlotContribution[]
}

function selectSlotContributions(
  slots: PluginSlotRegistryService,
  slotName: SlotName,
  itemKey: string | undefined,
  activePageKey: string | undefined
): readonly SlotContribution[] {
  if (activePageKey === undefined) return slots.select(slotName, itemKey)
  const selectForPage = (slots as PageAwareSlotRegistryService).selectForPage
  if (selectForPage) return selectForPage.call(slots, slotName, itemKey, activePageKey)
  return slots
    .select(slotName, itemKey)
    .filter((item) => item.page === undefined || `${item.pluginId}:${item.page}` === activePageKey)
}

function capitalizeHookName(name: string): string {
  if (name.length === 0) return "use"
  return `use${name[0]!.toUpperCase()}${name.slice(1)}`
}

function projectInjectResult(injectFn: (() => unknown) | undefined): Record<string, unknown> {
  if (!injectFn) return {}
  const raw = injectFn()
  if (!isPlainObject(raw)) return {}

  const projected: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (key === "hooks") continue
    projected[key] = value
  }
  if ("hooks" in raw && isPlainObject(raw.hooks)) {
    for (const [hookKey, source] of Object.entries(raw.hooks)) {
      if (isObservableSource(source)) {
        projected[capitalizeHookName(hookKey)] = createObservableHook(source)
      }
    }
  }
  return projected
}

/**
 * Structural union satisfied by `SlotContribution`, `PluginShellContribution`,
 * `PluginPageContribution`, `PluginSettingsCategory`, and `OverviewWidgetContribution`.
 */
export interface RenderableContribution {
  readonly id: string
  readonly pluginId: string
  readonly dictionary?: unknown
  readonly children?: ChildrenSpec
  readonly store?: unknown
  readonly inject?: () => unknown
  readonly component: SlotComponent<never>
  readonly pullRefresh?: PagePullRefresh
  readonly generation?: number
}

export interface ContributionOutletProps<Owner extends object = Record<string, never>> {
  readonly entry: RenderableContribution
  readonly owner?: Owner
  readonly slots?: PluginSlotRegistryService
  readonly i18n?: PluginI18nRegistryService
  readonly errorFallback?: ReactNode
  readonly onError?: (error: Error) => void
  /** Host haptics bridge; only contributions with `pullRefresh` consume it. */
  readonly performHaptic?: (effect: HapticEffect) => void
  readonly pullRefreshIndicator?: PullRefreshIndicatorConfig
  readonly activePageKey?: string
}

interface ContributionBoundaryProps {
  readonly resetKey: string
  readonly fallback: ReactNode
  readonly onError?: (error: Error) => void
  readonly children: ReactNode
}

interface ContributionBoundaryState {
  readonly failedKey: string | null
}

class ContributionErrorBoundary extends Component<
  ContributionBoundaryProps,
  ContributionBoundaryState
> {
  state: ContributionBoundaryState = { failedKey: null }

  static getDerivedStateFromError(): Partial<ContributionBoundaryState> {
    return { failedKey: "__failed__" }
  }

  static getDerivedStateFromProps(
    props: ContributionBoundaryProps,
    state: ContributionBoundaryState
  ): Partial<ContributionBoundaryState> | null {
    if (
      state.failedKey !== null &&
      state.failedKey !== "__failed__" &&
      state.failedKey !== props.resetKey
    ) {
      return { failedKey: null }
    }
    return null
  }

  componentDidCatch(error: Error): void {
    this.setState({ failedKey: this.props.resetKey })
    this.props.onError?.(error)
  }

  render(): ReactNode {
    if (this.state.failedKey === "__failed__" || this.state.failedKey === this.props.resetKey) {
      return this.props.fallback
    }
    return this.props.children
  }
}

function ContributionBody<Owner extends object>({
  entry,
  owner,
  slots,
  i18n,
  performHaptic,
  pullRefreshIndicator,
  activePageKey,
}: {
  readonly entry: RenderableContribution
  readonly owner?: Owner
  readonly slots?: PluginSlotRegistryService
  readonly i18n?: PluginI18nRegistryService
  readonly performHaptic?: (effect: HapticEffect) => void
  readonly pullRefreshIndicator?: PullRefreshIndicatorConfig
  readonly activePageKey?: string
}): ReactNode {
  const childSlotSet = useMemo<ReadonlySet<string> | null>(() => {
    const names = entry.children ? Object.keys(entry.children) : []
    return names.length > 0 ? new Set(names) : null
  }, [entry.children])
  const slotsSnapshot = useObservable(
    childSlotSet && slots ? slots.state : STATIC_EMPTY_SLOTS_SOURCE,
    useCallback(
      (snapshot: PluginSlotRegistrySnapshot): string => {
        if (!childSlotSet) return ""
        let sig = ""
        for (const decl of snapshot.declarations) {
          if (childSlotSet.has(decl.name)) {
            sig += `d:${decl.name}:${decl.kind};`
          }
        }
        for (const c of snapshot.contributions) {
          if (childSlotSet.has(c.slot)) {
            sig += `c:${c.slot}:${c.pluginId}:${c.id}:${c.generation}:${c.key ?? ""}:${c.order ?? ""}:${c.priority ?? ""};`
          }
        }
        return sig
      },
      [childSlotSet]
    )
  )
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

  const t = useMemo(() => {
    void i18nRevision
    return (key: string, params?: Readonly<Record<string, string | number>>): string => {
      const mutableParams = params ? ({ ...params } as Record<string, string | number>) : undefined
      if (isDefinedDictionary(entry.dictionary)) {
        const primary = locale === "en" ? entry.dictionary.en : entry.dictionary.zh
        const fallback = locale === "en" ? entry.dictionary.zh : entry.dictionary.en
        const resolved =
          resolveDictionaryMessage(primary, key, params) ??
          resolveDictionaryMessage(fallback, key, params)
        if (resolved !== undefined) return resolved
      } else if (isDictionaryMessages(entry.dictionary)) {
        const resolved = resolveDictionaryMessage(entry.dictionary, key, params)
        if (resolved !== undefined) return resolved
      }
      if (i18n) {
        return i18n.translate(entry.pluginId, key, locale, mutableParams)
      }
      return interpolateFallback(key, params)
    }
  }, [entry.dictionary, entry.pluginId, i18n, locale, i18nRevision])

  const { allowedNonChain, allowedChain } = useMemo(() => {
    const nonChain = new Set<string>()
    const chain = new Set<string>()
    for (const [slotName, childSpec] of Object.entries(entry.children ?? {})) {
      if (!childSpec) continue
      if (isChainSlotKind(childSpec.kind)) {
        chain.add(slotName)
      } else {
        nonChain.add(slotName)
      }
    }
    return { allowedNonChain: nonChain, allowedChain: chain }
  }, [entry.children])

  const renderSlot = useCallback(
    (
      slotName: SlotName,
      childOwner?: Record<string, unknown>,
      options?: RenderSlotOptions
    ): ReactNode => {
      if (allowedChain.has(slotName)) {
        throw new Error(
          `Slot "${slotName}" is a chain slot; "${entry.pluginId}" (${entry.id}) must use renderSlotChain`
        )
      }
      if (!allowedNonChain.has(slotName)) {
        throw new Error(
          `Contribution "${entry.pluginId}:${entry.id}" is not authorized to render slot "${slotName}"`
        )
      }
      if (!slots) {
        throw new Error(`Slot registry is unavailable while rendering slot "${slotName}"`)
      }
      void slotsSnapshot
      const isDeclared =
        slots.hasDeclaration?.(slotName) ??
        slots.getSnapshot().declarations.some((decl) => decl.name === slotName)
      if (!isDeclared) {
        throw new Error(`Plugin slot is not declared: ${slotName}`)
      }
      const fallback = options?.fallback ?? null
      const matched = selectSlotContributions(slots, slotName, options?.key, activePageKey)
      if (matched.length === 0) return fallback
      if (matched.length === 1) {
        const single = matched[0]!
        return (
          <ContributionOutlet
            key={`${single.pluginId}:${single.id}:${single.generation}`}
            entry={single}
            owner={childOwner}
            slots={slots}
            i18n={i18n}
            errorFallback={options?.errorFallback ?? fallback}
          />
        )
      }
      return matched.map((item) => (
        <ContributionOutlet
          key={`${item.pluginId}:${item.id}:${item.generation}`}
          entry={item}
          owner={childOwner}
          slots={slots}
          i18n={i18n}
          errorFallback={options?.errorFallback}
        />
      ))
    },
    [
      activePageKey,
      allowedChain,
      allowedNonChain,
      entry.id,
      entry.pluginId,
      i18n,
      slots,
      slotsSnapshot,
    ]
  )

  const renderSlotChain = useCallback(
    (slotName: SlotName, ...rest: unknown[]): ReactNode => {
      if (allowedNonChain.has(slotName)) {
        throw new Error(
          `Slot "${slotName}" is not a chain slot; "${entry.pluginId}" (${entry.id}) must use renderSlot`
        )
      }
      if (!allowedChain.has(slotName)) {
        throw new Error(
          `Contribution "${entry.pluginId}:${entry.id}" is not authorized to render chain slot "${slotName}"`
        )
      }
      if (!slots) {
        throw new Error(`Slot registry is unavailable while rendering chain slot "${slotName}"`)
      }
      void slotsSnapshot
      const isDeclared =
        slots.hasDeclaration?.(slotName) ??
        slots.getSnapshot().declarations.some((decl) => decl.name === slotName)
      if (!isDeclared) {
        throw new Error(`Plugin slot is not declared: ${slotName}`)
      }

      let ownerFields: Record<string, unknown> = {}
      let innerChildren: ReactNode = null
      if (rest.length <= 1) {
        innerChildren = rest[0] as ReactNode
      } else {
        if (isPlainObject(rest[0])) {
          ownerFields = rest[0]
        }
        innerChildren = rest[1] as ReactNode
      }

      const matched = selectSlotContributions(slots, slotName, undefined, activePageKey)
      if (matched.length === 0) return innerChildren

      return matched.reduceRight<ReactNode>((accumulated, item) => {
        const chainOwner = {
          ...ownerFields,
          children: accumulated,
        }
        return (
          <ContributionOutlet
            key={`${item.pluginId}:${item.id}:${item.generation}`}
            entry={item}
            owner={chainOwner}
            slots={slots}
            i18n={i18n}
            errorFallback={accumulated}
          />
        )
      }, innerChildren)
    },
    [
      activePageKey,
      allowedChain,
      allowedNonChain,
      entry.id,
      entry.pluginId,
      i18n,
      slots,
      slotsSnapshot,
    ]
  )

  const storeShare = useMemo<Record<string, unknown>>(() => {
    if (!isStoreInstance(entry.store)) return {}
    return {
      useStore: createObservableHook(entry.store.source),
      actions: entry.store.actions,
    }
  }, [entry.store])

  const injectShare = useMemo<Record<string, unknown>>(
    () => projectInjectResult(entry.inject),
    [entry.inject]
  )

  const synthesizedProps: Record<string, unknown> = {
    ...(owner ?? {}),
    locale,
    t,
    renderSlot,
    renderSlotChain,
    ...storeShare,
    ...injectShare,
  }

  const TargetComponent = entry.component as (props: Record<string, unknown>) => ReactNode
  const content = <TargetComponent {...synthesizedProps} />
  const pullRefresh = entry.pullRefresh
  if (!pullRefresh || pullRefresh.gesture === false) return content
  return (
    <PullRefreshSurface
      refresh={pullRefresh}
      performHaptic={performHaptic ?? NOOP_HAPTIC}
      indicator={pullRefreshIndicator}
    >
      {content}
    </PullRefreshSurface>
  )
}

function ContributionOutletImpl<Owner extends object = Record<string, never>>({
  entry,
  owner,
  slots,
  i18n,
  errorFallback = null,
  onError,
  performHaptic,
  pullRefreshIndicator,
  activePageKey,
}: ContributionOutletProps<Owner>): ReactNode {
  const resetKey = `${entry.pluginId}:${entry.id}:${entry.generation ?? 0}`
  return (
    <ContributionErrorBoundary resetKey={resetKey} fallback={errorFallback} onError={onError}>
      <ContributionBody
        key={resetKey}
        entry={entry}
        owner={owner}
        slots={slots}
        i18n={i18n}
        performHaptic={performHaptic}
        pullRefreshIndicator={pullRefreshIndicator}
        activePageKey={activePageKey}
      />
    </ContributionErrorBoundary>
  )
}

export const ContributionOutlet = memo(ContributionOutletImpl) as typeof ContributionOutletImpl

function shellQualifiedKey(shell: PluginShellContribution): string {
  return `${shell.pluginId}:${shell.id}`
}

function shellBoundaryKey(shell: PluginShellContribution): string {
  return `${shellQualifiedKey(shell)}:${shell.generation}`
}

const NOOP_RENDER_PAGE = (
  _pluginId: string,
  _pageId: string,
  options?: RenderPageOptions
): ReactNode => options?.fallback ?? null

export interface ShellErrorBoundaryProps {
  readonly shell: PluginShellContribution
  readonly fallback?: PluginShellContribution
  readonly slots?: PluginSlotRegistryService
  readonly i18n?: PluginI18nRegistryService
  readonly selectShell: (id?: string) => void
  readonly renderPage?: (pluginId: string, pageId: string, options?: RenderPageOptions) => ReactNode
  readonly activePageKey?: string
  readonly onFailure?: (error: Error) => void
  readonly recoveryMessage?: string
  readonly children?: ReactNode
}

interface ShellErrorBoundaryState {
  readonly failedKey: string | null
}

export class ShellErrorBoundary extends Component<
  ShellErrorBoundaryProps,
  ShellErrorBoundaryState
> {
  state: ShellErrorBoundaryState = { failedKey: null }

  private cachedOwner: {
    readonly children?: ReactNode
    readonly selectShell: (id?: string) => void
    readonly renderPage: (
      pluginId: string,
      pageId: string,
      options?: RenderPageOptions
    ) => ReactNode
  } | null = null

  static getDerivedStateFromError(): Partial<ShellErrorBoundaryState> {
    return { failedKey: "__failed__" }
  }

  static getDerivedStateFromProps(
    props: ShellErrorBoundaryProps,
    state: ShellErrorBoundaryState
  ): Partial<ShellErrorBoundaryState> | null {
    const key = shellBoundaryKey(props.shell)
    if (state.failedKey !== null && state.failedKey !== "__failed__" && state.failedKey !== key) {
      return { failedKey: null }
    }
    return null
  }

  componentDidCatch(error: Error): void {
    this.setState({ failedKey: shellBoundaryKey(this.props.shell) })
    this.props.onFailure?.(error)
  }

  render(): ReactNode {
    const key = shellBoundaryKey(this.props.shell)
    if (this.state.failedKey === "__failed__" || this.state.failedKey === key) {
      if (!this.props.fallback) {
        return <KernelRecovery message={this.props.recoveryMessage} />
      }
      return (
        <ShellErrorBoundary
          key={shellBoundaryKey(this.props.fallback)}
          shell={this.props.fallback}
          slots={this.props.slots}
          i18n={this.props.i18n}
          selectShell={this.props.selectShell}
          renderPage={this.props.renderPage}
          activePageKey={this.props.activePageKey}
          recoveryMessage={this.props.recoveryMessage}
        >
          {this.props.children}
        </ShellErrorBoundary>
      )
    }

    const resolvedRenderPage = this.props.renderPage ?? NOOP_RENDER_PAGE
    if (
      !this.cachedOwner ||
      this.cachedOwner.children !== this.props.children ||
      this.cachedOwner.selectShell !== this.props.selectShell ||
      this.cachedOwner.renderPage !== resolvedRenderPage
    ) {
      this.cachedOwner = {
        children: this.props.children,
        selectShell: this.props.selectShell,
        renderPage: resolvedRenderPage,
      }
    }

    return (
      <ContributionBody
        key={key}
        entry={this.props.shell}
        owner={this.cachedOwner}
        slots={this.props.slots}
        i18n={this.props.i18n}
        activePageKey={this.props.activePageKey}
      />
    )
  }
}

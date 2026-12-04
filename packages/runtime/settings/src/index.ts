import {
  type Context,
  declareContributionChildren,
  definePlugin,
  isStoreDefinition,
  PLUGIN_API_VERSION,
  PLUGIN_SERVICE_SCOPE,
  resolvePluginSlots,
  resolvePluginStorage,
  trackPluginRegistration,
  type ChildrenSpec,
  type DerivedComponentProps,
  type ObservableSource,
  type PluginManifest,
  type PluginSettingsCategory,
  type PluginSettingsService,
  type PluginSlotService,
  type ScopedPluginService,
  type SettingsCategorySpec,
  type SlotComponent,
  type StoreInstance,
} from "@orahako/sdk"

declare module "@orahako/sdk" {
  interface SlotMap {
    "settings.category.panel": { kind: "keyed"; owner: Record<string, never> }
  }
}

const DEFAULT_CATEGORY_ORDER = 100
export const SETTINGS_RUNTIME_PLUGIN_ID = "orahako.runtime.settings"

export class PluginSettingsRegistry
  implements PluginSettingsService, ScopedPluginService<PluginSettingsService>
{
  readonly state: ObservableSource<readonly PluginSettingsCategory[]>
  private readonly listeners = new Set<() => void>()
  private readonly categories = new Map<string, PluginSettingsCategory>()
  private cachedSnapshot: readonly PluginSettingsCategory[] = []
  private snapshotDirty = false
  private batchDepth = 0
  private batchDirty = false

  constructor() {
    this.state = {
      getSnapshot: this.getSnapshot,
      subscribe: this.subscribe,
    }
  }

  [PLUGIN_SERVICE_SCOPE](ctx: Context, manifest: PluginManifest): PluginSettingsService {
    const registerScoped = <
      Dict = undefined,
      const Children extends ChildrenSpec | undefined = undefined,
      Store = undefined,
      I = undefined,
    >(
      spec: SettingsCategorySpec<Dict, Children, Store, I> & {
        readonly component?: SlotComponent<
          NoInfer<DerivedComponentProps<Record<string, never>, Dict, Children, Store, I>>
        >
      },
      maybeComponent?: SlotComponent<
        NoInfer<DerivedComponentProps<Record<string, never>, Dict, Children, Store, I>>
      >
    ): (() => void) =>
      trackPluginRegistration(ctx, () => this.registerInternal(manifest, ctx, spec, maybeComponent))

    return {
      state: this.state,
      getSnapshot: this.getSnapshot,
      subscribe: this.subscribe,
      registerCategory: registerScoped as PluginSettingsService["registerCategory"],
    }
  }

  getSnapshot = (): readonly PluginSettingsCategory[] => {
    if (this.snapshotDirty) {
      this.snapshotDirty = false
      this.cachedSnapshot = Array.from(this.categories.values()).sort(
        (a, b) =>
          (a.order ?? DEFAULT_CATEGORY_ORDER) - (b.order ?? DEFAULT_CATEGORY_ORDER) ||
          a.id.localeCompare(b.id)
      )
    }
    return this.cachedSnapshot
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  registerCategory<
    Dict = undefined,
    const Children extends ChildrenSpec | undefined = undefined,
    Store = undefined,
    I = undefined,
  >(
    spec: SettingsCategorySpec<Dict, Children, Store, I>,
    Component: SlotComponent<
      NoInfer<DerivedComponentProps<Record<string, never>, Dict, Children, Store, I>>
    >
  ): () => void
  registerCategory<
    Dict = undefined,
    const Children extends ChildrenSpec | undefined = undefined,
    Store = undefined,
    I = undefined,
  >(
    spec: SettingsCategorySpec<Dict, Children, Store, I> & {
      readonly component: SlotComponent<
        NoInfer<DerivedComponentProps<Record<string, never>, Dict, Children, Store, I>>
      >
    }
  ): () => void
  registerCategory<
    Dict = undefined,
    const Children extends ChildrenSpec | undefined = undefined,
    Store = undefined,
    I = undefined,
  >(
    spec: SettingsCategorySpec<Dict, Children, Store, I> & {
      readonly component?: SlotComponent<
        NoInfer<DerivedComponentProps<Record<string, never>, Dict, Children, Store, I>>
      >
    },
    maybeComponent?: SlotComponent<
      NoInfer<DerivedComponentProps<Record<string, never>, Dict, Children, Store, I>>
    >
  ): () => void {
    return this.registerInternal(undefined, undefined, spec, maybeComponent)
  }

  private registerInternal<
    Dict = undefined,
    Children extends ChildrenSpec | undefined = undefined,
    Store = undefined,
    I = undefined,
  >(
    manifest: PluginManifest | undefined,
    registrantCtx: Context | undefined,
    spec: SettingsCategorySpec<Dict, Children, Store, I> & {
      readonly component?: SlotComponent<
        NoInfer<DerivedComponentProps<Record<string, never>, Dict, Children, Store, I>>
      >
    },
    maybeComponent?: SlotComponent<
      NoInfer<DerivedComponentProps<Record<string, never>, Dict, Children, Store, I>>
    >
  ): () => void {
    if (!spec.id) {
      throw new Error("Plugin settings category id must not be empty")
    }
    const resolvedComponent = maybeComponent ?? spec.component
    if (typeof resolvedComponent !== "function") {
      throw new Error(`Plugin settings category requires a component: ${spec.id}`)
    }
    const existing = this.categories.get(spec.id)
    if (existing) {
      throw new Error(
        `Plugin settings category already registered: ${spec.id} (${existing.pluginId})`
      )
    }

    const pluginId = manifest?.id ?? ""
    let disposed = false
    let panelMounted = false
    let disposeStandaloneChildren: (() => void) | undefined
    let disposeSlotInject: (() => void) | undefined
    const resolvedSlots =
      registrantCtx && manifest ? resolvePluginSlots(registrantCtx, manifest) : undefined

    let ownedStore: StoreInstance<unknown, Record<string, never>> | undefined
    let resolvedStore: unknown = spec.store
    if (isStoreDefinition(spec.store)) {
      const storage =
        registrantCtx && manifest ? resolvePluginStorage(registrantCtx, manifest) : undefined
      ownedStore = spec.store.create(storage)
      resolvedStore = ownedStore
    }

    const releaseStandaloneChildren = (): void => {
      const release = disposeStandaloneChildren
      disposeStandaloneChildren = undefined
      release?.()
    }

    const attachSlotBridge = (slots: PluginSlotService): void => {
      disposeSlotInject = slots.inject("settings.category.panel", () => {
        releaseStandaloneChildren()
        panelMounted = true
        const disposePanel = slots.register<"settings.category.panel", Dict, Children, Store, I>(
          {
            id: `category-${spec.id}`,
            slot: "settings.category.panel",
            key: spec.id,
            ...(spec.dictionary !== undefined ? { dictionary: spec.dictionary } : {}),
            ...(spec.children !== undefined ? { children: spec.children } : {}),
            ...(resolvedStore !== undefined ? { store: resolvedStore as Store } : {}),
            ...(spec.inject !== undefined ? { inject: spec.inject } : {}),
          },
          resolvedComponent
        )
        return () => {
          panelMounted = false
          disposePanel()
          if (!disposed && spec.children && !disposeStandaloneChildren) {
            disposeStandaloneChildren = declareContributionChildren(slots, spec.children)
          }
        }
      })
    }

    try {
      if (resolvedSlots) {
        attachSlotBridge(resolvedSlots)
      }
      if (!panelMounted) {
        disposeStandaloneChildren = declareContributionChildren(resolvedSlots, spec.children)
      }
    } catch (error) {
      disposed = true
      disposeSlotInject?.()
      releaseStandaloneChildren()
      ownedStore?.dispose()
      ownedStore = undefined
      throw error
    }

    const registered: PluginSettingsCategory = {
      id: spec.id,
      pluginId,
      ...(spec.title !== undefined ? { title: spec.title } : {}),
      ...(spec.titleKey !== undefined ? { titleKey: spec.titleKey } : {}),
      ...(spec.description !== undefined ? { description: spec.description } : {}),
      ...(spec.descriptionKey !== undefined ? { descriptionKey: spec.descriptionKey } : {}),
      icon: spec.icon,
      ...(spec.order !== undefined ? { order: spec.order } : {}),
      ...(spec.dictionary !== undefined ? { dictionary: spec.dictionary } : {}),
      ...(spec.children !== undefined ? { children: spec.children } : {}),
      ...(resolvedStore !== undefined ? { store: resolvedStore } : {}),
      ...(spec.inject !== undefined ? { inject: spec.inject } : {}),
      component: resolvedComponent as SlotComponent<never>,
    }

    this.categories.set(spec.id, registered)
    this.publish()

    return () => {
      if (disposed) return
      disposed = true
      if (this.categories.get(spec.id) === registered) {
        this.categories.delete(spec.id)
        this.publish()
      }
      disposeSlotInject?.()
      disposeSlotInject = undefined
      releaseStandaloneChildren()
      ownedStore?.dispose()
      ownedStore = undefined
    }
  }

  beginBatch(): () => void {
    this.batchDepth += 1
    let ended = false
    return () => {
      if (ended) return
      ended = true
      this.batchDepth -= 1
      if (this.batchDepth === 0 && this.batchDirty) {
        this.batchDirty = false
        this.notifyListeners()
      }
    }
  }

  private publish(): void {
    this.snapshotDirty = true
    if (this.batchDepth > 0) {
      this.batchDirty = true
      return
    }
    this.notifyListeners()
  }

  private notifyListeners(): void {
    if (this.listeners.size === 0) return
    for (const listener of Array.from(this.listeners)) {
      listener()
    }
  }
}

export const settingsRegistryPlugin = definePlugin({
  manifest: {
    id: SETTINGS_RUNTIME_PLUGIN_ID,
    name: "设置注册表",
    version: "1.0.0",
    apiVersion: PLUGIN_API_VERSION,
    kind: "runtime",
    entry: "index.js",
    description: "插件设置分类的根注册表",
    provides: ["settings"],
  },
  optionalInject: ["slots", "storage"],
  apply(ctx) {
    ctx.set("settings", new PluginSettingsRegistry())
  },
})

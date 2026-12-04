import {
  CONTEXT_PIPELINE,
  Context,
  type Disposable,
  type DisposableLike,
  type EventOptions,
  type Events,
} from "./context"
import type { PluginManifest } from "./manifest"
import type { OrahakoServiceMap } from "./services"
import type { PluginNavigationDefinition } from "./ui"

export { Context }
export type { Disposable, DisposableLike, EventOptions, Events }

export type PluginConfig = Record<string, unknown>

/**
 * A root service may implement this protocol when consumers need a facade
 * bound to their own plugin identity. The runtime recreates the facade whenever
 * it restarts the consumer after a root-service replacement.
 */
export const PLUGIN_SERVICE_SCOPE = Symbol.for("orahako.plugin-service.scope")

export interface ScopedPluginService<F = unknown> {
  [PLUGIN_SERVICE_SCOPE](ctx: Context, manifest: PluginManifest): F
}

export function isScopedPluginService(value: unknown): value is ScopedPluginService {
  return (
    ((typeof value === "object" && value !== null) || typeof value === "function") &&
    PLUGIN_SERVICE_SCOPE in value
  )
}

/**
 * Attaches disposal via `ctx.effect` before publishing a registration. A
 * continuation holding a disposed plugin context throws before it can leak
 * global state.
 */
export function trackPluginRegistration(
  ctx: Pick<Context, "effect">,
  register: () => () => void
): () => void {
  return ctx.effect(() => register())
}

export type InjectableServiceKey = Extract<keyof OrahakoServiceMap, string>

export type PluginContextLifecycleKeys =
  | typeof CONTEXT_PIPELINE
  | "effect"
  | "on"
  | "once"
  | "off"
  | "emit"

export interface PluginServiceSetter {
  set<S extends InjectableServiceKey>(
    name: S,
    value: OrahakoServiceMap[S] | ScopedPluginService<OrahakoServiceMap[S]> | undefined
  ): () => void
}

/**
 * Optional services remain visible on the scoped context but may be absent
 * at runtime. The kernel keeps such plugins active and remounts them when
 * an optional service appears, is replaced, or is revoked.
 */
export type OptionalScopedPluginServices<O extends readonly InjectableServiceKey[]> = {
  [P in O[number]]?: OrahakoServiceMap[P]
}

/**
 * Statically exposes ONLY the services declared in `inject` plus optional
 * services from `optionalInject`, lifecycle/event methods, and typed `set`.
 */
export type ScopedPluginContext<
  K extends readonly InjectableServiceKey[] = readonly [],
  O extends readonly InjectableServiceKey[] = readonly [],
> = Pick<Context, PluginContextLifecycleKeys> &
  Pick<OrahakoServiceMap, K[number]> &
  OptionalScopedPluginServices<O> &
  PluginServiceSetter

export interface PluginSpec<
  K extends readonly InjectableServiceKey[] = readonly [],
  C extends PluginConfig = PluginConfig,
  O extends readonly InjectableServiceKey[] = readonly [],
> {
  readonly manifest: PluginManifest
  readonly inject?: K
  readonly optionalInject?: O
  readonly configSchema?: Record<string, unknown>
  apply(ctx: ScopedPluginContext<K, O>, config: C): void | Promise<void>
}

export interface DefinedPlugin<
  K extends readonly InjectableServiceKey[] = readonly InjectableServiceKey[],
  C extends PluginConfig = PluginConfig,
  O extends readonly InjectableServiceKey[] = readonly InjectableServiceKey[],
> {
  readonly manifest: PluginManifest
  readonly inject: readonly K[number][]
  readonly optionalInject: readonly O[number][]
  readonly configSchema?: Record<string, unknown>
  apply(ctx: ScopedPluginContext<K, O>, config: C): void | Promise<void>
}

export interface AnyDefinedPlugin {
  readonly manifest: PluginManifest
  readonly inject: readonly InjectableServiceKey[]
  readonly optionalInject?: readonly InjectableServiceKey[]
  readonly configSchema?: Record<string, unknown>
  apply(ctx: Context, config: never): void | Promise<void>
}

export interface LazyPageDescriptor {
  readonly id: string
  readonly route?: string
  readonly title?: string
  readonly titleKey?: string
  readonly capability?: string
  readonly requiresProvider?: boolean
  readonly primary?: boolean
  readonly fullscreen?: boolean
  readonly mobileHeader?: "large" | "compact"
  readonly parent?: string
  readonly root?: boolean
  readonly dictionary?: unknown
}

export interface LazyPluginSpec {
  readonly manifest: PluginManifest
  readonly configSchema?: Record<string, unknown>
  readonly pages?: readonly LazyPageDescriptor[]
  readonly navigation?: readonly PluginNavigationDefinition[]
  load(): Promise<AnyDefinedPlugin | { readonly default: AnyDefinedPlugin }>
}

export interface LazyDefinedPlugin {
  readonly lazy: true
  readonly manifest: PluginManifest
  readonly configSchema?: Record<string, unknown>
  readonly pages: readonly LazyPageDescriptor[]
  readonly navigation: readonly PluginNavigationDefinition[]
  load(): Promise<AnyDefinedPlugin>
}

export function isLazyDefinedPlugin(value: unknown): value is LazyDefinedPlugin {
  return (
    typeof value === "object" &&
    value !== null &&
    "lazy" in value &&
    value.lazy === true &&
    "manifest" in value &&
    "load" in value &&
    typeof value.load === "function"
  )
}

export function defineLazyPlugin(spec: LazyPluginSpec): LazyDefinedPlugin {
  const resolvedSchema = spec.configSchema ?? spec.manifest.configSchema
  const manifest: PluginManifest =
    resolvedSchema !== undefined && spec.manifest.configSchema === undefined
      ? { ...spec.manifest, configSchema: resolvedSchema }
      : spec.manifest
  let loadedPromise: Promise<AnyDefinedPlugin> | undefined

  return {
    lazy: true,
    manifest,
    ...(resolvedSchema !== undefined ? { configSchema: resolvedSchema } : {}),
    pages: spec.pages ? [...spec.pages] : [],
    navigation: spec.navigation ? [...spec.navigation] : [],
    load() {
      if (!loadedPromise) {
        const pending = spec.load().then((mod) => ("default" in mod ? mod.default : mod))
        loadedPromise = pending
        void pending.catch(() => {
          if (loadedPromise === pending) loadedPromise = undefined
        })
      }
      return loadedPromise
    },
  }
}

export function definePlugin<
  const K extends readonly InjectableServiceKey[] = readonly [],
  C extends PluginConfig = PluginConfig,
  const O extends readonly InjectableServiceKey[] = readonly [],
>(spec: PluginSpec<K, C, O>): DefinedPlugin<K, C, O> {
  const mergedInject = Array.from(
    new Set<string>([...(spec.manifest.inject ?? []), ...(spec.inject ?? [])])
  )
  const resolvedOptionalInject: O[number][] = Array.from(
    new Set<O[number]>(spec.optionalInject ?? [])
  ).filter((name) => !mergedInject.includes(name))
  const resolvedSchema = spec.configSchema ?? spec.manifest.configSchema
  const manifest: PluginManifest = {
    ...spec.manifest,
    ...(mergedInject.length > 0 ? { inject: mergedInject } : {}),
    ...(resolvedSchema !== undefined ? { configSchema: resolvedSchema } : {}),
  }
  const resolvedInject: readonly K[number][] = spec.inject ? [...spec.inject] : []

  return {
    manifest,
    inject: resolvedInject,
    optionalInject: resolvedOptionalInject,
    ...(resolvedSchema !== undefined ? { configSchema: resolvedSchema } : {}),
    apply: spec.apply,
  }
}

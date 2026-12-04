import { act, useEffect, useState } from "react"
import { createRoot } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, describe, expect, it, vi } from "vitest"
import { PluginHost, PluginRuntime } from "@orahako/kernel"
import {
  createObservableSource,
  defineDictionary,
  definePlugin,
  defineStore,
  parseRouteLocation,
  PLUGIN_API_VERSION,
  PLUGIN_SERVICE_SCOPE,
  type CompositionSource,
  type PluginStorageService,
  type ScopedPluginService,
} from "@orahako/sdk"
import { i18nRegistryPlugin, PluginI18nRegistry } from "@orahako/runtime-i18n"
import { navigationRuntimePlugin, PluginRouter, routerRuntimePlugin } from "@orahako/runtime-router"
import { PluginSettingsRegistry } from "@orahako/runtime-settings"
import { PluginUIRegistry, uiRegistryPlugin } from "@orahako/runtime-ui"
import {
  ContributionOutlet,
  OrahakoApp,
  PluginSlotRegistry,
  SLOTS_RUNTIME_PLUGIN_ID,
  slotRegistryPlugin,
} from "../src"

declare module "@orahako/sdk" {
  interface SlotMap {
    "test.parent": {
      kind: "single"
      owner: { readonly heading: string }
    }
    "test.child.list": {
      kind: "list"
      owner: { readonly prefix: string }
    }
    "test.child.keyed": {
      kind: "keyed"
      owner: Record<string, never>
    }
    "test.child.chain": {
      kind: "chain"
      owner: { readonly tag: string }
    }
    "test.empty.chain": {
      kind: "chain"
      owner: Record<string, never>
    }
    "test.deferred": {
      kind: "list"
      owner: Record<string, never>
    }
  }
}

class MiniDomNode {
  readonly nodeType: number
  readonly nodeName: string
  readonly tagName?: string
  readonly namespaceURI = "http://www.w3.org/1999/xhtml"
  readonly childNodes: MiniDomNode[] = []
  parentNode: MiniDomNode | null = null
  ownerDocument: MiniDomNode | null = null
  defaultView: unknown = undefined
  activeElement: unknown = null
  nodeValue?: string
  body: MiniDomNode | null = null
  readonly style: Record<string, string> = Object.assign(Object.create(null), {
    setProperty(name: string, value: string): void {
      Reflect.set(this, name, value)
    },
  })
  readonly attributes = new Map<string, string>()
  getBoundingClientRect(): { top: number } {
    return { top: 0 }
  }

  private rawText = ""

  constructor(nodeType: number, nodeName: string) {
    this.nodeType = nodeType
    this.nodeName = nodeName
    if (nodeType === 1) {
      this.tagName = nodeName
    }
  }

  get firstChild(): MiniDomNode | null {
    return this.childNodes[0] ?? null
  }

  get nextSibling(): MiniDomNode | null {
    if (!this.parentNode) return null
    const index = this.parentNode.childNodes.indexOf(this)
    return index >= 0 ? (this.parentNode.childNodes[index + 1] ?? null) : null
  }

  appendChild(child: MiniDomNode): MiniDomNode {
    if (child.parentNode) {
      child.parentNode.removeChild(child)
    }
    child.parentNode = this
    this.childNodes.push(child)
    return child
  }

  insertBefore(child: MiniDomNode, before: MiniDomNode | null): MiniDomNode {
    if (!before) return this.appendChild(child)
    if (child.parentNode) {
      child.parentNode.removeChild(child)
    }
    const index = this.childNodes.indexOf(before)
    child.parentNode = this
    if (index >= 0) {
      this.childNodes.splice(index, 0, child)
    } else {
      this.childNodes.push(child)
    }
    return child
  }

  removeChild(child: MiniDomNode): MiniDomNode {
    const index = this.childNodes.indexOf(child)
    if (index >= 0) {
      this.childNodes.splice(index, 1)
      child.parentNode = null
    }
    return child
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, String(value))
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name)
  }

  addEventListener(): void {}
  removeEventListener(): void {}

  set textContent(value: string) {
    this.childNodes.length = 0
    this.rawText = String(value)
  }

  get textContent(): string {
    if (this.nodeType === 3) return this.nodeValue ?? ""
    if (this.nodeType === 8) return ""
    if (this.childNodes.length === 0) return this.rawText
    return this.childNodes.map((child) => child.textContent).join("")
  }

  toHtml(): string {
    if (this.nodeType === 3) return this.nodeValue ?? ""
    if (this.nodeType === 8) return ""
    const inner =
      this.childNodes.length > 0
        ? this.childNodes.map((child) => child.toHtml()).join("")
        : this.rawText
    if (this.nodeType !== 1) return inner
    const tag = this.nodeName.toLowerCase()
    const attrs = Array.from(this.attributes.entries())
      .map(([k, v]) => ` ${k}="${v}"`)
      .join("")
    return `<${tag}${attrs}>${inner}</${tag}>`
  }
}

function mountInteractiveDom() {
  const prevWindow = globalThis.window
  const prevDocument = globalThis.document
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT

  const fakeWin = {
    event: undefined,
    HTMLIFrameElement: class {},
    location: { reload: vi.fn() },
    addEventListener: () => {},
    removeEventListener: () => {},
  }
  const doc = new MiniDomNode(9, "#document")
  doc.defaultView = fakeWin
  const docWithFactories = Object.assign(doc, {
    createElement(tag: string) {
      const el = new MiniDomNode(1, tag.toUpperCase())
      el.ownerDocument = docWithFactories
      return el
    },
    createElementNS(_ns: string, tag: string) {
      return docWithFactories.createElement(tag)
    },
    createTextNode(text: string) {
      const node = new MiniDomNode(3, "#text")
      node.nodeValue = String(text)
      node.ownerDocument = docWithFactories
      return node
    },
    createComment(text: string) {
      const node = new MiniDomNode(8, "#comment")
      node.nodeValue = String(text)
      node.ownerDocument = docWithFactories
      return node
    },
  })

  doc.body = docWithFactories.createElement("body")
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  ;(globalThis as Record<string, unknown>).window = fakeWin
  ;(globalThis as Record<string, unknown>).document = docWithFactories

  const container = docWithFactories.createElement("div")
  const root = createRoot(container as never)

  return {
    container,
    fakeWin,
    async render(node: React.ReactNode) {
      await act(async () => {
        root.render(node)
      })
    },
    async unmount() {
      await act(async () => {
        root.unmount()
      })
      ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct
      ;(globalThis as Record<string, unknown>).window = prevWindow
      ;(globalThis as Record<string, unknown>).document = prevDocument
    },
  }
}

let activeUnmount: (() => Promise<void>) | undefined
afterEach(async () => {
  if (activeUnmount) {
    const fn = activeUnmount
    activeUnmount = undefined
    await fn()
  }
})

describe("PluginSlotRegistry & slotRegistryPlugin", () => {
  it("pre-declares 'root' at construction and rejects duplicate root declaration", () => {
    const registry = new PluginSlotRegistry()
    expect(registry.getSnapshot().declarations).toEqual([{ name: "root", kind: "single" }])
    expect(() => registry.declare({ name: "root", kind: "single" })).toThrow(
      "Plugin slot already declared: root"
    )
  })

  it("validates declared targets, keyed keys, single/keyed priority ambiguity, and child slot lifecycles", () => {
    const runtime = new PluginRuntime()
    runtime.register(slotRegistryPlugin, "builtin")
    runtime.start(SLOTS_RUNTIME_PLUGIN_ID)
    const registry = runtime.context.get("slots") as PluginSlotRegistry

    // Undeclared target throws loud
    expect(() => registry.register({ slot: "test.parent" }, () => null)).toThrow(
      "Plugin slot is not declared: test.parent"
    )

    const disposeParentDecl = registry.declare({ name: "test.parent", kind: "single" })

    // Register parent with children -> declares child slots atomically
    const disposeParent = registry.register(
      {
        id: "main-parent",
        slot: "test.parent",
        priority: 10,
        children: {
          "test.child.list": { kind: "list" },
          "test.child.keyed": { kind: "keyed" },
        },
      },
      () => null
    )

    expect(registry.getSnapshot().declarations.map((d) => d.name)).toEqual([
      "root",
      "test.parent",
      "test.child.list",
      "test.child.keyed",
    ])

    // Ambiguous priority on single slot throws loud
    expect(() =>
      registry.register({ id: "conflict", slot: "test.parent", priority: 10 }, () => null)
    ).toThrow("ambiguous priority")

    // Failing child declaration (already declared) throws loud and leaves zero partial state
    expect(() =>
      registry.register(
        {
          id: "backup-parent",
          slot: "test.parent",
          priority: 50,
          children: {
            "test.child.list": { kind: "list" },
          },
        },
        () => null
      )
    ).toThrow("Plugin slot already declared: test.child.list")
    expect(registry.getSnapshot().contributions.map((c) => c.id)).toEqual(["main-parent"])

    // Keyed slot requires key; non-keyed slot forbids key
    expect(() => registry.register({ slot: "test.child.keyed" } as never, () => null)).toThrow(
      "requires a key"
    )
    expect(() => registry.register({ slot: "test.child.list", key: "bad" }, () => null)).toThrow(
      "Only keyed plugin slot contributions may declare a key"
    )

    registry.register({ id: "b", slot: "test.child.list", order: 20 }, () => "B")
    registry.register({ id: "a", slot: "test.child.list", order: 10 }, () => "A")
    registry.register({ id: "k1", slot: "test.child.keyed", key: "tab1" }, () => "K1")

    expect(registry.select("test.child.list").map((c) => c.id)).toEqual(["a", "b"])
    expect(registry.select("test.child.keyed", "tab1").map((c) => c.id)).toEqual(["k1"])
    expect(registry.select("test.child.keyed", "missing")).toEqual([])

    // Disposing parent contribution tears down its child declarations AND clears contributions targeting them!
    disposeParent()
    expect(registry.getSnapshot().declarations.map((d) => d.name)).toEqual(["root", "test.parent"])
    expect(registry.getSnapshot().contributions).toEqual([])

    disposeParentDecl()
    runtime.dispose()
  })

  it("filters page contributions before choosing single and keyed priority winners", () => {
    const registry = new PluginSlotRegistry()
    registry.declare({ name: "test.parent", kind: "single" })
    registry.declare({ name: "test.child.keyed", kind: "keyed" })

    registry.register({ id: "global-single", slot: "test.parent", priority: 100 }, () => null)
    registry.register(
      { id: "detail-single", slot: "test.parent", priority: 10, page: "detail" },
      () => null
    )
    registry.register(
      { id: "global-keyed", slot: "test.child.keyed", key: "tab", priority: 100 },
      () => null
    )
    registry.register(
      {
        id: "detail-keyed",
        slot: "test.child.keyed",
        key: "tab",
        priority: 10,
        page: "detail",
      },
      () => null
    )

    // Without an active page, retain the original global priority selection.
    expect(registry.select("test.parent")[0]?.id).toBe("detail-single")
    expect(registry.select("test.child.keyed", "tab")[0]?.id).toBe("detail-keyed")

    expect(
      registry.selectForPage("test.parent", undefined, ":home").map((entry) => entry.id)
    ).toEqual(["global-single"])
    expect(
      registry.selectForPage("test.parent", undefined, ":detail").map((entry) => entry.id)
    ).toEqual(["detail-single"])
    expect(
      registry.selectForPage("test.child.keyed", "tab", ":home").map((entry) => entry.id)
    ).toEqual(["global-keyed"])
    expect(
      registry.selectForPage("test.child.keyed", "tab", ":detail").map((entry) => entry.id)
    ).toEqual(["detail-keyed"])
  })

  it("supports slots.inject deferred waiting, unwinding on slot disposal, re-running on redeclaration, and permanent fiber disposal", () => {
    const registry = new PluginSlotRegistry()
    const runtime = new PluginRuntime()
    runtime.context.set("slots", registry)

    const lifecycleLog: string[] = []

    const consumer = definePlugin({
      manifest: {
        id: "example.consumer",
        name: "Consumer",
        version: "1.0.0",
        apiVersion: PLUGIN_API_VERSION,
        kind: "feature",
        entry: "index.js",
      },
      inject: ["slots"],
      apply(ctx) {
        ctx.slots.inject("test.deferred", () => {
          lifecycleLog.push("mount")
          ctx.slots.register({ id: "injected-item", slot: "test.deferred" }, () => "Hi")
          return () => {
            lifecycleLog.push("unmount")
          }
        })
      },
    })

    runtime.register(consumer, "builtin")
    runtime.start(consumer.manifest.id)

    // Slot is not yet declared -> callback waits
    expect(lifecycleLog).toEqual([])
    expect(registry.getSnapshot().contributions).toEqual([])

    // 1st declaration -> callback runs immediately
    const disposeDecl1 = registry.declare({ name: "test.deferred", kind: "list" })
    expect(lifecycleLog).toEqual(["mount"])
    expect(registry.select("test.deferred").map((c) => c.id)).toEqual(["injected-item"])

    // Disposing declaration unwinds returned disposer & clears contributions
    disposeDecl1()
    expect(lifecycleLog).toEqual(["mount", "unmount"])
    expect(registry.getSnapshot().contributions).toEqual([])

    // Redeclaring slot -> callback re-runs cleanly!
    const disposeDecl2 = registry.declare({ name: "test.deferred", kind: "list" })
    expect(lifecycleLog).toEqual(["mount", "unmount", "mount"])
    expect(registry.select("test.deferred").map((c) => c.id)).toEqual(["injected-item"])

    // Stopping consumer fiber permanently unwinds and never re-runs on 3rd declaration
    runtime.stop(consumer.manifest.id)
    expect(lifecycleLog).toEqual(["mount", "unmount", "mount", "unmount"])
    expect(registry.select("test.deferred")).toEqual([])

    disposeDecl2()
    const disposeDecl3 = registry.declare({ name: "test.deferred", kind: "list" })
    expect(lifecycleLog).toEqual(["mount", "unmount", "mount", "unmount"])
    expect(registry.select("test.deferred")).toEqual([])

    disposeDecl3()
    runtime.dispose()
  })

  it("instantiates StoreDefinition once with registrant storage and disposes on registration unwind", async () => {
    const saved = new Map<string, string>()
    const storageService: ScopedPluginService<PluginStorageService> = {
      [PLUGIN_SERVICE_SCOPE](_ctx, manifest) {
        const kv = {
          getItem: async (k: string) => saved.get(`${manifest.id}:${k}`) ?? null,
          setItem: async (k: string, v: string) => {
            saved.set(`${manifest.id}:${k}`, v)
          },
          removeItem: async (k: string) => {
            saved.delete(`${manifest.id}:${k}`)
          },
        }
        return { local: kv, secure: kv }
      },
    }

    const registry = new PluginSlotRegistry()
    const runtime = new PluginRuntime()
    runtime.context.set("storage", storageService)
    runtime.context.set("slots", registry)

    const counterStore = defineStore({
      init: () => ({ value: 1 }),
      persist: { key: "counter" },
      actions: {
        bump(ctx) {
          ctx.set((s) => ({ value: s.value + 1 }))
        },
      },
    })

    const plugin = definePlugin({
      manifest: {
        id: "example.store-slot",
        name: "Store Slot",
        version: "1.0.0",
        apiVersion: PLUGIN_API_VERSION,
        kind: "feature",
        entry: "index.js",
      },
      inject: ["slots"],
      apply(ctx) {
        ctx.slots.register({ id: "root-view", slot: "root", store: counterStore }, () => null)
      },
    })

    runtime.register(plugin, "builtin")
    runtime.start(plugin.manifest.id)

    const entry = registry.select("root")[0]!
    const instance = entry.store as ReturnType<typeof counterStore.create>
    instance.actions.bump()
    expect(instance.source.getSnapshot()).toEqual({ value: 2 })
    await vi.waitFor(() => expect(saved.get("example.store-slot:counter")).toContain("2"))

    runtime.stop(plugin.manifest.id)
    instance.actions.bump()
    // Disposed store ignores further mutations
    expect(instance.source.getSnapshot()).toEqual({ value: 2 })
    runtime.dispose()
  })
})

describe("UIRenderer: ContributionOutlet 4-share synthesis, slot authorization, chain composition & ErrorBoundary", () => {
  it("synthesizes all 4 shares reactively, composes chain slots right-to-left, and enforces child authorization", async () => {
    const dom = mountInteractiveDom()
    activeUnmount = dom.unmount

    const slots = new PluginSlotRegistry()
    const i18n = new PluginI18nRegistry({ defaultLocale: "zh" })
    const runtime = new PluginRuntime()
    runtime.context.set("slots", slots)
    runtime.context.set("i18n", i18n)

    const dict = defineDictionary({
      zh: { header: "标题:{heading}" },
      en: { header: "Title:{heading}" },
    })

    const panelStore = defineStore({
      init: () => ({ count: 10 }),
      actions: {
        increment(ctx) {
          ctx.set((s) => ({ count: s.count + 5 }))
        },
      },
    })

    const badgeSource = createObservableSource(3)
    const seenHookRefs: Array<unknown> = []
    let triggerStoreIncrement!: () => void
    let tryUnauthorizedSlot!: () => void
    let tryWrongMethodOnChain!: () => void
    let rawHooksExposed = false

    slots.declare({ name: "test.parent", kind: "single" })

    const hostPlugin = definePlugin({
      manifest: {
        id: "example.host-card",
        name: "Host Card",
        version: "1.0.0",
        apiVersion: PLUGIN_API_VERSION,
        kind: "feature",
        entry: "index.js",
      },
      inject: ["slots", "i18n"],
      apply(ctx) {
        ctx.i18n.register({
          zh: { fallbackKey: "来自注册表" },
          en: { fallbackKey: "FromRegistry" },
        })

        ctx.slots.register(
          {
            id: "card",
            slot: "test.parent",
            dictionary: dict,
            children: {
              "test.child.list": { kind: "list" },
              "test.child.chain": { kind: "chain" },
              "test.empty.chain": { kind: "chain" },
            },
            store: panelStore,
            inject: () => ({
              staticTag: "V3",
              hooks: {
                badgeCount: badgeSource,
              },
            }),
          },
          (props) => {
            rawHooksExposed = "hooks" in (props as Record<string, unknown>)
            seenHookRefs.push(props.useBadgeCount)
            triggerStoreIncrement = props.actions.increment
            tryUnauthorizedSlot = () => {
              ;(props.renderSlot as (name: string) => unknown)("root")
            }
            tryWrongMethodOnChain = () => {
              ;(props.renderSlot as (name: string) => unknown)("test.child.chain")
            }

            const count = props.useStore((s) => s.count)
            const badges = props.useBadgeCount((n) => n * 2)
            const fallbackTranslated = (props.t as (k: string) => string)("fallbackKey")

            return (
              <div>
                <span>
                  {props.t("header", { heading: props.heading })}|{props.locale}|
                  {fallbackTranslated}|{props.staticTag}|store:{count}|badge:{badges}
                </span>
                <section>{props.renderSlot("test.child.list", { prefix: "item" })}</section>
                <article>
                  {props.renderSlotChain(
                    "test.child.chain",
                    { tag: "wrap" },
                    <em>{props.renderSlotChain("test.empty.chain", "CORE")}</em>
                  )}
                </article>
              </div>
            )
          }
        )

        // List children in ascending order
        ctx.slots.register({ id: "second", slot: "test.child.list", order: 20 }, (p) => (
          <b>{p.prefix}-2</b>
        ))
        ctx.slots.register({ id: "first", slot: "test.child.list", order: 10 }, (p) => (
          <b>{p.prefix}-1</b>
        ))

        // Chain children: order 10 (outer) wraps order 20 (inner) right-to-left around fallback!
        ctx.slots.register({ id: "inner-chain", slot: "test.child.chain", order: 20 }, (p) => (
          <span>
            [inner:{p.tag}]{p.children}[/inner]
          </span>
        ))
        ctx.slots.register({ id: "outer-chain", slot: "test.child.chain", order: 10 }, (p) => (
          <span>
            [outer:{p.tag}]{p.children}[/outer]
          </span>
        ))
      },
    })

    runtime.register(hostPlugin, "builtin")
    runtime.start(hostPlugin.manifest.id)

    const entry = slots.select("test.parent")[0]!
    await dom.render(
      <ContributionOutlet entry={entry} owner={{ heading: "课表" }} slots={slots} i18n={i18n} />
    )

    expect(rawHooksExposed).toBe(false)
    expect(dom.container.textContent).toContain("标题:课表|zh|来自注册表|V3|store:10|badge:6")
    expect(dom.container.textContent).toContain("item-1item-2")
    expect(dom.container.textContent).toContain("[outer:wrap][inner:wrap]CORE[/inner][/outer]")

    // Unauthorized slot and wrong render method throw loud!
    expect(() => tryUnauthorizedSlot()).toThrow("not authorized to render slot")
    expect(() => tryWrongMethodOnChain()).toThrow("must use renderSlotChain")

    // Mutate store, observable hook, and i18n locale -> live reactive DOM updates!
    await act(async () => {
      triggerStoreIncrement()
      badgeSource.set(7)
      i18n.setLocale("en")
    })

    expect(dom.container.textContent).toContain("Title:课表|en|FromRegistry|V3|store:15|badge:14")
    // Hook function reference is cached per ObservableSource across renders
    expect(seenHookRefs.length).toBeGreaterThanOrEqual(2)
    expect(seenHookRefs[0]).toBe(seenHookRefs[1])

    activeUnmount = undefined
    await dom.unmount()
    runtime.dispose()
  })

  it("renders pages, settings categories, and widget-like contributions uniformly and isolates crashes via ErrorBoundary", async () => {
    const dom = mountInteractiveDom()
    activeUnmount = dom.unmount

    const ui = new PluginUIRegistry()
    const settings = new PluginSettingsRegistry()
    const runtime = new PluginRuntime()
    runtime.context.set("ui", ui)
    runtime.context.set("settings", settings)

    const plugin = definePlugin({
      manifest: {
        id: "example.uniform",
        name: "Uniform",
        version: "1.0.0",
        apiVersion: PLUGIN_API_VERSION,
        kind: "feature",
        entry: "index.js",
      },
      inject: ["ui", "settings"],
      apply(ctx) {
        ctx.ui.registerPage({ id: "p1" }, (props) => <div>page:{props.locale}</div>)
        ctx.settings.registerCategory({ id: "c1", icon: () => null }, (props) => (
          <div>cat:{props.locale}</div>
        ))
      },
    })

    runtime.register(plugin, "builtin")
    runtime.start(plugin.manifest.id)

    const pageEntry = ui.findPage("example.uniform", "p1")!
    const catEntry = settings.getSnapshot()[0]!
    const overviewWidgetLike = {
      id: "w1",
      pluginId: "example.uniform",
      component: ((props: { locale: string }) => <div>widget:{props.locale}</div>) as never,
    }

    const staticMarkup = renderToStaticMarkup(
      <div>
        <ContributionOutlet entry={pageEntry} />
        <ContributionOutlet entry={catEntry} />
        <ContributionOutlet entry={overviewWidgetLike} />
      </div>
    )
    expect(staticMarkup).toBe("<div><div>page:zh</div><div>cat:zh</div><div>widget:zh</div></div>")

    // Verify per-entry ErrorBoundary catches crashing contribution without unmounting siblings
    const onError = vi.fn()
    const crashingEntry = {
      id: "boom",
      pluginId: "example.crash",
      component: (() => {
        throw new Error("contribution boom")
      }) as never,
    }

    const prevConsoleError = console.error
    console.error = () => {}
    try {
      await dom.render(
        <div>
          <span>sibling-alive</span>
          <ContributionOutlet
            entry={crashingEntry}
            errorFallback={<span>fallback-shown</span>}
            onError={onError}
          />
        </div>
      )
    } finally {
      console.error = prevConsoleError
    }

    expect(onError).toHaveBeenCalledOnce()
    expect(dom.container.textContent).toBe("sibling-alivefallback-shown")
    activeUnmount = undefined
    await dom.unmount()
    runtime.dispose()
  })

  it("distinguishes missing keyed slot contributions from panel rendering errors", async () => {
    const dom = mountInteractiveDom()
    activeUnmount = dom.unmount

    const slots = new PluginSlotRegistry()
    const runtime = new PluginRuntime()
    runtime.context.set("slots", slots)
    let removeCrash = () => {}

    const plugin = definePlugin({
      manifest: {
        id: "example.slot-error-fallback",
        name: "Slot error fallback",
        version: "1.0.0",
        apiVersion: PLUGIN_API_VERSION,
        kind: "feature",
        entry: "index.js",
      },
      inject: ["slots"],
      apply(ctx) {
        ctx.slots.register(
          {
            id: "parent",
            slot: "root",
            children: { "test.child.keyed": { kind: "keyed" } },
          },
          (props) => (
            <section>
              {props.renderSlot(
                "test.child.keyed",
                {},
                {
                  key: "settings",
                  fallback: <span>category-missing</span>,
                  errorFallback: <span>panel-error</span>,
                }
              )}
            </section>
          )
        )
        removeCrash = ctx.slots.register(
          { id: "crash", slot: "test.child.keyed", key: "settings" },
          () => {
            throw new Error("panel crashed")
          }
        )
      },
    })
    runtime.register(plugin, "builtin")
    await runtime.startAndWait(plugin.manifest.id)

    const previousConsoleError = console.error
    console.error = () => {}
    try {
      await dom.render(<ContributionOutlet entry={slots.select("root")[0]!} slots={slots} />)
    } finally {
      console.error = previousConsoleError
    }
    expect(dom.container.textContent).toBe("panel-error")

    await act(async () => removeCrash())
    expect(dom.container.textContent).toBe("category-missing")

    activeUnmount = undefined
    await dom.unmount()
    runtime.dispose()
  })

  it("remounts dedicated target fibers cleanly when ContributionOutlet switches entries with different hook counts without an outer key", async () => {
    const dom = mountInteractiveDom()
    activeUnmount = dom.unmount

    const ui = new PluginUIRegistry()
    const runtime = new PluginRuntime()
    runtime.context.set("ui", ui)

    const lifecycleEvents: string[] = []
    let mutatePageALocalState!: (next: string) => void

    const pageBStore = defineStore({
      init: () => ({ step: 42 }),
      actions: {},
    })

    const plugin = definePlugin({
      manifest: {
        id: "example.switch",
        name: "Switch",
        version: "1.0.0",
        apiVersion: PLUGIN_API_VERSION,
        kind: "feature",
        entry: "index.js",
      },
      inject: ["ui"],
      apply(ctx) {
        // pageA uses 2 useState hooks + 1 useEffect hook
        ctx.ui.registerPage({ id: "pageA" }, (props) => {
          const [draft, setDraft] = useState("initial-A")
          const [extra] = useState(7)
          mutatePageALocalState = setDraft
          useEffect(() => {
            lifecycleEvents.push("mount:A")
            return () => {
              lifecycleEvents.push("unmount:A")
            }
          }, [])
          return (
            <div>
              A:{draft}:{extra}:{props.locale}
            </div>
          )
        })

        // pageB uses 0 useState hooks + 1 store hook + 1 useEffect hook (different hook signature!)
        ctx.ui.registerPage({ id: "pageB", store: pageBStore }, (props) => {
          const step = props.useStore((s) => s.step)
          useEffect(() => {
            lifecycleEvents.push("mount:B")
            return () => {
              lifecycleEvents.push("unmount:B")
            }
          }, [])
          return <div>B:{step}</div>
        })
      },
    })

    runtime.register(plugin, "builtin")
    runtime.start(plugin.manifest.id)

    const pageA = ui.findPage("example.switch", "pageA")!
    const pageB = ui.findPage("example.switch", "pageB")!

    // Render pageA via unkeyed ContributionOutlet and mutate its local state
    await dom.render(<ContributionOutlet entry={pageA} />)
    expect(dom.container.textContent).toBe("A:initial-A:7:zh")
    expect(lifecycleEvents).toEqual(["mount:A"])

    await act(async () => {
      mutatePageALocalState("dirty-A")
    })
    expect(dom.container.textContent).toBe("A:dirty-A:7:zh")

    // Switch same unkeyed ContributionOutlet to pageB -> unmounts A cleanly and mounts B with zero hook mismatch!
    await dom.render(<ContributionOutlet entry={pageB} />)
    expect(dom.container.textContent).toBe("B:42")
    expect(lifecycleEvents).toEqual(["mount:A", "unmount:A", "mount:B"])

    // Switch back to pageA -> fresh remount resets local state back to "initial-A"
    await dom.render(<ContributionOutlet entry={pageA} />)
    expect(dom.container.textContent).toBe("A:initial-A:7:zh")
    expect(lifecycleEvents).toEqual(["mount:A", "unmount:A", "mount:B", "unmount:B", "mount:A"])

    activeUnmount = undefined
    await dom.unmount()
    expect(lifecycleEvents).toEqual([
      "mount:A",
      "unmount:A",
      "mount:B",
      "unmount:B",
      "mount:A",
      "unmount:A",
    ])
    runtime.dispose()
  })
})

describe("OrahakoApp root component (root slot, shell selection/fallback, KernelRecovery & theme CSS)", () => {
  it("selects shells, falls back to default shell when selected shell crashes, applies theme CSS, and honors 'root' slot override", async () => {
    const dom = mountInteractiveDom()
    activeUnmount = dom.unmount

    let shouldCrashAltShell = false
    let selectShellFn: ((id?: string) => void) | undefined

    const defaultShellPlugin = definePlugin({
      manifest: {
        id: "orahako.shell.default",
        name: "Default Shell",
        version: "1.0.0",
        apiVersion: PLUGIN_API_VERSION,
        kind: "shell",
        entry: "index.js",
      },
      inject: ["ui"],
      apply(ctx) {
        ctx.ui.registerShell({ id: "main", name: "Default", supportsThemes: true }, (props) => {
          selectShellFn = props.selectShell
          return <div data-shell="default">DefaultShell:{props.children}</div>
        })
        ctx.ui.registerTheme({
          id: "sakura",
          name: "Sakura",
          css: ":root { --primary: hotpink; }",
        })
      },
    })

    const altShellPlugin = definePlugin({
      manifest: {
        id: "orahako.shell.alt",
        name: "Alt Shell",
        version: "1.0.0",
        apiVersion: PLUGIN_API_VERSION,
        kind: "shell",
        entry: "index.js",
      },
      inject: ["ui"],
      apply(ctx) {
        ctx.ui.registerShell({ id: "pro", name: "Pro" }, (props) => {
          if (shouldCrashAltShell) {
            throw new Error("Alt shell exploded")
          }
          selectShellFn = props.selectShell
          return <div data-shell="alt">AltShell:{props.children}</div>
        })
      },
    })

    const rootOverridePlugin = definePlugin({
      manifest: {
        id: "orahako.root.override",
        name: "Root Override",
        version: "1.0.0",
        apiVersion: PLUGIN_API_VERSION,
        kind: "feature",
        entry: "index.js",
      },
      inject: ["slots"],
      apply(ctx) {
        ctx.slots.register({ id: "takeover", slot: "root" }, () => <div>RootSlotTakeover</div>)
      },
    })

    const source: CompositionSource = {
      appVersion: "0.16.0",
      appBuild: "test-1",
      composition: {
        id: "test.app",
        version: 1,
        defaults: {
          shell: "orahako.shell.default:main",
        },
        plugins: [
          { id: "orahako.runtime.slots", protected: true },
          { id: "orahako.runtime.ui", protected: true },
          { id: "orahako.runtime.i18n", protected: true },
          { id: "orahako.shell.default", protected: true },
          { id: "orahako.shell.alt" },
          { id: "orahako.root.override", disabled: true },
        ],
      },
      plugins: [
        slotRegistryPlugin,
        uiRegistryPlugin,
        i18nRegistryPlugin,
        defaultShellPlugin,
        altShellPlugin,
        rootOverridePlugin,
      ],
    }

    const host = new PluginHost(source, { platformModules: {} })
    await host.bootstrap()

    await dom.render(<OrahakoApp host={host}>PAGE_BODY</OrahakoApp>)

    // Default shell renders, but no theme is injected until the host preference selects one.
    expect(dom.container.textContent).toContain("DefaultShell:PAGE_BODY")
    expect(dom.container.toHtml()).not.toContain("data-plugin-theme")

    // The host preference is the single theme source; a registered non-empty theme is not auto-applied.
    await act(async () => {
      host.preferences.setActiveTheme("orahako.shell.default:sakura")
    })
    expect(dom.container.toHtml()).toContain(
      '<style data-plugin-theme="orahako.shell.default:sakura">:root { --primary: hotpink; }</style>'
    )

    // Clearing the preference removes the theme again.
    await act(async () => {
      host.preferences.setActiveTheme("")
    })
    expect(dom.container.toHtml()).not.toContain("data-plugin-theme")

    // OrahakoApp subscribes to preferences.state, so an external shell change applies immediately.
    await act(async () => {
      host.preferences.setActiveShell("orahako.shell.alt:pro")
    })
    expect(dom.container.textContent).toContain("AltShell:PAGE_BODY")

    // Switch back to the default shell via the shell-provided callback.
    await act(async () => {
      selectShellFn?.()
    })
    expect(dom.container.textContent).toContain("DefaultShell:PAGE_BODY")

    // Switch to alt shell via selectShell
    await act(async () => {
      selectShellFn?.("orahako.shell.alt:pro")
    })
    expect(host.preferences.getActiveShell()).toBe("orahako.shell.alt:pro")
    expect(dom.container.textContent).toContain("AltShell:PAGE_BODY")

    // Force alt shell to crash on next render -> ShellErrorBoundary automatically falls back to default shell and resets preference!
    shouldCrashAltShell = true
    const prevErr = console.error
    console.error = () => {}
    try {
      await dom.render(<OrahakoApp host={host}>CRASH_TEST</OrahakoApp>)
    } finally {
      console.error = prevErr
    }
    expect(dom.container.textContent).toContain("DefaultShell:CRASH_TEST")
    expect(host.preferences.getActiveShell()).toBeUndefined()

    // Enabling 'root' slot contribution takes precedence over shells
    await act(async () => {
      await host.enable("orahako.root.override")
    })
    expect(dom.container.textContent).toContain("RootSlotTakeover")

    activeUnmount = undefined
    await dom.unmount()
    host.dispose()
  })

  it("renders KernelRecovery when no shells or root contributions are registered", async () => {
    const dom = mountInteractiveDom()
    activeUnmount = dom.unmount

    const source: CompositionSource = {
      appVersion: "0.16.0",
      appBuild: "test-empty",
      composition: {
        id: "test.empty",
        version: 1,
        defaults: {},
        plugins: [
          { id: "orahako.runtime.slots", protected: true },
          { id: "orahako.runtime.ui", protected: true },
        ],
      },
      plugins: [slotRegistryPlugin, uiRegistryPlugin],
    }

    const host = new PluginHost(source, { platformModules: {} })
    await host.bootstrap()

    await dom.render(<OrahakoApp host={host} />)
    expect(dom.container.toHtml()).toContain("data-kernel-recovery")
    expect(dom.container.textContent).toContain("应用界面未能加载")

    activeUnmount = undefined
    await dom.unmount()
    host.dispose()
  })

  it("automatically resolves active pages, canonicalizes ?route=, redirects root landing, and localizes empty/crash states when children is omitted", async () => {
    const dom = mountInteractiveDom()
    activeUnmount = dom.unmount

    const shellPlugin = definePlugin({
      manifest: {
        id: "orahako.shell.test",
        name: "Test Shell",
        version: "1.0.0",
        apiVersion: PLUGIN_API_VERSION,
        kind: "shell",
        entry: "index.js",
      },
      inject: ["ui"],
      apply(ctx) {
        ctx.ui.registerShell({ id: "default", name: "Default" }, (props) => (
          <div data-shell="host">{props.children}</div>
        ))
      },
    })

    const pagesDict = defineDictionary({
      zh: { home: "首页内容", profile: "个人资料:{tab}" },
      en: { home: "HomeContent", profile: "ProfileView:{tab}" },
    })

    const pagesPlugin = definePlugin({
      manifest: {
        id: "example.pages",
        name: "Pages",
        version: "1.0.0",
        apiVersion: PLUGIN_API_VERSION,
        kind: "feature",
        entry: "index.js",
      },
      inject: ["ui", "router"],
      apply(ctx) {
        ctx.ui.registerPage(
          {
            id: "home",
            route: "home",
            primary: true,
            requiresProvider: false,
            dictionary: pagesDict,
          },
          (props) => <div>{props.t("home")}</div>
        )
        ctx.ui.registerPage(
          {
            id: "profile",
            route: "profile",
            requiresProvider: false,
            dictionary: pagesDict,
            inject: () => ({
              hooks: {
                location: ctx.router.current,
              },
            }),
          },
          (props) => {
            const loc = props.useLocation()
            return <div>{props.t("profile", { tab: loc.params.tab ?? "none" })}</div>
          }
        )
        ctx.ui.registerPage(
          {
            id: "crash",
            route: "crash",
            requiresProvider: false,
          },
          () => {
            throw new Error("page exploded")
          }
        )
      },
    })

    const source: CompositionSource = {
      appVersion: "0.16.0",
      appBuild: "test-auto-page",
      composition: {
        id: "test.auto-page",
        version: 1,
        defaults: {
          shell: "orahako.shell.test:default",
          landing: "home",
        },
        plugins: [
          { id: "orahako.runtime.slots", protected: true },
          { id: "orahako.runtime.ui", protected: true },
          { id: "orahako.runtime.i18n", protected: true },
          { id: "orahako.runtime.router", protected: true, config: { initialHref: "/" } },
          { id: "orahako.runtime.navigation", protected: true },
          { id: "orahako.shell.test", protected: true },
          { id: "example.pages" },
        ],
      },
      plugins: [
        slotRegistryPlugin,
        uiRegistryPlugin,
        i18nRegistryPlugin,
        routerRuntimePlugin,
        navigationRuntimePlugin,
        shellPlugin,
        pagesPlugin,
      ],
    }

    const host = new PluginHost(source, { platformModules: {} })
    await host.bootstrap()
    const router = host.runtime.context.get("router") as PluginRouter

    // 1. Omitted children at `/` redirects to `navigation.landing("home")` and renders `home` page!
    await dom.render(<OrahakoApp host={host} />)
    expect(dom.container.textContent).toContain("首页内容")
    expect(router.current.getSnapshot().href).toBe("/?plugin=example.pages&page=home")

    // 2. Navigating to semantic `?route=profile&tab=security` canonicalizes via router.replace preserving params!
    await act(async () => {
      router.push("/?route=profile&tab=security")
    })
    expect(dom.container.textContent).toContain("个人资料:security")
    expect(router.current.getSnapshot().href).toBe(
      "/?plugin=example.pages&page=profile&tab=security"
    )

    // 3. Navigating to missing page shows localized unavailable empty state (zh -> en)
    await act(async () => {
      router.push("/?plugin=missing.plugin&page=nope")
    })
    expect(dom.container.textContent).toContain("插件页面不可用")
    await act(async () => {
      host.i18n?.setLocale("en")
    })
    expect(dom.container.textContent).toContain("Plugin page unavailable")

    // 4. Crashing page is caught by ContributionOutlet errorFallback without crashing the shell!
    const prevErr = console.error
    console.error = () => {}
    try {
      await act(async () => {
        router.push("/?route=crash")
      })
    } finally {
      console.error = prevErr
    }
    expect(dom.container.toHtml()).toContain('data-shell="host"')
    expect(dom.container.textContent).toContain("Plugin page failed")

    activeUnmount = undefined
    await dom.unmount()
    host.dispose()
  })

  it("rejects explicit ?plugin&page deep links that bypass provider/capability filters", async () => {
    const dom = mountInteractiveDom()
    activeUnmount = dom.unmount

    const shellPlugin = definePlugin({
      manifest: {
        id: "orahako.shell.gate",
        name: "Gate Shell",
        version: "1.0.0",
        apiVersion: PLUGIN_API_VERSION,
        kind: "shell",
        entry: "index.js",
      },
      inject: ["ui"],
      apply(ctx) {
        ctx.ui.registerShell({ id: "default", name: "Default" }, (props) => (
          <div data-shell="gate">{props.children}</div>
        ))
      },
    })

    const pagesPlugin = definePlugin({
      manifest: {
        id: "example.gated",
        name: "Gated",
        version: "1.0.0",
        apiVersion: PLUGIN_API_VERSION,
        kind: "feature",
        entry: "index.js",
      },
      inject: ["ui"],
      apply(ctx) {
        ctx.ui.registerPage({ id: "open", route: "open", requiresProvider: false }, () => (
          <div>OpenPage</div>
        ))
        ctx.ui.registerPage({ id: "secret", route: "secret", requiresProvider: true }, () => (
          <div>SecretPage</div>
        ))
      },
    })

    const policyPlugin = definePlugin({
      manifest: {
        id: "example.provider-policy",
        name: "Provider Policy",
        version: "1.0.0",
        apiVersion: PLUGIN_API_VERSION,
        kind: "runtime",
        entry: "index.js",
      },
      inject: ["navigation"],
      apply(ctx) {
        ctx.navigation.registerFilter((entry) => entry.requiresProvider === false)
      },
    })

    const source: CompositionSource = {
      appVersion: "0.16.0",
      appBuild: "test-gated-deeplink",
      composition: {
        id: "test.gated-deeplink",
        version: 1,
        defaults: { shell: "orahako.shell.gate:default" },
        plugins: [
          { id: "orahako.runtime.slots", protected: true },
          { id: "orahako.runtime.ui", protected: true },
          { id: "orahako.runtime.router", protected: true, config: { initialHref: "/" } },
          { id: "orahako.runtime.navigation", protected: true },
          { id: "orahako.shell.gate", protected: true },
          { id: "example.gated" },
          { id: "example.provider-policy" },
        ],
      },
      plugins: [
        slotRegistryPlugin,
        uiRegistryPlugin,
        routerRuntimePlugin,
        navigationRuntimePlugin,
        shellPlugin,
        pagesPlugin,
        policyPlugin,
      ],
    }

    const host = new PluginHost(source, { platformModules: {} })
    await host.bootstrap()
    const router = host.runtime.context.get("router") as PluginRouter

    await dom.render(<OrahakoApp host={host} />)
    await act(async () => {
      router.push("/?plugin=example.gated&page=secret")
    })
    expect(dom.container.textContent).toContain("插件页面不可用")
    expect(dom.container.textContent).not.toContain("SecretPage")

    await act(async () => {
      router.push("/?plugin=example.gated&page=open")
    })
    expect(dom.container.textContent).toContain("OpenPage")

    activeUnmount = undefined
    await dom.unmount()
    host.dispose()
  })

  it("allows multi-window shells to render multiple pages concurrently via renderPage with isolated error boundaries", async () => {
    const dom = mountInteractiveDom()
    activeUnmount = dom.unmount

    const multiWindowShell = definePlugin({
      manifest: {
        id: "orahako.shell.multi",
        name: "Multi Window Shell",
        version: "1.0.0",
        apiVersion: PLUGIN_API_VERSION,
        kind: "shell",
        entry: "index.js",
      },
      inject: ["ui"],
      apply(ctx) {
        ctx.ui.registerShell({ id: "multi", name: "Multi" }, ({ renderPage }) => (
          <div data-shell="multi">
            <div data-win="a">{renderPage("example.multi", "alpha")}</div>
            <div data-win="b">{renderPage("example.multi", "beta")}</div>
            <div data-win="c">
              {renderPage("example.multi", "boom", { fallback: <span>WindowFallback</span> })}
            </div>
            <div data-win="missing">
              {renderPage("example.multi", "missing", { fallback: <span>MissingFallback</span> })}
            </div>
          </div>
        ))
      },
    })

    const pagesPlugin = definePlugin({
      manifest: {
        id: "example.multi",
        name: "Multi Pages",
        version: "1.0.0",
        apiVersion: PLUGIN_API_VERSION,
        kind: "feature",
        entry: "index.js",
      },
      inject: ["ui"],
      apply(ctx) {
        ctx.ui.registerPage({ id: "alpha" }, () => <span>AlphaWindow</span>)
        ctx.ui.registerPage({ id: "beta" }, () => <span>BetaWindow</span>)
        ctx.ui.registerPage({ id: "boom" }, () => {
          throw new Error("window exploded")
        })
      },
    })

    const source: CompositionSource = {
      appVersion: "0.16.0",
      appBuild: "test-multi-window",
      composition: {
        id: "test.multi-window",
        version: 1,
        defaults: { shell: "orahako.shell.multi:multi" },
        plugins: [
          { id: "orahako.runtime.slots", protected: true },
          { id: "orahako.runtime.ui", protected: true },
          { id: "orahako.runtime.router", protected: true, config: { initialHref: "/" } },
          { id: "orahako.runtime.navigation", protected: true },
          { id: "orahako.shell.multi", protected: true },
          { id: "example.multi" },
        ],
      },
      plugins: [
        slotRegistryPlugin,
        uiRegistryPlugin,
        routerRuntimePlugin,
        navigationRuntimePlugin,
        multiWindowShell,
        pagesPlugin,
      ],
    }

    const host = new PluginHost(source, { platformModules: {} })
    await host.bootstrap()

    const prevErr = console.error
    console.error = () => {}
    try {
      await dom.render(<OrahakoApp host={host} />)
    } finally {
      console.error = prevErr
    }

    expect(dom.container.textContent).toContain("AlphaWindow")
    expect(dom.container.textContent).toContain("BetaWindow")
    expect(dom.container.textContent).toContain("WindowFallback")
    expect(dom.container.textContent).toContain("MissingFallback")

    activeUnmount = undefined
    await dom.unmount()
    host.dispose()
  })

  it("wraps pages that declare pullRefresh in the host gesture surface; pages without it stay unwrapped", async () => {
    const dom = mountInteractiveDom()
    activeUnmount = dom.unmount

    const shellPlugin = definePlugin({
      manifest: {
        id: "orahako.shell.ptr",
        name: "PTR Shell",
        version: "1.0.0",
        apiVersion: PLUGIN_API_VERSION,
        kind: "shell",
        entry: "index.js",
      },
      inject: ["ui"],
      apply(ctx) {
        ctx.ui.registerShell({ id: "default", name: "Default" }, (props) => (
          <div data-shell="host">{props.children}</div>
        ))
      },
    })
    const pagesPlugin = definePlugin({
      manifest: {
        id: "example.ptr-pages",
        name: "PTR Pages",
        version: "1.0.0",
        apiVersion: PLUGIN_API_VERSION,
        kind: "feature",
        entry: "index.js",
        inject: ["ui"],
      },
      inject: ["ui"] as const,
      apply(ctx) {
        ctx.ui.registerPage(
          {
            id: "feed",
            route: "feed",
            primary: true,
            requiresProvider: false,
            pullRefresh: { onRefresh: () => {} },
          },
          () => <p>FEED</p>
        )
        ctx.ui.registerPage(
          {
            id: "canvas",
            route: "canvas",
            requiresProvider: false,
            pullRefresh: { onRefresh: () => {}, gesture: false },
          },
          () => <p>CANVAS</p>
        )
        ctx.ui.registerPage({ id: "static", route: "static", requiresProvider: false }, () => (
          <p>STATIC</p>
        ))
      },
    })

    const source: CompositionSource = {
      appVersion: "0.16.0",
      appBuild: "test-ptr-page",
      composition: {
        id: "test.ptr-page",
        version: 1,
        defaults: { shell: "orahako.shell.ptr:default", landing: "feed" },
        plugins: [
          { id: "orahako.runtime.slots", protected: true },
          { id: "orahako.runtime.ui", protected: true },
          { id: "orahako.runtime.i18n", protected: true },
          { id: "orahako.runtime.router", protected: true, config: { initialHref: "/" } },
          { id: "orahako.runtime.navigation", protected: true },
          { id: "orahako.shell.ptr", protected: true },
          { id: "example.ptr-pages" },
        ],
      },
      plugins: [
        slotRegistryPlugin,
        uiRegistryPlugin,
        i18nRegistryPlugin,
        routerRuntimePlugin,
        navigationRuntimePlugin,
        shellPlugin,
        pagesPlugin,
      ],
    }
    const host = new PluginHost(source, { platformModules: {} })
    await host.bootstrap()

    await dom.render(<OrahakoApp host={host} />)
    const html = (): string => dom.container.toHtml()
    expect(html()).toContain("FEED")
    expect(html()).toContain('data-ptr-root=""')
    // No haptics service is registered: the surface must still mount without throwing.
    expect(html()).toContain('data-ptr-state="idle"')

    const router = host.runtime.context.get("router") as PluginRouter
    await act(async () => {
      router.push("/?route=canvas")
    })
    expect(html()).toContain("CANVAS")
    expect(html()).not.toContain("data-ptr-root")
    expect(host.ui?.findPage("example.ptr-pages", "canvas")?.pullRefresh?.gesture).toBe(false)

    await act(async () => {
      router.push("/?route=static")
    })
    expect(html()).toContain("STATIC")
    expect(html()).not.toContain("data-ptr-root")

    activeUnmount = undefined
    await dom.unmount()
    host.dispose()
  })

  it("applies active-page filtering to root takeover and chain slots during SSR", () => {
    const slots = new PluginSlotRegistry()
    slots.register(
      {
        id: "takeover",
        slot: "root",
        children: {
          "test.child.list": { kind: "list" },
          "test.empty.chain": { kind: "chain" },
        },
      },
      (props) => (
        <div>
          {props.renderSlot("test.child.list", { prefix: "item" })}
          <section>{props.renderSlotChain("test.empty.chain", "BASE")}</section>
        </div>
      )
    )
    slots.register({ id: "global-action", slot: "test.child.list" }, () => (
      <span>GLOBAL_ACTION</span>
    ))
    slots.register({ id: "detail-action", slot: "test.child.list", page: "detail" }, () => (
      <span>DETAIL_ACTION</span>
    ))
    slots.register({ id: "global-chain", slot: "test.empty.chain" }, (props) => (
      <span>GLOBAL_CHAIN{props.children}</span>
    ))
    slots.register({ id: "detail-chain", slot: "test.empty.chain", page: "detail" }, (props) => (
      <span>DETAIL_CHAIN{props.children}</span>
    ))

    const homePage = {
      id: "home",
      pluginId: "example.pages",
      route: "home",
      component: () => null,
      generation: 1,
    }
    const uiSource = createObservableSource({
      pages: [homePage],
      navigation: [],
      themes: [],
      shells: [],
    })
    const host = {
      composition: { id: "test.root-ssr", version: 1, defaults: {}, plugins: [] },
      slots,
      ui: {
        state: uiSource,
        getSnapshot: uiSource.getSnapshot,
        subscribe: uiSource.subscribe,
        findPage: (pluginId: string, pageId: string) =>
          pluginId === homePage.pluginId && pageId === homePage.id ? homePage : undefined,
        findNavigation: () => undefined,
      },
      router: {
        current: createObservableSource(parseRouteLocation("/?route=home")),
        push: vi.fn(),
        replace: vi.fn(),
      },
      navigation: {
        state: createObservableSource(0),
        resolve: (id: string) =>
          id === "home" ? { pluginId: "example.pages", pageId: "home", source: "page" } : undefined,
        landing: () => "",
      },
    }

    const markup = renderToStaticMarkup(<OrahakoApp host={host as never} />)
    expect(markup).toContain("GLOBAL_ACTION")
    expect(markup).toContain("GLOBAL_CHAINBASE")
    expect(markup).not.toContain("DETAIL_ACTION")
    expect(markup).not.toContain("DETAIL_CHAIN")
  })

  it("mounts page-scoped slot contributions only while their owning page is active and activates lazy plugins on navigation", async () => {
    const dom = mountInteractiveDom()
    activeUnmount = dom.unmount

    let pageBHeaderMounts = 0
    let lazyLoaded = 0

    const shellPlugin = definePlugin({
      manifest: {
        id: "orahako.shell.scoped-header",
        name: "Scoped Header Shell",
        version: "1.0.0",
        apiVersion: PLUGIN_API_VERSION,
        kind: "shell",
        entry: "index.js",
      },
      inject: ["ui"],
      apply(ctx) {
        ctx.ui.registerShell(
          {
            id: "default",
            name: "Default",
            children: { "shell.header.actions": { kind: "list" } },
          },
          (props) => (
            <div>
              <header>{props.renderSlot("shell.header.actions")}</header>
              <main>{props.children}</main>
            </div>
          )
        )
      },
    })

    const eagerPagesPlugin = definePlugin({
      manifest: {
        id: "example.eager",
        name: "Eager",
        version: "1.0.0",
        apiVersion: PLUGIN_API_VERSION,
        kind: "feature",
        entry: "index.js",
      },
      inject: ["ui", "slots"],
      apply(ctx) {
        ctx.ui.registerPage({ id: "home", route: "home", primary: true }, () => (
          <div>HOME_PAGE</div>
        ))
        ctx.ui.registerPage({ id: "detail", route: "detail" }, () => <div>DETAIL_PAGE</div>)
        ctx.slots.inject("shell.header.actions", () =>
          ctx.slots.register(
            { id: "detail-action", slot: "shell.header.actions", page: "detail" },
            () => {
              useEffect(() => {
                pageBHeaderMounts += 1
              }, [])
              return <span>DETAIL_HEADER_ACTION</span>
            }
          )
        )
      },
    })

    const realLazyPlugin = definePlugin({
      manifest: {
        id: "example.lazy",
        name: "Lazy",
        version: "1.0.0",
        apiVersion: PLUGIN_API_VERSION,
        kind: "feature",
        entry: "index.js",
      },
      inject: ["ui"],
      apply(ctx) {
        ctx.ui.registerPage({ id: "index", route: "lazy" }, () => <div>LAZY_REAL_CONTENT</div>)
      },
    })

    const lazyPlugin = (await import("@orahako/sdk")).defineLazyPlugin({
      manifest: realLazyPlugin.manifest,
      pages: [{ id: "index", route: "lazy", title: "Lazy" }],
      async load() {
        lazyLoaded += 1
        return realLazyPlugin
      },
    })

    const host = new PluginHost(
      {
        appVersion: "0.17.0",
        appBuild: "test-scoped-lazy",
        composition: {
          id: "test.scoped-lazy",
          version: 1,
          defaults: { shell: "orahako.shell.scoped-header:default", landing: "home" },
          plugins: [
            { id: "orahako.runtime.slots", protected: true },
            { id: "orahako.runtime.ui", protected: true },
            { id: "orahako.runtime.i18n", protected: true },
            { id: "orahako.runtime.router", protected: true, config: { initialHref: "/" } },
            { id: "orahako.runtime.navigation", protected: true },
            { id: "orahako.shell.scoped-header", protected: true },
            { id: "example.eager" },
            { id: "example.lazy" },
          ],
        },
        plugins: [
          slotRegistryPlugin,
          uiRegistryPlugin,
          i18nRegistryPlugin,
          routerRuntimePlugin,
          navigationRuntimePlugin,
          shellPlugin,
          eagerPagesPlugin,
          lazyPlugin,
        ],
      },
      { platformModules: {} }
    )
    await host.bootstrap()
    await dom.render(<OrahakoApp host={host} />)

    const html = (): string => dom.container.toHtml()
    expect(html()).toContain("HOME_PAGE")
    expect(html()).not.toContain("DETAIL_HEADER_ACTION")
    expect(pageBHeaderMounts).toBe(0)
    expect(lazyLoaded).toBe(0)

    const router = host.runtime.context.get("router") as PluginRouter
    await act(async () => {
      router.push("/?route=detail")
    })
    expect(html()).toContain("DETAIL_PAGE")
    expect(html()).toContain("DETAIL_HEADER_ACTION")
    expect(pageBHeaderMounts).toBe(1)

    await act(async () => {
      router.push("/?route=lazy")
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(lazyLoaded).toBe(1)
    expect(html()).toContain("LAZY_REAL_CONTENT")
    expect(html()).not.toContain("DETAIL_HEADER_ACTION")

    activeUnmount = undefined
    await dom.unmount()
    await host.dispose()
  })
})

/** Dynamic widgets contributed by plugins: `plugin:<pluginId>:<widgetId>`. */
export type PluginOverviewWidgetId = `plugin:${string}:${string}`
export type OverviewWidgetId = PluginOverviewWidgetId
export type OverviewRegion = "summary" | "content"
export type OverviewDesktopColumn = "auto" | "left" | "right" | "full"

/** The subset of a registered plugin widget the layout algorithms need. */
export interface DynamicOverviewWidget {
  id: PluginOverviewWidgetId
  region: OverviewRegion
  defaultVisible: boolean
  defaultWide?: boolean
}

export interface OverviewLayoutItem {
  id: OverviewWidgetId
  visible: boolean
  column?: OverviewDesktopColumn
}

export interface OverviewLayout {
  version: 1
  profileVisible: boolean
  items: OverviewLayoutItem[]
}

const PLUGIN_WIDGET_ID = /^plugin:[^:]+:.+$/

function normalizeDesktopColumn(value: unknown): OverviewDesktopColumn | undefined {
  return value === "left" || value === "right" || value === "full" ? value : undefined
}

export function pluginOverviewWidgetId(pluginId: string, widgetId: string): PluginOverviewWidgetId {
  return `plugin:${pluginId}:${widgetId}`
}

export function isPluginOverviewWidgetId(value: unknown): value is PluginOverviewWidgetId {
  return typeof value === "string" && PLUGIN_WIDGET_ID.test(value)
}

export function isOverviewWidgetId(value: unknown): value is OverviewWidgetId {
  return isPluginOverviewWidgetId(value)
}

export function getOverviewWidgetRegion(
  id: OverviewWidgetId,
  dynamicWidgets: readonly DynamicOverviewWidget[] = []
): OverviewRegion | undefined {
  return dynamicWidgets.find((widget) => widget.id === id)?.region
}

export function createDefaultOverviewLayout(
  dynamicWidgets: readonly DynamicOverviewWidget[] = []
): OverviewLayout {
  return {
    version: 1,
    profileVisible: true,
    items: dynamicWidgets.map((widget) => ({
      id: widget.id,
      visible: widget.defaultVisible,
    })),
  }
}

export function normalizeOverviewLayout(
  value: unknown,
  dynamicWidgets: readonly DynamicOverviewWidget[] = []
): OverviewLayout {
  if (
    typeof value !== "object" ||
    value === null ||
    !("version" in value) ||
    value.version !== 1 ||
    !("items" in value) ||
    !Array.isArray(value.items)
  ) {
    return createDefaultOverviewLayout(dynamicWidgets)
  }

  const seen = new Set<OverviewWidgetId>()
  const items: OverviewLayout["items"] = []
  for (const item of value.items) {
    if (typeof item !== "object" || item === null) continue
    const id: unknown = "id" in item ? item.id : undefined
    if (!isOverviewWidgetId(id)) continue
    if (seen.has(id)) continue
    seen.add(id)
    const column = "column" in item ? normalizeDesktopColumn(item.column) : undefined
    items.push({
      id,
      visible: "visible" in item && item.visible === true,
      ...(column !== undefined ? { column } : {}),
    })
  }

  for (const widget of dynamicWidgets) {
    if (seen.has(widget.id)) continue
    seen.add(widget.id)
    items.push({ id: widget.id, visible: widget.defaultVisible })
  }
  return {
    version: 1,
    profileVisible:
      "profileVisible" in value && typeof value.profileVisible === "boolean"
        ? value.profileVisible
        : true,
    items,
  }
}

export function moveOverviewWidget(
  layout: OverviewLayout,
  activeId: OverviewWidgetId,
  targetId: OverviewWidgetId,
  dynamicWidgets: readonly DynamicOverviewWidget[] = []
): OverviewLayout {
  if (activeId === targetId) return layout
  const region = getOverviewWidgetRegion(activeId, dynamicWidgets)
  if (region === undefined || getOverviewWidgetRegion(targetId, dynamicWidgets) !== region) {
    return layout
  }
  const visibleItems = layout.items.filter(
    (item) => item.visible && getOverviewWidgetRegion(item.id, dynamicWidgets) === region
  )
  const from = visibleItems.findIndex((item) => item.id === activeId)
  const to = visibleItems.findIndex((item) => item.id === targetId)
  if (from < 0 || to < 0) return layout
  const [moved] = visibleItems.splice(from, 1)
  if (!moved) return layout
  visibleItems.splice(to, 0, moved)
  let index = 0
  return {
    ...layout,
    items: layout.items.map((item) =>
      item.visible && getOverviewWidgetRegion(item.id, dynamicWidgets) === region
        ? visibleItems[index++]!
        : item
    ),
  }
}

export function setOverviewWidgetColumn(
  layout: OverviewLayout,
  id: OverviewWidgetId,
  column: OverviewDesktopColumn
): OverviewLayout {
  const normalized = normalizeDesktopColumn(column)
  return {
    ...layout,
    items: layout.items.map((item) => {
      if (item.id !== id) return item
      const next: OverviewLayoutItem = { id: item.id, visible: item.visible }
      if (normalized !== undefined) next.column = normalized
      return next
    }),
  }
}

export type OverviewDesktopSegment<T extends { readonly id: OverviewWidgetId }> =
  | { readonly kind: "full"; readonly entry: T }
  | { readonly kind: "lanes"; readonly left: readonly T[]; readonly right: readonly T[] }

/**
 * Partition visible content widgets into full-width slots and independent left/right
 * vertical lanes so tall cards never create vertical gaps beneath shorter neighbors.
 */
export function partitionOverviewDesktopContent<T extends { readonly id: OverviewWidgetId }>(
  entries: readonly T[],
  layoutItems: readonly OverviewLayoutItem[],
  dynamicWidgets: readonly DynamicOverviewWidget[] = []
): readonly OverviewDesktopSegment<T>[] {
  const columnById = new Map<OverviewWidgetId, OverviewDesktopColumn>()
  for (const item of layoutItems) {
    if (item.column) columnById.set(item.id, item.column)
  }
  const wideById = new Map<OverviewWidgetId, boolean>()
  for (const widget of dynamicWidgets) {
    if (widget.defaultWide) wideById.set(widget.id, true)
  }

  const segments: OverviewDesktopSegment<T>[] = []
  let left: T[] = []
  let right: T[] = []

  const flushLanes = () => {
    if (left.length > 0 || right.length > 0) {
      segments.push({ kind: "lanes", left, right })
      left = []
      right = []
    }
  }

  for (const entry of entries) {
    const col = columnById.get(entry.id)
    const isFull = col === "full" || (col === undefined && wideById.get(entry.id) === true)
    if (isFull) {
      flushLanes()
      segments.push({ kind: "full", entry })
      continue
    }
    if (col === "left") {
      left.push(entry)
    } else if (col === "right") {
      right.push(entry)
    } else if (left.length <= right.length) {
      left.push(entry)
    } else {
      right.push(entry)
    }
  }

  flushLanes()
  return segments
}

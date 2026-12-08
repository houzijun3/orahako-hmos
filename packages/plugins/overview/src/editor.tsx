import { useEffect, useId, useState, type ComponentType } from "react"
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core"
import {
  rectSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import {
  ArrowDown,
  ArrowUp,
  Check,
  EyeOff,
  GripVertical,
  Plus,
  RotateCcw,
  UserRound,
} from "lucide-react"
import {
  createDefaultOverviewLayout,
  isOverviewWidgetId,
  moveOverviewWidget,
  normalizeOverviewLayout,
  pluginOverviewWidgetId,
  setOverviewWidgetColumn,
  type DynamicOverviewWidget,
  type OverviewDesktopColumn,
  type OverviewLayout,
  type OverviewRegion,
  type OverviewWidgetId,
} from "@orahako/academic-kit"
import type { OverviewWidgetContribution, ProviderRuntimeSnapshot } from "@orahako/academic-sdk"
import type {
  DerivedComponentProps,
  ObservableSource,
  PluginLocale,
  SlotComponent,
  Translator,
} from "@orahako/sdk"
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  cn,
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  useHaptics,
  GroupedList,
  GroupedListIcon,
  SettingsSection,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  Skeleton,
  Switch,
  useIsMobile,
} from "@orahako/ui-primitives"
import { isWidgetSupportedByProvider, OVERVIEW_PROFILE_WIDGET_ID } from "./page"
import type { OverviewDictionary, OverviewLayoutStoreInstance } from "./store"

type WidgetIcon = ComponentType<{ className?: string }>

export interface ResolvedWidgetMeta {
  readonly title: string
  readonly description: string
  readonly icon: WidgetIcon
  readonly region: OverviewRegion
}

export interface OverviewEditorInject {
  readonly hooks: {
    readonly layoutHydrated: ObservableSource<boolean>
    readonly widgets: ObservableSource<readonly OverviewWidgetContribution[]>
    readonly provider: ObservableSource<ProviderRuntimeSnapshot>
  }
  readonly pluginId: string
  readonly resolveWidgetMeta: (
    widget: OverviewWidgetContribution,
    locale: PluginLocale
  ) => ResolvedWidgetMeta
  readonly openOverview: () => void
  readonly openSettings: () => void
}

export type OverviewLayoutEditorProps = DerivedComponentProps<
  Record<string, never>,
  OverviewDictionary,
  undefined,
  OverviewLayoutStoreInstance,
  OverviewEditorInject
>

const DESKTOP_COLUMN_OPTIONS: readonly OverviewDesktopColumn[] = ["auto", "left", "right", "full"]

export function DesktopColumnSelector({
  value,
  onChange,
  t,
  compact = false,
}: {
  readonly value: OverviewDesktopColumn
  readonly onChange: (column: OverviewDesktopColumn) => void
  readonly t: Translator<OverviewDictionary>
  readonly compact?: boolean
}) {
  const labelFor = (col: OverviewDesktopColumn): string => {
    switch (col) {
      case "left":
        return t("layout.columnLeft")
      case "right":
        return t("layout.columnRight")
      case "full":
        return t("layout.columnFull")
      default:
        return t("layout.columnAuto")
    }
  }

  return (
    <div
      role="group"
      aria-label={t("layout.desktopColumnLabel")}
      className="inline-flex items-center gap-0.5 rounded-lg bg-muted/75 p-0.5"
    >
      {DESKTOP_COLUMN_OPTIONS.map((col) => {
        const active = value === col
        return (
          <button
            key={col}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(col)}
            className={cn(
              "rounded-md font-medium whitespace-nowrap transition-colors",
              compact ? "h-6 px-2 text-[11px]" : "h-7 px-2.5 text-xs",
              active
                ? "bg-card text-primary shadow-xs dark:bg-primary/16"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            {labelFor(col)}
          </button>
        )
      })}
    </div>
  )
}

function SortablePreview({
  id,
  title,
  description,
  icon: Icon,
  region,
  column,
  first,
  last,
  compact,
  t,
  onMove,
  onColumnChange,
  onHide,
}: {
  readonly id: OverviewWidgetId
  readonly title: string
  readonly description: string
  readonly icon: WidgetIcon
  readonly region: OverviewRegion
  readonly column: OverviewDesktopColumn
  readonly first: boolean
  readonly last: boolean
  readonly compact: boolean
  readonly t: Translator<OverviewDictionary>
  readonly onMove: (direction: -1 | 1) => void
  readonly onColumnChange: (column: OverviewDesktopColumn) => void
  readonly onHide: () => void
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id })

  if (compact) {
    return (
      <div
        ref={setNodeRef}
        style={{ transform: CSS.Transform.toString(transform), transition }}
        className={cn(
          "flex min-w-0 items-center gap-2.5 px-3 py-3",
          isDragging && "relative z-10 rounded-xl bg-card opacity-75 shadow-sm"
        )}
      >
        <button
          ref={setActivatorNodeRef}
          type="button"
          className="flex size-7 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-muted-foreground/70 active:cursor-grabbing active:bg-muted"
          {...attributes}
          {...listeners}
          aria-label={t("layout.drag", { title })}
        >
          <GripVertical className="size-4" />
        </button>
        <GroupedListIcon>
          <Icon className="size-4" aria-hidden="true" />
        </GroupedListIcon>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-[15px] leading-snug font-medium text-foreground">
            {title}
          </span>
          {description && (
            <span className="truncate text-xs text-muted-foreground">{description}</span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="size-7 text-muted-foreground"
            disabled={first}
            onClick={() => onMove(-1)}
            aria-label={t("layout.moveUp", { title })}
          >
            <ArrowUp className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="size-7 text-muted-foreground"
            disabled={last}
            onClick={() => onMove(1)}
            aria-label={t("layout.moveDown", { title })}
          >
            <ArrowDown className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="size-7 text-muted-foreground hover:text-destructive"
            onClick={onHide}
            aria-label={t("layout.hide", { title })}
          >
            <EyeOff className="size-3.5" />
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn("min-w-0", isDragging && "relative opacity-60")}
    >
      <Card className="h-full" size="sm">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Icon className="size-4 shrink-0" aria-hidden="true" />
            {title}
          </CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        <CardContent className="mt-auto space-y-2">
          {region === "content" ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">
                {t("layout.desktopColumnLabel")}
              </span>
              <DesktopColumnSelector value={column} onChange={onColumnChange} t={t} compact />
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">{t("layout.preview")}</p>
          )}
        </CardContent>
        <CardFooter className="flex-wrap justify-between gap-1">
          <Button
            ref={setActivatorNodeRef}
            variant="ghost"
            size="icon-lg"
            className="cursor-grab touch-none active:cursor-grabbing"
            {...attributes}
            {...listeners}
            aria-label={t("layout.drag", { title })}
          >
            <GripVertical />
          </Button>
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon-lg"
              disabled={first}
              onClick={() => onMove(-1)}
              aria-label={t("layout.moveUp", { title })}
            >
              <ArrowUp />
            </Button>
            <Button
              variant="ghost"
              size="icon-lg"
              disabled={last}
              onClick={() => onMove(1)}
              aria-label={t("layout.moveDown", { title })}
            >
              <ArrowDown />
            </Button>
            <Button
              variant="ghost"
              size="icon-lg"
              onClick={onHide}
              aria-label={t("layout.hide", { title })}
            >
              <EyeOff />
            </Button>
          </div>
        </CardFooter>
      </Card>
    </div>
  )
}

function EditableRegion({
  region,
  layout,
  profileLayoutId,
  metaById,
  t,
  onMove,
  onColumnChange,
  onHide,
}: {
  readonly region: OverviewRegion
  readonly layout: OverviewLayout
  readonly profileLayoutId: OverviewWidgetId
  readonly metaById: ReadonlyMap<OverviewWidgetId, ResolvedWidgetMeta>
  readonly t: Translator<OverviewDictionary>
  readonly onMove: (active: OverviewWidgetId, target: OverviewWidgetId) => void
  readonly onColumnChange: (id: OverviewWidgetId, column: OverviewDesktopColumn) => void
  readonly onHide: (id: OverviewWidgetId) => void
}) {
  const contextId = useId()
  const compact = useIsMobile()
  const performHaptic = useHaptics()
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  const items = layout.items.flatMap((item) => {
    if (!item.visible || item.id === profileLayoutId) return []
    const widget = metaById.get(item.id)
    return widget?.region === region
      ? [{ id: item.id, column: item.column ?? ("auto" as OverviewDesktopColumn), ...widget }]
      : []
  })

  const titleFor = (id: string | number): string =>
    isOverviewWidgetId(id) ? (metaById.get(id)?.title ?? "") : ""

  const regionTitle = region === "summary" ? t("layout.summary") : t("layout.content")

  return (
    <section className="flex flex-col gap-2 md:gap-3" aria-labelledby={`${contextId}-title`}>
      <h2
        id={`${contextId}-title`}
        className="px-1 text-xs font-medium tracking-wide text-muted-foreground uppercase md:px-0 md:text-sm md:text-foreground md:normal-case"
      >
        {regionTitle}
      </h2>
      <DndContext
        id={contextId}
        sensors={sensors}
        collisionDetection={closestCenter}
        accessibility={{
          screenReaderInstructions: { draggable: t("layout.keyboardInstructions") },
          announcements: {
            onDragStart: ({ active }) => t("layout.dragStart", { title: titleFor(active.id) }),
            onDragOver: ({ active, over }) =>
              over
                ? t("layout.dragOver", {
                    title: titleFor(active.id),
                    target: titleFor(over.id),
                  })
                : t("layout.dragStart", { title: titleFor(active.id) }),
            onDragEnd: ({ active }) => t("layout.dragEnd", { title: titleFor(active.id) }),
            onDragCancel: ({ active }) => t("layout.dragCancel", { title: titleFor(active.id) }),
          },
        }}
        onDragStart={() => {
          performHaptic("dragStart")
        }}
        onDragEnd={({ active, over }) => {
          if (over && isOverviewWidgetId(active.id) && isOverviewWidgetId(over.id)) {
            if (active.id !== over.id) {
              performHaptic("confirm")
            }
            onMove(active.id, over.id)
          }
        }}
      >
        <SortableContext items={items.map((item) => item.id)} strategy={rectSortingStrategy}>
          {items.length > 0 &&
            (compact ? (
              <GroupedList inset="edge">
                {items.map((item, index) => (
                  <SortablePreview
                    key={item.id}
                    id={item.id}
                    title={item.title}
                    description={item.description}
                    icon={item.icon}
                    region={item.region}
                    column={item.column}
                    first={index === 0}
                    last={index === items.length - 1}
                    compact
                    t={t}
                    onMove={(direction) => {
                      const target = items[index + direction]
                      if (target) onMove(item.id, target.id)
                    }}
                    onColumnChange={(column) => onColumnChange(item.id, column)}
                    onHide={() => onHide(item.id)}
                  />
                ))}
              </GroupedList>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {items.map((item, index) => (
                  <SortablePreview
                    key={item.id}
                    id={item.id}
                    title={item.title}
                    description={item.description}
                    icon={item.icon}
                    region={item.region}
                    column={item.column}
                    first={index === 0}
                    last={index === items.length - 1}
                    compact={false}
                    t={t}
                    onMove={(direction) => {
                      const target = items[index + direction]
                      if (target) onMove(item.id, target.id)
                    }}
                    onColumnChange={(column) => onColumnChange(item.id, column)}
                    onHide={() => onHide(item.id)}
                  />
                ))}
              </div>
            ))}
        </SortableContext>
      </DndContext>
      {items.length === 0 && (
        <Card className="py-6">
          <CardContent>
            <Empty>
              <EmptyHeader>
                <EmptyTitle>{t("layout.regionEmpty")}</EmptyTitle>
                <EmptyDescription>{t("layout.regionEmptyDescription")}</EmptyDescription>
              </EmptyHeader>
            </Empty>
          </CardContent>
        </Card>
      )}
    </section>
  )
}

export function AddLibrary({
  layout,
  profileLayoutId,
  metaById,
  t,
  onAdd,
}: {
  readonly layout: OverviewLayout
  readonly profileLayoutId: OverviewWidgetId
  readonly metaById: ReadonlyMap<OverviewWidgetId, ResolvedWidgetMeta>
  readonly t: Translator<OverviewDictionary>
  readonly onAdd: (id: OverviewWidgetId) => void
}) {
  const isMobile = useIsMobile()
  const [open, setOpen] = useState(false)

  const hidden = layout.items.flatMap((item) => {
    if (item.visible || item.id === profileLayoutId) return []
    const widget = metaById.get(item.id)
    return widget ? [{ id: item.id, ...widget }] : []
  })

  const content = (
    <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain px-4 pt-1 pb-4">
      {(["summary", "content"] as const).map((region) => {
        const items = hidden.filter((item) => item.region === region)
        const regionLabel = region === "summary" ? t("layout.summary") : t("layout.content")
        return (
          <SettingsSection key={region} title={regionLabel}>
            {items.length === 0 ? (
              <p className="px-1 text-xs text-muted-foreground">{t("layout.allAdded")}</p>
            ) : (
              <GroupedList inset="icon">
                {items.map(({ id, title, description, icon: Icon }) => (
                  <div key={id} className="flex items-center gap-3 px-4 py-3">
                    <GroupedListIcon>
                      <Icon className="size-4" aria-hidden="true" />
                    </GroupedListIcon>
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="truncate text-[15px] font-medium text-foreground">
                        {title}
                      </span>
                      {description && (
                        <span className="truncate text-xs text-muted-foreground">
                          {description}
                        </span>
                      )}
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      className="h-7 shrink-0 rounded-full px-3 text-xs"
                      onClick={() => onAdd(id)}
                      aria-label={t("layout.addWidget", { title })}
                    >
                      <Plus className="size-3.5" />
                      {t("layout.add")}
                    </Button>
                  </div>
                ))}
              </GroupedList>
            )}
          </SettingsSection>
        )
      })}
    </div>
  )

  const trigger = (
    <Button
      variant="secondary"
      size="sm"
      className="h-9 rounded-xl bg-card px-3 shadow-[0_1px_2px_oklch(0_0_0/0.04)] ring-1 ring-foreground/[0.05] hover:bg-muted/80 dark:shadow-none dark:ring-foreground/10"
    >
      <Plus className="size-4" />
      {t("layout.addWidgets")}
    </Button>
  )
  const close = (
    <Button variant="secondary" className="rounded-xl bg-card" onClick={() => setOpen(false)}>
      {t("layout.done")}
    </Button>
  )

  return isMobile ? (
    <Drawer open={open} onOpenChange={setOpen}>
      <DrawerTrigger asChild>{trigger}</DrawerTrigger>
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle>{t("layout.addWidgets")}</DrawerTitle>
          <DrawerDescription>{t("layout.libraryDescription")}</DrawerDescription>
        </DrawerHeader>
        {content}
        <DrawerFooter>{close}</DrawerFooter>
      </DrawerContent>
    </Drawer>
  ) : (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>{trigger}</SheetTrigger>
      <SheetContent showCloseButton={false}>
        <SheetHeader>
          <SheetTitle>{t("layout.addWidgets")}</SheetTitle>
          <SheetDescription>{t("layout.libraryDescription")}</SheetDescription>
        </SheetHeader>
        {content}
        <SheetFooter>{close}</SheetFooter>
      </SheetContent>
    </Sheet>
  )
}

function LayoutEditorBody({
  initialLayout,
  dynamicWidgets,
  profileLayoutId,
  metaById,
  t,
  onSave,
  onCancel,
}: {
  readonly initialLayout: OverviewLayout
  readonly dynamicWidgets: readonly DynamicOverviewWidget[]
  readonly profileLayoutId: OverviewWidgetId
  readonly metaById: ReadonlyMap<OverviewWidgetId, ResolvedWidgetMeta>
  readonly t: Translator<OverviewDictionary>
  readonly onSave: (nextLayout: OverviewLayout) => void
  readonly onCancel: () => void
}) {
  const [draft, setDraft] = useState(() => normalizeOverviewLayout(initialLayout, dynamicWidgets))

  const dynamicSignature = dynamicWidgets
    .map((widget) => `${widget.id}:${widget.region}:${String(widget.defaultVisible)}`)
    .join("|")

  useEffect(() => {
    setDraft((current) => normalizeOverviewLayout(current, dynamicWidgets))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reconciled on contribution signature change
  }, [dynamicSignature])

  function setVisibility(id: OverviewWidgetId, visible: boolean) {
    setDraft((current) => ({
      ...current,
      items: current.items.map((item) => (item.id === id ? { ...item, visible } : item)),
    }))
  }

  function toggleProfileVisible() {
    setDraft((current) => {
      const nextProfileVisible = !current.profileVisible
      return {
        ...current,
        profileVisible: nextProfileVisible,
        items: current.items.map((item) =>
          item.id === profileLayoutId ? { ...item, visible: nextProfileVisible } : item
        ),
      }
    })
  }

  return (
    <div data-overview-editor="" className="flex min-w-0 flex-col gap-5 md:gap-6">
      <div className="flex flex-col gap-2.5">
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            className="h-9 flex-1 rounded-xl md:flex-none"
            onClick={() => onSave(draft)}
          >
            <Check className="size-4" />
            {t("layout.save")}
          </Button>
          <AddLibrary
            layout={draft}
            profileLayoutId={profileLayoutId}
            metaById={metaById}
            t={t}
            onAdd={(id) => setVisibility(id, true)}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="size-9 rounded-xl text-muted-foreground"
            onClick={() => setDraft(createDefaultOverviewLayout(dynamicWidgets))}
            aria-label={t("layout.reset")}
            title={t("layout.reset")}
          >
            <RotateCcw className="size-4" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="hidden h-9 rounded-xl text-muted-foreground md:inline-flex"
            onClick={onCancel}
          >
            {t("layout.cancel")}
          </Button>
        </div>
        <p className="px-1 text-xs text-muted-foreground">{t("layout.editDescription")}</p>
      </div>

      <GroupedList inset="none">
        <div className="flex items-center gap-3 px-4 py-3">
          <GroupedListIcon>
            <UserRound className="size-4" aria-hidden="true" />
          </GroupedListIcon>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-[15px] font-medium text-foreground">{t("layout.profile")}</span>
            <span className="text-xs text-muted-foreground">{t("layout.profileDescription")}</span>
          </div>
          <Switch
            checked={draft.profileVisible}
            onCheckedChange={toggleProfileVisible}
            aria-label={t("layout.profile")}
          />
        </div>
      </GroupedList>

      {(["summary", "content"] as const).map((region) => (
        <EditableRegion
          key={region}
          region={region}
          layout={draft}
          profileLayoutId={profileLayoutId}
          metaById={metaById}
          t={t}
          onMove={(active, target) =>
            setDraft((current) => moveOverviewWidget(current, active, target, dynamicWidgets))
          }
          onColumnChange={(id, column) =>
            setDraft((current) => setOverviewWidgetColumn(current, id, column))
          }
          onHide={(id) => setVisibility(id, false)}
        />
      ))}
    </div>
  )
}

export const OverviewLayoutEditor: SlotComponent<OverviewLayoutEditorProps> = (props) => {
  const { t, locale, useStore, actions } = props
  const hydrated = props.useLayoutHydrated()
  const widgets = props.useWidgets()
  const providerSnap = props.useProvider()
  const storedLayout = useStore((s) => s.overviewLayout)

  if (!hydrated) {
    return (
      <div className="flex flex-col gap-3" role="status" aria-label={t("layout.loading")}>
        <Skeleton className="h-8 w-32" />
        <Skeleton className="h-40 w-full" />
      </div>
    )
  }

  const available = widgets.filter((widget) =>
    isWidgetSupportedByProvider(widget, providerSnap.provider)
  )
  const dynamicWidgets: DynamicOverviewWidget[] = available.map((widget) => ({
    id: pluginOverviewWidgetId(widget.pluginId, widget.id),
    region: widget.region,
    defaultVisible: widget.defaultVisible,
  }))

  const metaById = new Map<OverviewWidgetId, ResolvedWidgetMeta>()
  for (const widget of available) {
    metaById.set(
      pluginOverviewWidgetId(widget.pluginId, widget.id),
      props.resolveWidgetMeta(widget, locale)
    )
  }

  const profileLayoutId = pluginOverviewWidgetId(props.pluginId, OVERVIEW_PROFILE_WIDGET_ID)

  return (
    <LayoutEditorBody
      initialLayout={storedLayout}
      dynamicWidgets={dynamicWidgets}
      profileLayoutId={profileLayoutId}
      metaById={metaById}
      t={t}
      onSave={(nextLayout) => {
        actions.setOverviewLayout(nextLayout)
        props.openOverview()
      }}
      onCancel={props.openSettings}
    />
  )
}

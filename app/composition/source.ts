import { academicBundle } from "@orahako/bundle-academic"
import { platformBundle } from "@orahako/bundle-platform"
import { ysuBundle } from "@orahako/bundle-ysu"
import { composeBundles, type CompositionLayer, type CompositionSource } from "@orahako/sdk"
import { appIdentity } from "./identity"
import { createDefaultPlugins } from "./plugins"

const appVersion = process.env.NEXT_PUBLIC_APP_VERSION ?? "0.0.0"
const appBuild = process.env.NEXT_PUBLIC_APP_BUILD ?? "dev"
const basePath = process.env.NEXT_PUBLIC_APP_BASE_PATH ?? ""
const marketUrl = ysuBundle.market.indexUrl
const { name: appName, nameEn: appNameEn, deepLinkScheme } = appIdentity
const repoUrl = "https://github.com/houzijun3/orahako-hmos"
const schools = [{ id: "ysu", name: "燕山大学", nameEn: "Yanshan University" }] as const

export type DeploymentTarget = "native" | "edgeone-pwa" | "harmony"

export const EDGEONE_PWA_DEPLOYMENT = "edgeone-pwa"

/** Only the EdgeOne deployment script sets this build-time marker. */
export function resolveDeploymentTarget(
  configured: string | undefined = process.env.NEXT_PUBLIC_APP_DEPLOYMENT
): DeploymentTarget {
  if (configured === "harmony") return "harmony"
  return configured === EDGEONE_PWA_DEPLOYMENT ? EDGEONE_PWA_DEPLOYMENT : "native"
}

export interface DefaultCompositionOptions {
  readonly deployment?: DeploymentTarget
}

const deployment: CompositionLayer = {
  id: "orahako.default.deployment",
  plugins: [
    { id: "orahako.runtime.installer", config: { marketUrl, appVersion } },
    { id: "orahako.runtime.router", config: { basePath } },
    { id: "orahako.runtime.navigation", config: { fallbackHref: "/" } },
    {
      id: "orahako.analytics",
      config: {
        endpoint: "https://api.welain.com/ciallo/app",
        appId: "orahako",
        appVersion,
      },
    },
    {
      id: "orahako.announcement",
      config: { endpoint: "https://orahako.welain.com/api/announcement" },
    },
    {
      id: "orahako.updater",
      config: {
        currentVersion: appVersion,
        manifestUrl: "https://orahako.welain.com/api/version",
        mirrors: [{ label: "GitHub 直连", value: "" }],
        mirrorableOrigins: ["https://github.com"],
        basePath,
        enableServiceWorker: process.env.NODE_ENV === "production",
      },
    },
    { id: "orahako.runtime.native-lifecycle", config: { deepLinkScheme } },
    { id: "orahako.shell", config: { appName, appNameEn } },
    {
      id: "orahako.profile",
      config: {
        appName,
        appNameEn,
        copyright: `© ${new Date().getFullYear()} Youwenqwq`,
        appVersion,
        appBuild,
        repoUrl,
        repoLabel: "houzijun3/orahako-hmos",
        license: "GPL-3.0",
        iconUrl: `${basePath}/icon.svg`,
      },
    },
    {
      id: "orahako.auth-ui",
      config: { defaultLanding: academicBundle.defaults.landing },
    },
    {
      id: "orahako.schedule",
      config: {
        calendarFeedEndpoint: "https://orahako.welain.com/api/calendar",
        shareApiEndpoint: "https://orahako.welain.com/api/share",
        shareViewerBaseUrl: "https://orahako.welain.com/share",
      },
    },
    {
      id: "orahako.onboarding",
      config: {
        marketUrl,
        schools: schools.map(({ id, name, nameEn }) => ({
          id,
          name,
          nameEn,
          ...(id === ysuBundle.defaults.schoolId ? { builtin: true } : {}),
        })),
      },
    },
  ],
}

const edgeonePwaLayer: CompositionLayer = {
  id: "orahako.default.edgeone-pwa",
  plugins: [
    {
      insert: [{ id: "orahako.activation", config: { required: true }, protected: true }],
    },
  ],
}

export function createDefaultCompositionSource(
  options: DefaultCompositionOptions = {}
): CompositionSource {
  const deploymentTarget = options.deployment ?? resolveDeploymentTarget()
  const pwa = deploymentTarget === EDGEONE_PWA_DEPLOYMENT
  const harmony = deploymentTarget === "harmony"
  const composition = composeBundles(
    "orahako.default",
    [platformBundle, academicBundle, ysuBundle],
    pwa ? [deployment, edgeonePwaLayer] : [deployment]
  )
  if (harmony) {
    // Every advertised capability must be backed by this HAP, rather than Android companions.
    composition.nativeCapabilities = ["native.files@1", "native.webview@1", "native.haptics@1"]
    composition.plugins = composition.plugins.map((entry) =>
      entry.id === "orahako.analytics"
        ? {
            ...entry,
            config: { ...entry.config, harmonyVersion: process.env.NEXT_PUBLIC_HARMONY_VERSION },
          }
        : entry.id === "orahako.updater"
          ? { ...entry, config: { currentVersion: appVersion, enableServiceWorker: false } }
          : entry
    )
  }
  return {
    appVersion,
    appBuild,
    composition,
    plugins: createDefaultPlugins({ activation: pwa }),
  }
}

export const defaultCompositionSource = createDefaultCompositionSource()

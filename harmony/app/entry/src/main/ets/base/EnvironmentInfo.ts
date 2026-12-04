import { deviceInfo } from '@kit.BasicServicesKit'
import { bundleManager, common } from '@kit.AbilityKit'
import { webview } from '@kit.ArkWeb'
import { util } from '@kit.ArkTS'

// Wire shape mirrors @orahako/sdk/environment; contract tests verify serialized values.
interface EnvironmentField {
  key: string
  source: string
  value: string | number | boolean | null
  status: string
}
interface EnvironmentSection { id: string; fields: EnvironmentField[] }
interface EnvironmentSnapshot { collectedAt: string; sections: EnvironmentSection[] }
interface BuildEnvironment { compileSdkVersion: string; targetSdkVersion: string; compatibleSdkVersion: string; runtimeOS: string }
type ReadValue = () => string | number | boolean | undefined

export class EnvironmentInfo {
  constructor(private context: common.UIAbilityContext) {}
  private field(key: string, source: string, read: ReadValue, supported: boolean = true): EnvironmentField {
    if (!supported) return { key, source, value: null, status: 'unsupported' }
    try {
      const value = read()
      if (value === undefined || value === null || value === '' || (typeof value === 'number' && !Number.isFinite(value))) {
        return { key, source, value: null, status: 'not-provided' }
      }
      return { key, source, value, status: 'ok' }
    } catch (_) { return { key, source, value: null, status: 'error' } }
  }
  private api(version: string): boolean {
    try { return deviceInfo.sdkApiVersion >= 26 && deviceInfo.apiAvailable(version) } catch (_) { return false }
  }
  async collect(): Promise<EnvironmentSnapshot> {
    const system: EnvironmentSection = { id: 'system', fields: [] }
    const build: EnvironmentSection = { id: 'build', fields: [] }
    const device: EnvironmentSection = { id: 'device', fields: [] }
    const app: EnvironmentSection = { id: 'app', fields: [] }
    const arkweb: EnvironmentSection = { id: 'arkweb', fields: [] }
    system.fields = [
      this.field('osFullName', 'deviceInfo.osFullName', () => deviceInfo.osFullName),
      this.field('distributionOSName', 'deviceInfo.distributionOSName', () => deviceInfo.distributionOSName),
      this.field('distributionOSVersion', 'deviceInfo.distributionOSVersion', () => deviceInfo.distributionOSVersion),
      this.field('distributionOSApiVersion', 'deviceInfo.distributionOSApiVersion', () => deviceInfo.distributionOSApiVersion),
      this.field('distributionOSApiName', 'deviceInfo.distributionOSApiName', () => deviceInfo.distributionOSApiName),
      this.field('distributionOSReleaseType', 'deviceInfo.distributionOSReleaseType', () => deviceInfo.distributionOSReleaseType),
      this.field('majorVersion', 'deviceInfo.majorVersion', () => deviceInfo.majorVersion),
      this.field('seniorVersion', 'deviceInfo.seniorVersion', () => deviceInfo.seniorVersion),
      this.field('featureVersion', 'deviceInfo.featureVersion', () => deviceInfo.featureVersion),
      this.field('buildVersion', 'deviceInfo.buildVersion', () => deviceInfo.buildVersion),
      this.field('sdkApiVersion', 'deviceInfo.sdkApiVersion', () => deviceInfo.sdkApiVersion),
      this.field('sdkMinorApiVersion', 'deviceInfo.sdkMinorApiVersion', () => deviceInfo.sdkMinorApiVersion, this.api('26.0.0')),
      this.field('sdkPatchApiVersion', 'deviceInfo.sdkPatchApiVersion', () => deviceInfo.sdkPatchApiVersion, this.api('26.0.0')),
      this.field('firstApiVersion', 'deviceInfo.firstApiVersion', () => deviceInfo.firstApiVersion),
      this.field('osReleaseType', 'deviceInfo.osReleaseType', () => deviceInfo.osReleaseType),
      this.field('securityPatchTag', 'deviceInfo.securityPatchTag', () => deviceInfo.securityPatchTag),
      this.field('kernelVersion', 'deviceInfo.kernelVersion', () => deviceInfo.kernelVersion, this.api('26.0.1')),
      this.field('bootloaderVersion', 'deviceInfo.bootloaderVersion', () => deviceInfo.bootloaderVersion)
    ]
    build.fields = [
      this.field('displayVersion', 'deviceInfo.displayVersion', () => deviceInfo.displayVersion),
      this.field('incrementalVersion', 'deviceInfo.incrementalVersion', () => deviceInfo.incrementalVersion),
      this.field('versionId', 'deviceInfo.versionId', () => deviceInfo.versionId),
      this.field('buildType', 'deviceInfo.buildType', () => deviceInfo.buildType),
      this.field('buildTime', 'deviceInfo.buildTime', () => deviceInfo.buildTime),
      this.field('buildUser', 'deviceInfo.buildUser', () => deviceInfo.buildUser),
      this.field('buildHost', 'deviceInfo.buildHost', () => deviceInfo.buildHost),
      this.field('buildRootHash', 'deviceInfo.buildRootHash', () => deviceInfo.buildRootHash)
    ]
    device.fields = [
      this.field('brand', 'deviceInfo.brand', () => deviceInfo.brand),
      this.field('manufacture', 'deviceInfo.manufacture', () => deviceInfo.manufacture),
      this.field('deviceType', 'deviceInfo.deviceType', () => deviceInfo.deviceType),
      this.field('marketName', 'deviceInfo.marketName', () => deviceInfo.marketName),
      this.field('productModel', 'deviceInfo.productModel', () => deviceInfo.productModel),
      this.field('productModelAlias', 'deviceInfo.productModelAlias', () => deviceInfo.productModelAlias),
      this.field('productSeries', 'deviceInfo.productSeries', () => deviceInfo.productSeries),
      this.field('softwareModel', 'deviceInfo.softwareModel', () => deviceInfo.softwareModel),
      this.field('hardwareModel', 'deviceInfo.hardwareModel', () => deviceInfo.hardwareModel),
      this.field('abiList', 'deviceInfo.abiList', () => deviceInfo.abiList),
      this.field('chipType', 'deviceInfo.chipType', () => deviceInfo.chipType)
    ]
    try {
      const info = bundleManager.getBundleInfoForSelfSync(bundleManager.BundleFlag.GET_BUNDLE_INFO_WITH_APPLICATION)
      app.fields = [
        this.field('bundleName', 'bundleInfo.name', () => info.name),
        this.field('versionName', 'bundleInfo.versionName', () => info.versionName),
        this.field('versionCode', 'bundleInfo.versionCode', () => info.versionCode),
        this.field('targetVersion', 'bundleInfo.targetVersion', () => info.targetVersion),
        this.field('appDebug', 'applicationInfo.debug', () => info.appInfo.debug),
        this.field('appProvisionType', 'applicationInfo.appProvisionType', () => info.appInfo.appProvisionType),
        this.field('installTime', 'bundleInfo.installTime (epoch ms)', () => info.installTime),
        this.field('updateTime', 'bundleInfo.updateTime (epoch ms)', () => info.updateTime)
      ]
    } catch (_) {
      for (const key of ['bundleName', 'versionName', 'versionCode', 'targetVersion', 'appDebug', 'appProvisionType', 'installTime', 'updateTime']) {
        app.fields.push({ key, source: 'bundleManager', value: null, status: 'error' })
      }
    }
    try {
      const data = await this.context.resourceManager.getRawFileContent('environment-build.json')
      const metadata = JSON.parse(new util.TextDecoder('utf-8').decodeToString(data)) as BuildEnvironment
      app.fields.push(this.field('compileSdkVersion', 'buildProfile.compileSdkVersion', () => metadata.compileSdkVersion))
      app.fields.push(this.field('targetSdkVersion', 'buildProfile.targetSdkVersion', () => metadata.targetSdkVersion))
      app.fields.push(this.field('compatibleSdkVersion', 'buildProfile.compatibleSdkVersion', () => metadata.compatibleSdkVersion))
      app.fields.push(this.field('runtimeOS', 'buildProfile.runtimeOS', () => metadata.runtimeOS))
    } catch (_) {
      for (const key of ['compileSdkVersion', 'targetSdkVersion', 'compatibleSdkVersion', 'runtimeOS']) {
        app.fields.push({ key, source: 'buildProfile', value: null, status: 'error' })
      }
    }
    arkweb.fields = [
      this.field('activeWebEngine', 'WebviewController.getActiveWebEngineVersion', () => {
        const engine = webview.WebviewController.getActiveWebEngineVersion()
        const names: Record<number, string> = { 0: 'SYSTEM_DEFAULT', 1: 'M114', 2: 'M132', 3: 'M144', 99999: 'ARKWEB_EVERGREEN' }
        return (names[engine] ?? 'UNKNOWN') + ' (' + engine.toString() + ')'
      }),
      this.field('evergreen', 'WebviewController.isActiveWebEngineEvergreen', () => webview.WebviewController.isActiveWebEngineEvergreen()),
      this.field('defaultUserAgent', 'WebviewController.getDefaultUserAgent', () => webview.WebviewController.getDefaultUserAgent())
    ]
    return { collectedAt: new Date().toISOString(), sections: [system, build, device, app, arkweb] }
  }
}

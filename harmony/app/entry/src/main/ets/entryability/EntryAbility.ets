import { UIAbility, Want } from '@kit.AbilityKit'
import { window } from '@kit.ArkUI'

export default class EntryAbility extends UIAbility {
  onCreate(want: Want): void { this.setWant(want) }
  onNewWant(want: Want): void { this.setWant(want) }
  private setWant(want: Want): void { AppStorage.setOrCreate('orahakoLaunchUrl', want.uri ?? '') }
  onWindowStageCreate(stage: window.WindowStage): void {
    void stage.getMainWindow().then(async (win: window.Window) => {
      await win.setWindowLayoutFullScreen(true)
      await stage.loadContent('pages/Index')
    })
  }
  onForeground(): void { AppStorage.setOrCreate('orahakoIsActive', true) }
  onBackground(): void { AppStorage.setOrCreate('orahakoIsActive', false) }
}

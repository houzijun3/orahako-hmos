import type { CapacitorConfig } from "@capacitor/cli"
import { appIdentity } from "./app/composition/identity"

const config: CapacitorConfig = {
  appId: appIdentity.applicationId,
  appName: appIdentity.name,
  webDir: "dist",
  plugins: {
    CapacitorHttp: {
      enabled: true,
    },
    SystemBars: {
      initialViewportFitValueHint: "cover",
    },
  },
}

export default config

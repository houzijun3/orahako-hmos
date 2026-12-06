import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { getCredentialFilePaths, resolveAnnounceConfig } from "./announce"

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "orahako-announce-test-"))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe("announce credential resolution", () => {
  it("resolves credential paths in priority order", () => {
    const cwd = "/repo"
    const homeDir = "/home/tester"

    expect(getCredentialFilePaths({ cwd, env: {}, homeDir })).toEqual([
      join(cwd, ".env.local"),
      join(cwd, ".env"),
      join(homeDir, ".config", "orahako", "credentials.env"),
    ])

    expect(
      getCredentialFilePaths({
        cwd,
        env: { XDG_CONFIG_HOME: "/custom/config" },
        homeDir,
      })
    ).toEqual([
      join(cwd, ".env.local"),
      join(cwd, ".env"),
      join("/custom/config", "orahako", "credentials.env"),
    ])
  })

  it("prefers explicit environment variables over local credential files", () => {
    const root = makeTempDir()
    const cwd = join(root, "repo")
    const homeDir = join(root, "home")
    mkdirSync(cwd, { recursive: true })
    writeFileSync(
      join(cwd, ".env.local"),
      "ORAHAKO_ADMIN_PASSWORD=from-env-local\nORAHAKO_ANNOUNCEMENT_URL=https://local.example/api\n",
      "utf8"
    )

    const config = resolveAnnounceConfig({
      cwd,
      homeDir,
      env: {
        ORAHAKO_ADMIN_PASSWORD: "from-process-env",
        ORAHAKO_ANNOUNCEMENT_URL: "https://env.example/api",
      },
    })

    expect(config).toEqual({
      password: "from-process-env",
      endpoint: "https://env.example/api",
    })
  })

  it("falls back through .env.local, .env, and user credentials", () => {
    const root = makeTempDir()
    const cwd = join(root, "repo")
    const homeDir = join(root, "home")
    const userConfigDir = join(homeDir, ".config", "orahako")
    mkdirSync(cwd, { recursive: true })
    mkdirSync(userConfigDir, { recursive: true })

    writeFileSync(
      join(cwd, ".env.local"),
      "ORAHAKO_ADMIN_PASSWORD=\nORAHAKO_ANNOUNCEMENT_URL=https://local.example/api\n",
      "utf8"
    )
    writeFileSync(join(cwd, ".env"), "# comment only\n", "utf8")
    writeFileSync(
      join(userConfigDir, "credentials.env"),
      'ORAHAKO_ADMIN_PASSWORD="from-user-creds"\nORAHAKO_ANNOUNCEMENT_URL=https://user.example/api\n',
      "utf8"
    )

    const config = resolveAnnounceConfig({ cwd, homeDir, env: {} })

    expect(config).toEqual({
      password: "from-user-creds",
      endpoint: "https://local.example/api",
    })
  })

  it("returns default endpoint when no files or env vars are present", () => {
    const root = makeTempDir()
    const config = resolveAnnounceConfig({
      cwd: join(root, "empty"),
      homeDir: join(root, "home"),
      env: {},
    })

    expect(config).toEqual({
      endpoint: "https://orahako.welain.com/api/announcement",
    })
  })
})

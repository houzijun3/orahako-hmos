# `@orahako/cli`

Standalone plugin packer and CLI for Orahako API v1 plugins.

## Usage

```bash
pnpm add -D @orahako/cli @orahako/sdk @orahako/ui-primitives
pnpm exec orahako pack <plugin-directory> [output.zip] [--strict]
pnpm exec orahako inspect <plugin.zip>
pnpm exec orahako verify-market <index.json> <plugin.zip...> [--allow-missing]
```

From the host repository root, use `pnpm plugin pack <plugin-directory> [output.zip]`.

The packer validates `manifest.json`, bundles ESM with esbuild (externalizing
exactly `PLATFORM_MODULES`), compiles plugin Tailwind utilities against the
Orahako host design tokens, checks `transport: "direct"` vs `customHosts` /
`hosts` declarations, validates the resulting ZIP, and prints its path, byte
size, SHA-256, `manifest`, and canonical `releaseMetadata`. Use `inspect` and
`verify-market` in registry CI to ensure `plugins.json` release entries match
every field in the packed ZIP's `manifest.json`. See the
[SDK guide](../sdk/README.md) for manifest fields and publishing details. If your
plugin needs a missing SDK, Slot, or packer capability,
[open a capability request](https://github.com/Youwenqwq/orahako/issues/new?template=plugin-capability-request.yml)
instead of coupling to host internals.

export type JsonMap = Record<string, Object | null>
export function text(value: Object | null | undefined, fallback: string = ''): string {
  return value === undefined || value === null ? fallback : value.toString()
}

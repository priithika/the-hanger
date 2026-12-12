/** Client-safe: every stored photo is served through the access-checked file route. */
export function fileUrl(key: string) {
  return `/api/files/${key}`;
}

/** Short tag shown on a draft so it can be quoted when reporting a problem; taken from its id. */
export function draftRef(id: string): string {
  return `#${id.replace(/[^a-z0-9]/gi, '').slice(-4).toUpperCase()}`;
}

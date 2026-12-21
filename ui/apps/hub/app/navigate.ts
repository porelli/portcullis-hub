/** location.replace, behind a module so tests can see where a page goes. */
export function replaceLocation(url: string): void {
  window.location.replace(url);
}

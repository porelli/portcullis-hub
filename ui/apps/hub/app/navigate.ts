/**
 * location.replace (never assign or push: Back must not return to the old
 * link and redirect again), behind a module so tests can see where a page
 * goes.
 */
export function replaceLocation(url: string, loc: Pick<Location, 'replace'> = window.location): void {
  loc.replace(url);
}

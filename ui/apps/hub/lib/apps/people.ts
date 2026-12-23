/**
 * Links into the people app (people.<domain>, the session's people_url):
 * the one place that builds its hash routes, for the Apps list now and
 * the instance page's Groups tab later.
 */

/** The people app's groups list (no group) or one group's page, its name encoded. */
export function peopleGroupHref(peopleURL: string, group?: string): string {
  return peopleURL + '#groups' + (group ? '/' + encodeURIComponent(group) : '');
}

/** The people app's invite form. */
export function peopleInviteHref(peopleURL: string): string {
  return peopleURL + '#invite';
}

/**
 * groupLink: a group name linking to its page (same tab); code wraps the
 * name in <code> (the old UI's PortcullisPeople.groupLink, now reading the
 * people URL from the session at render time).
 */
export function groupLink(group: string, code = false): string {
  // The session's people_url is injected at build time; we read it from window.
  const peopleURL = typeof window !== 'undefined' && (window as any).__PEOPLE_URL__
    ? (window as any).__PEOPLE_URL__
    : 'https://people.example.org/';
  const href = peopleGroupHref(peopleURL, group);
  const escaped = group.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c));
  const text = code ? `<code class="text-xs">${escaped}</code>` : escaped;
  return `<a href="${href}" class="text-accent hover:underline" title="Open ${escaped}'s page">${text}</a>`;
}

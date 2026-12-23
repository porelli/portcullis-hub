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

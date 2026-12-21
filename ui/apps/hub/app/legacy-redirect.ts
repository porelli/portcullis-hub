/**
 * The old Hub's Users & Groups deep links, now on people.<domain> (carried
 * over from web/index.html's peopleRedirect; same tab, the Hub's entry
 * replaced):
 *   #users                         → people.<domain>/
 *   #users/<name>                  → #people/<name>
 *   #users/<name>?password|invite  → #users/<name>?… (the people page's own
 *       old-link route: the person's page, then the password fallback's or
 *       the invite's prompt)
 *   #users?create&<query>          → #invite?<query> (the invite form,
 *       pre-filled: username, email, display_name, groups)
 *   #groups[/<g>], #people/<name>  → the same hash there.
 * null: not one of them. `t` is the hash without its '#'.
 */
export function peopleRedirect(t: string): string | null {
  if (t === 'users') return '';
  const nu = /^users\?create(?:&(.*))?$/.exec(t);
  if (nu) return '#invite' + (nu[1] ? '?' + nu[1] : '');
  const usr = /^users\/([^?]+)(?:\?(password|invite))?$/.exec(t);
  if (usr) {
    let name: string;
    try {
      name = decodeURIComponent(usr[1]!);
    } catch {
      return '';
    }
    if (!name) return '';
    return usr[2] ? '#users/' + encodeURIComponent(name) + '?' + usr[2] : '#people/' + encodeURIComponent(name);
  }
  if (/^groups(?:\/|$)|^people\//.test(t)) return '#' + t;
  return null;
}

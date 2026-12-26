/**
 * People roles: extracting them from the session and checking permissions.
 */
import * as React from "react";
import type { Session } from "@portcullis/api";
import { useSession } from "../shell/session";

export type Perm =
  "edit_details" | "invite" | "remove" | "sign_in_help" | "ssh_access";

export const PERMS: readonly Perm[] = [
  "edit_details",
  "invite",
  "remove",
  "sign_in_help",
  "ssh_access",
] as const;

const PERMS_SET = new Set<string>(PERMS);

export type Roles = {
  admin: boolean;
  perms: ReadonlySet<Perm>;
};

/**
 * Extract roles from the session. Drops unknown or non-string perms.
 * A missing, null or malformed roles gives nobody (admin: false, perms: empty).
 * On the people listener, admin comes only from roles.admin === true (never from is_admin alone).
 */
export function rolesOf(s: Session): Roles {
  if (!s.roles || typeof s.roles !== "object") {
    return { admin: false, perms: new Set() };
  }

  const admin = s.roles.admin === true;
  const permsArray = s.roles.perms;

  if (!Array.isArray(permsArray)) {
    return { admin, perms: new Set() };
  }

  const perms = new Set<Perm>();
  for (const p of permsArray) {
    if (typeof p === "string" && PERMS_SET.has(p)) {
      perms.add(p as Perm);
    }
  }

  return { admin, perms };
}

/**
 * Check if the roles have a permission. Admins have all permissions.
 */
export function has(r: Roles, p: Perm): boolean {
  return r.admin || r.perms.has(p);
}

/**
 * Hook: get roles from the current session, memoised.
 */
export function useRoles(): Roles {
  const session = useSession();
  return React.useMemo(() => rolesOf(session), [session]);
}

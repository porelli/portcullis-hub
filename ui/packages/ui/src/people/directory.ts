"use client";

/**
 * The one read of GET /api/directory on people.<domain> (9a–9d use it
 * rather than a read of their own): no polling, refetched on focus. Every
 * directory write invalidates it with invalidateDirectory(qc).
 * Administrators get DirectoryView, anyone else the allow-listed
 * DirectoryPeopleView; the server decides which.
 */
import { useQuery, type QueryClient } from "@tanstack/react-query";
import {
  api,
  unwrap,
  type DirectoryView,
  type components,
} from "@portcullis/api";
import type { PickSource } from "./pick";

export type DirectoryPeopleView = components["schemas"]["DirectoryPeopleView"];
export type AnyDirectoryView = DirectoryView | DirectoryPeopleView;

export const DIRECTORY_KEY = ["directory"] as const;

export async function fetchDirectory(): Promise<AnyDirectoryView> {
  return unwrap<AnyDirectoryView>(await api.GET("/api/directory"));
}

export function useDirectory() {
  return useQuery({
    queryKey: DIRECTORY_KEY,
    queryFn: fetchDirectory,
    refetchOnWindowFocus: true,
    refetchInterval: false,
  });
}

/** After a directory write: the shared read is fetched again. */
export function invalidateDirectory(qc: QueryClient): Promise<void> {
  return qc.invalidateQueries({ queryKey: DIRECTORY_KEY });
}

type SourceView = {
  users?:
    | {
        username: string;
        display_name?: string;
        email?: string;
        protected?: string;
      }[]
    | null;
  groups?: { name: string; builtin?: boolean; rule?: unknown }[] | null;
};

/** The picker's source: the people and groups this view shows the caller. */
export function pickSource(dir: SourceView | null | undefined): PickSource {
  if (!dir) return { people: [], groups: [] };
  return {
    people: (dir.users || []).map((u) => ({
      name: u.username,
      display: u.display_name || "",
      email: u.email || "",
      protected: !!u.protected,
    })),
    groups: (dir.groups || []).map((g) => ({
      name: g.name,
      builtin: !!g.builtin,
      rule: !!g.rule,
    })),
  };
}

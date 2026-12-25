"use client";

/**
 * <ServerCard inst servers>: the Overview's Server card (instance-overview.html;
 * the old instanceSection of web/servers.js), shown only when there is
 * something to say (servers.js shown(): other usable servers, a worker, a
 * move or an orphaned, moving or unreachable state).
 *
 *   - Move…: the other servers ("<name> (<kind>, <free> free)"), a typed
 *     confirm, POST /move {server}, then the progress sheet.
 *   - While the source copy is kept: Undo move… (within 7 days) and Remove
 *     the old copy… (red). Both are typed confirms whose approve starts
 *     the fresh sign-in in the click itself (no await before freshAuth),
 *     then sends {confirm, …proof}.
 *   - Orphaned: Forget… (red), a typed confirm, DELETE ?forget=1 {confirm}
 *     with no fresh sign-in (the route needs the typed id only).
 *   - On a worker: Lift quarantine…, a confirm whose approve starts the
 *     fresh sign-in, then POSTs the proof.
 *
 * The confirm words are the old showConfirm texts, verbatim. Refusals stay
 * in their dialog; cancelling a dialog ends a sign-in in progress.
 */
import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  api,
  unwrap,
  type AsyncOp,
  type InstanceView,
  type ServersPage,
  type ServerView,
} from "@portcullis/api";
import {
  Button,
  FreshAuthError,
  cancelFreshAuth,
  confirm,
  freshAuth,
  toast,
  typedConfirm,
  type FreshAuthInfo,
  type FreshAuthProof,
} from "@portcullis/ui";
import { useOpProgress } from "../../op/op-progress-context";
import { fullDate, sizeText } from "../../../lib/instance/format";
import {
  moveTargets,
  serverName,
  serverShown,
  serverValue,
  undoOpen,
} from "../../../lib/instance/servers";
import { OverviewCard } from "./card";

const NO_FRESH_AUTH = "Fresh sign-in isn't available: try again in a moment.";
const SIGNIN_CANCELLED = "The sign-in was cancelled: nothing changed.";
const NOTE = "text-sm text-text-muted";
const WARN = "rounded-md border border-warn/60 p-3 text-sm text-warn-text";
const DANGER_BTN = "text-danger-text";

/** "nas-garage (worker, 410 GB free)" (the mockup's option). */
function optionText(s: ServerView): string {
  const kind = s.id === "primary" ? "primary" : s.kind || "worker";
  const free = sizeText(s.data_free);
  return `${s.name} (${kind}${free ? ", " + free + " free" : ""})`;
}

/**
 * The fresh sign-in, started synchronously (the popup needs the click's
 * user activation), then send(proof). Never sends without a proof.
 */
function withProof(
  fa: FreshAuthInfo | null | undefined,
  send: (p: FreshAuthProof) => Promise<void>,
): Promise<void> {
  if (!fa) return Promise.reject(new Error(NO_FRESH_AUTH));
  return freshAuth(fa).then(
    (r) => {
      if (r.kind !== "proof") throw new Error(NO_FRESH_AUTH);
      return send(r.proof);
    },
    (err: unknown) => {
      if (err instanceof FreshAuthError && err.reason === "cancelled")
        throw new Error(SIGNIN_CANCELLED);
      throw err;
    },
  );
}

export function ServerCard({
  inst,
  servers,
}: {
  inst: InstanceView;
  servers: ServersPage | undefined;
}) {
  const id = inst.id;
  const qc = useQueryClient();
  const progress = useOpProgress();
  const targets = moveTargets(inst, servers);
  const [picked, setPicked] = React.useState("");
  const target = targets.some((s) => serverValue(s) === picked)
    ? picked
    : targets[0]
      ? serverValue(targets[0])
      : "";

  if (!serverShown(inst, servers)) return null;

  const on = inst.server && inst.server !== "primary" ? inst.server : "";
  const orphaned = inst.state === "orphaned";
  const fa = servers?.fresh_auth;
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["instances"] });
    void qc.invalidateQueries({ queryKey: ["servers"] });
  };
  /** The accepted operation of one dialog: its progress sheet opens once the dialog has closed. */
  const accepted = () => {
    const a = { opId: null as string | null };
    return {
      set: (op: AsyncOp) => {
        a.opId = op.op_id;
      },
      open: () => {
        if (a.opId !== null) progress.open(id, a.opId || undefined);
      },
    };
  };

  const move = async () => {
    const server = target;
    const after = accepted();
    const toName = serverName(server, servers);
    await confirm({
      title: `Move ${id} to ${toName}?`,
      body: `It stops, is backed up, restored on ${toName} and started there: it's down meanwhile (It is down while it moves.). Its old copy is kept, stopped, for 7 days.`,
      confirmLabel: "Move",
      onApprove: async () => {
        try {
          after.set(
            await unwrap<AsyncOp>(
              await api.POST("/api/instances/{id}/move", {
                params: { path: { id } },
                body: { server },
              }),
            ),
          );
        } finally {
          refresh();
        }
      },
    });
    after.open();
  };

  const undo = async () => {
    const after = accepted();
    const ok = await typedConfirm({
      title: `Undo the move of ${id}?`,
      expected: id,
      body: `Undo the move of ${id}? Changes since the move are lost. Type the instance id to confirm (a fresh sign-in follows):`,
      confirmLabel: "Undo move",
      onApprove: () =>
        withProof(fa, async (proof) => {
          try {
            after.set(
              await unwrap<AsyncOp>(
                await api.POST("/api/instances/{id}/move/undo", {
                  params: { path: { id } },
                  body: { confirm: id, ...proof },
                }),
              ),
            );
          } finally {
            refresh();
          }
        }),
    });
    if (!ok) cancelFreshAuth();
    after.open();
  };

  const leftover = async () => {
    const ok = await typedConfirm({
      title: `Remove the old copy of ${id}?`,
      expected: id,
      body: `Remove the old copy of ${id} (its volumes on the old server)? Undo move isn't possible afterwards. Type the instance id to confirm (a fresh sign-in follows):`,
      confirmLabel: "Remove",
      danger: true,
      onApprove: () =>
        withProof(fa, async (proof) => {
          try {
            await unwrap<InstanceView>(
              await api.DELETE("/api/instances/{id}/move-leftover", {
                params: { path: { id } },
                body: { confirm: id, ...proof },
              }),
            );
          } finally {
            refresh();
          }
        }),
    });
    if (!ok) cancelFreshAuth();
  };

  const forget = async () => {
    const after = accepted();
    await typedConfirm({
      title: `Forget ${id}?`,
      expected: id,
      body: `Forget ${id}? Its state, Keycloak clients and groups are removed; nothing on the revoked server is touched and no backup is taken. Type the instance id to confirm:`,
      confirmLabel: "Forget",
      danger: true,
      // Not a fresh-sign-in route: the typed id only.
      onApprove: async () => {
        try {
          after.set(
            await unwrap<AsyncOp>(
              await api.DELETE("/api/instances/{id}", {
                params: { path: { id }, query: { forget: "1" } },
                body: { confirm: id },
              }),
            ),
          );
        } finally {
          refresh();
        }
      },
    });
    after.open();
  };

  const lift = async () => {
    const ok = await confirm({
      title: `Lift the quarantine of ${id}?`,
      body: `Lift the quarantine of ${id} on ${serverName(on, servers)}? Its bundle is checked and sent again; the agent refuses it again if the cause remains (a fresh sign-in follows).`,
      confirmLabel: "Lift",
      onApprove: () =>
        withProof(fa, async (proof) => {
          try {
            await unwrap(
              await api.POST("/api/instances/{id}/quarantine/lift", {
                params: { path: { id } },
                body: proof,
              }),
            );
            toast.success("Quarantine lifted.");
          } finally {
            refresh();
          }
        }),
    });
    if (!ok) cancelFreshAuth();
  };

  const mf = inst.moved_from;
  const canMove = targets.length > 0 && inst.state !== "moving" && !orphaned;

  return (
    <OverviewCard
      title="Server"
      data-overview-card="server"
      data-srv-inst-box=""
    >
      <div data-srv-inst="" className="space-y-3">
        {on && !orphaned && (
          <dl data-runs-on="">
            <dt className="font-semibold">Runs on</dt>
            <dd className={NOTE}>
              {(servers?.servers || []).find((s) => s.id === on)?.name || on}{" "}
              <code className="font-mono text-sm">{on}</code>
            </dd>
          </dl>
        )}
        {mf && (
          <div className={WARN} data-srv-undo="">
            <p>
              Moved from {serverName(mf.server, servers)} on {fullDate(mf.at)}.{" "}
              {undoOpen(inst)
                ? "Its old copy is kept, stopped, until 7 days after the move: "
                : "The 7 days to undo it are over."}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {undoOpen(inst) && (
                <>
                  <Button
                    write
                    variant="outline"
                    size="sm"
                    data-srv-iact="undo"
                    onClick={() => void undo()}
                  >
                    Undo move…
                  </Button>
                  <span className="text-text-muted">
                    (changes since the move are lost)
                  </span>
                </>
              )}
              <Button
                write
                variant="outline"
                size="sm"
                className={DANGER_BTN}
                data-srv-iact="leftover"
                onClick={() => void leftover()}
              >
                Remove the old copy…
              </Button>
            </div>
          </div>
        )}
        {canMove && (
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Move to"
                data-srv-move-to=""
                className="h-10 min-w-0 flex-1 rounded border border-border bg-surface px-2 text-sm"
                style={{ minHeight: "var(--pc-touch)" }}
                value={target}
                onChange={(e) => setPicked(e.target.value)}
              >
                {targets.map((s) => (
                  <option key={s.id} value={serverValue(s)}>
                    {optionText(s)}
                  </option>
                ))}
              </select>
              <Button
                write
                variant="outline"
                size="sm"
                data-srv-iact="move"
                onClick={() => void move()}
              >
                Move…
              </Button>
            </div>
            <p className={`mt-2 ${NOTE}`}>
              A move stops the app, backs it up, restores it on the other server
              and starts it there: it is down meanwhile. Folders must be unbound
              first.
            </p>
          </div>
        )}
        {orphaned && (
          <div className={WARN} data-srv-orphaned="">
            <p>
              Its server {serverName(inst.server || "", servers)} was revoked:
              it runs nowhere Portcullis can reach. Restore it from a backup (it
              lands on this server; move it afterwards) or Forget it.
            </p>
            <Button
              write
              variant="outline"
              size="sm"
              className={`mt-2 ${DANGER_BTN}`}
              data-srv-iact="forget"
              onClick={() => void forget()}
            >
              Forget…
            </Button>
          </div>
        )}
        {on && !orphaned && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              write
              variant="outline"
              size="sm"
              data-srv-iact="lift"
              onClick={() => void lift()}
            >
              Lift quarantine…
            </Button>
            <span className={NOTE}>
              Only when the doctor shows the instance quarantined on its server
              and you fixed the cause.
            </span>
          </div>
        )}
      </div>
    </OverviewCard>
  );
}

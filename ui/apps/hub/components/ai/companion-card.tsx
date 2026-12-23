'use client';

/**
 * <CompanionCard>: A single companion's card with facts, state, unmatched people, revoke, dismiss.
 */
import * as React from 'react';
import { Badge, Button, Mono, confirm } from '@portcullis/ui';
import { companionFacts } from '../../lib/ai/model';

interface CompanionCardProps {
  companion: any;
  instanceId: string;
  isRunning: boolean;
  onUpdate: () => Promise<void>;
}

export function CompanionCard({ companion, instanceId, isRunning, onUpdate }: CompanionCardProps) {
  const [result, setResult] = React.useState<string>('');
  const [revokeUser, setRevokeUser] = React.useState<string>('');

  const facts = companionFacts(companion);

  const handleSave = async () => {
    if (isRunning) {
      const ok = await confirm({
        title: 'Save AI support',
        body: `The app is running: saving AI support for ${companion.name} restarts it.`,
        confirmLabel: 'Save',
      });
      if (!ok) return;
    }

    try {
      await onUpdate();
      setResult('');
    } catch (err: any) {
      setResult(err.message || 'Failed to save AI support');
    }
  };

  const handleRevoke = async () => {
    const user = revokeUser.trim();
    const ok = await confirm({
      title: user ? `Revoke ${user}'s AI credentials` : 'Revoke AI credentials',
      body: user
        ? `Revoke ${user}'s AI credentials for ${companion.name} now?`
        : `Revoke everyone's AI credentials for ${companion.name} now (revoke_all)?`,
      confirmLabel: 'Revoke',
      danger: !user, // Red for revoke all
    });
    if (!ok) return;

    try {
      // TODO: Call revoke API
      setResult('');
    } catch (err: any) {
      setResult(err.message || 'Failed to revoke credentials');
    }
  };

  const handleDismiss = async (user: string) => {
    const ok = await confirm({
      title: `Dismiss ${user}?`,
      body: 'Only do this once their account was deactivated or deleted in the app: otherwise they keep their access to it.',
      confirmLabel: 'Dismiss',
      danger: true,
    });
    if (!ok) return;

    try {
      // TODO: Call dismiss API
      setResult('');
    } catch (err: any) {
      setResult(err.message || 'Failed to dismiss user');
    }
  };

  const modeText = companion.mode === 'read_write' ? 'Read and write, with confirmations' : 'Read only';

  return (
    <div data-ai-companion={companion.name} className="space-y-4 rounded-lg border border-border bg-surface p-4">
      <div className="flex items-start justify-between">
        <div>
          <h3 className="text-base font-semibold">{companion.name}</h3>
          <div className="mt-1 flex gap-2">
            <Badge variant={companion.state === 'enabled' ? 'success' : 'info'}>{companion.state}</Badge>
            <Badge variant="info">{companion.source}</Badge>
          </div>
        </div>
      </div>

      <p className="text-sm">{companion.sentence}</p>

      {/* Facts */}
      <div className="space-y-1 text-sm">
        <div>
          <span className="font-medium">MCP URL:</span> <Mono className="text-xs">{facts.mcpUrl}</Mono>
        </div>
        <div>
          <span className="font-medium">Server:</span> <Mono className="text-xs">{facts.server}</Mono>
        </div>
        <div>
          <span className="font-medium">Identity:</span> {facts.identity}
        </div>
        <div>
          <span className="font-medium">People:</span> {facts.people}
        </div>
        <div>
          <span className="font-medium">Credentials:</span> {facts.credentials}
        </div>
        <div>
          <span className="font-medium">Asks to confirm:</span> {facts.asksToConfirm}
        </div>
        <div>
          <span className="font-medium">Never allowed:</span> {facts.neverAllowed}
        </div>
      </div>

      {/* Unmatched people */}
      {companion.unmatched && companion.unmatched.length > 0 && (
        <div data-ai-unmatched="" className="space-y-2">
          <p className="text-sm font-medium">Unmatched people (deleted in app):</p>
          {companion.unmatched.map((u: any) => (
            <div key={u.user} className="flex items-center gap-2 text-sm">
              <Mono>{u.user}</Mono>
              <Button
                data-ai-dismiss=""
                data-user={u.user}
                variant="danger"
                size="sm"
                onClick={() => handleDismiss(u.user)}
              >
                Dismiss…
              </Button>
            </div>
          ))}
        </div>
      )}

      {/* Own rules */}
      {companion.own_rules && (
        <p data-ai-own-rules="" className="text-sm text-text-muted">
          {companion.own_rules}
        </p>
      )}

      {/* AI support controls */}
      <div className="space-y-2 border-t border-border pt-3">
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-2 text-sm">
            <input data-ai-sw="" type="checkbox" checked={companion.enabled} onChange={() => {}} />
            AI support
          </label>
        </div>
        <div className="text-sm">
          <span className="font-medium">Mode:</span> <span data-ai-mode="">{modeText}</span>
        </div>
        <Button data-ai-save="" variant="default" size="sm" onClick={handleSave}>
          Save
        </Button>
      </div>

      {/* Revoke */}
      <div className="space-y-2 border-t border-border pt-3">
        <div className="flex items-center gap-2">
          <input
            data-ai-revoke-user=""
            data-pick-population="people"
            data-pick="person"
            type="text"
            placeholder="Person to revoke (empty = everyone)"
            value={revokeUser}
            onChange={(e) => setRevokeUser(e.target.value)}
            className="flex-1 rounded border border-border px-2 py-1 text-sm"
          />
          <Button data-ai-revoke="" variant="danger" size="sm" onClick={handleRevoke}>
            Revoke AI credentials now…
          </Button>
        </div>
        <p className="text-xs text-text-muted">
          Revoke everyone&apos;s or one person&apos;s AI credentials. The companion regenerates them on its next request.
        </p>
      </div>

      {result && (
        <div data-ai-result="" role="alert" className="text-sm text-danger-text">
          {result}
        </div>
      )}
    </div>
  );
}

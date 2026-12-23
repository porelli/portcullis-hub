'use client';

/**
 * <AIProvidersCard>: The model providers card with checkboxes and Save button.
 */
import * as React from 'react';
import { Button, confirm } from '@portcullis/ui';
import type { ProviderView } from '@portcullis/api';

interface AIProvidersCardProps {
  providers: ProviderView[];
  selectedProviders: string[];
  instanceId: string;
  isRunning: boolean;
  onUpdate: (providers: string[]) => Promise<void>;
}

export function AIProvidersCard({ providers, selectedProviders, instanceId, isRunning, onUpdate }: AIProvidersCardProps) {
  const [selected, setSelected] = React.useState<string[]>(selectedProviders);
  const [result, setResult] = React.useState<string>('');

  const handleSave = async () => {
    if (isRunning) {
      const ok = await confirm({
        title: 'Save the model providers?',
        body: 'The app is running: saving its model providers restarts it.',
        confirmLabel: 'Save',
      });
      if (!ok) return;
    }

    try {
      await onUpdate(selected);
      setResult('');
    } catch (err: any) {
      setResult(err.message || 'Failed to save providers');
    }
  };

  const handleToggle = (name: string) => {
    setSelected((prev) => (prev.includes(name) ? prev.filter((p) => p !== name) : [...prev, name]));
  };

  return (
    <div data-ai-providers-sel="" className="space-y-3 rounded-lg border border-border bg-surface p-4">
      <h3 className="text-base font-semibold">Model providers</h3>

      <div className="space-y-2">
        {providers.map((p) => (
          <label key={p.name} className="flex items-start gap-2">
            <input
              type="checkbox"
              data-ai-prov-sel={p.name}
              checked={selected.includes(p.name)}
              onChange={() => handleToggle(p.name)}
              className="mt-1"
            />
            <div className="flex-1 text-sm">
              <div className="font-medium">{p.label}</div>
              <div className="text-text-muted">{p.network_text}</div>
            </div>
          </label>
        ))}
      </div>

      <p className="text-sm text-text-muted">
        Everyone who can open this AI page can use every provider selected for it.
      </p>

      <Button data-ai-prov-sel-save="" variant="default" size="sm" onClick={handleSave}>
        Save…
      </Button>

      {result && (
        <div role="alert" className="text-sm text-danger-text">
          {result}
        </div>
      )}
    </div>
  );
}

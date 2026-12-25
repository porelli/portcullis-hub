/**
 * saveAIDialog(warnings): what a save of the AI settings asks first when
 * it has consequences (saveWarnings: a client unticked). It replaces the
 * old confirm(warn.join('\n\n') + '\n\nSave?'): 7.0's confirm() titled
 * "Save the AI settings?", the warnings as a list (text, never markup),
 * a red Save, Cancel focused. Resolves true to save.
 */
import { confirm } from '@portcullis/ui';

export const SAVE_AI_TITLE = 'Save the AI settings?';

export function saveAIDialog(warnings: readonly string[]): Promise<boolean> {
  return confirm({
    title: SAVE_AI_TITLE,
    body: (
      <ul data-ai-save-warnings="" className="list-disc space-y-1 pl-5">
        {warnings.map((w, i) => (
          <li key={i}>{w}</li>
        ))}
      </ul>
    ),
    confirmLabel: 'Save',
    danger: true,
    hooks: { dialog: 'ai-save-dialog' },
  });
}

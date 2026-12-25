/**
 * The hooks a sub-plan puts on a kit control (Global Constraints, "Hooks":
 * every data-* hook and id of a ticked parity line stays on its element):
 * data-* attributes and an id, nothing else. ApplySwitch takes them as its
 * own props; CardFooter as saveProps / discardProps.
 */
export type HookProps = Record<`data-${string}`, string> & { id?: string };

/** Only the data-* attributes and the id of p (anything else is dropped). */
export function hookProps(p: Readonly<Record<string, unknown>>): HookProps {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(p)) {
    if ((k === 'id' || k.startsWith('data-')) && typeof v === 'string') out[k] = v;
  }
  return out as HookProps;
}

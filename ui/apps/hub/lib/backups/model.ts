/**
 * The Backups tab's pure helpers: archive names, the new instance id's
 * rule and binary sizes (the Plan 4/5 checkpoint's correction: GiB/MiB,
 * as the rest of the UI).
 */

/** The old INSTANCE_ID_RE (an instance id, contract §11). */
export const INSTANCE_ID_RE = /^[a-z][a-z0-9-]{0,30}$/;

/** The new instance id's problem before anything is sent ('' when it's fine). */
export function instanceIdProblem(id: string): string {
  return INSTANCE_ID_RE.test(id) ? '' : 'the instance id must match ' + INSTANCE_ID_RE.source;
}

/**
 * An archive "<instance-id>/<file>" as DELETE /api/backups/{id}/{name}'s
 * path segments. The client encodes each one (encodeURIComponent), as the
 * old archive.split('/').map(encodeURIComponent) did.
 */
export function backupSegments(archive: string): { id: string; name: string } {
  const i = archive.indexOf('/');
  return i < 0 ? { id: archive, name: '' } : { id: archive.slice(0, i), name: archive.slice(i + 1) };
}

/** The archive's file name, without its instance directory (the phone card's). */
export function archiveFile(archive: string): string {
  return backupSegments(archive).name || archive;
}

/** Bytes in binary units: "512 B", "1.5 KiB", "2.2 GiB" ('' for no size). */
export function binarySize(n: number | undefined): string {
  if (typeof n !== 'number' || !(n >= 0)) return '';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return (i ? n.toFixed(1) : String(n)) + ' ' + units[i];
}

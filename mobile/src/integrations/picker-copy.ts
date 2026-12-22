// One check, shared by every caller that deletes a file the system picker copied into the app's cache
// (the Rep check clip in pose-landmarker/pick-clip.ts and the nutrition photo in nutrition/photo.ts).
// Delete only what is certainly the picker's own copy: a file named directly under its cache folder.
// A path with a dot-segment (plain or percent-encoded), the folder itself, a sibling folder that merely
// shares the prefix, or an empty name is refused, so nothing outside the folder is ever deleted.

/** Percent-decodes until the text stops changing (bounded), or null when it cannot be decoded. */
function fullyDecode(text: string): string | null {
  let current = text;
  for (let i = 0; i < 4; i += 1) {
    let next: string;
    try {
      next = decodeURIComponent(current);
    } catch {
      return null;
    }
    if (next === current) return current;
    current = next;
  }
  return null;
}

/**
 * True only for a file named directly under the picker's cache folder. It compares the uri as text and does not
 * resolve symlinks, which is safe because only the picker writes into that folder.
 */
export function isPickerCopy(uri: string, cacheDir: string | null): boolean {
  if (!cacheDir || !uri) return false;
  const folder = cacheDir.replace(/\/+$/, '');
  if (!folder) return false;
  const prefix = `${folder}/`;
  if (!uri.startsWith(prefix)) return false;
  const name = uri.slice(prefix.length);
  if (!name || /[/\\?#]/.test(name)) return false;
  const decoded = fullyDecode(name);
  if (decoded === null || !decoded.trim()) return false;
  if (/[/\\\0]/.test(decoded)) return false;
  return decoded !== '.' && decoded !== '..';
}

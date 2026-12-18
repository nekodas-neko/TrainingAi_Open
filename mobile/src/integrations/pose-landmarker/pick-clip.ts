// Picking one recorded video with the system picker the app already uses for photos (expo-image-picker).
// Opening the picker asks for no camera or storage permission, and the camera is never started.
//
// The picker hands back a copy of the video in the app's cache. That copy is the only file a clip ever
// becomes, so `discard` removes it, and the screen calls `discard` as soon as the clip has been read, stopped
// or failed (#4893: no video, frame or file is kept).

export type PickedClip = {
  uri: string;
  /** The picker's own figure for the video's length, in milliseconds. Null when it gave none. */
  durationMs: number | null;
  /** Removes the picker's cached copy, if there is one. Safe to call more than once. */
  discard: () => void;
};

export type PickerAsset = { uri: string; duration?: number | null };
export type PickerResult = { canceled: boolean; assets?: PickerAsset[] | null };

export type PickClipDeps = {
  launch: () => Promise<PickerResult>;
  /** The folder the picker copies chosen media into, or null where there is none to look in. */
  pickerCacheDir: () => string | null;
  deleteFile: (uri: string) => void;
};

/** True for a file the picker copied into its own cache folder: the only kind this module deletes. */
export function isPickerCopy(uri: string, cacheDir: string | null): boolean {
  if (!cacheDir) return false;
  const prefix = cacheDir.endsWith('/') ? cacheDir : `${cacheDir}/`;
  return uri.startsWith(prefix);
}

function realDeps(): PickClipDeps {
  // Native modules are required when a clip is picked, not when the app starts.
  const picker = require('expo-image-picker') as typeof import('expo-image-picker');
  const files = require('expo-file-system') as typeof import('expo-file-system');
  return {
    launch: () => picker.launchImageLibraryAsync({ mediaTypes: ['videos'], allowsMultipleSelection: false, allowsEditing: false }),
    pickerCacheDir: () => new files.Directory(files.Paths.cache, 'ImagePicker').uri,
    deleteFile: (uri) => new files.File(uri).delete(),
  };
}

/** One video from the system picker, or null when the person backed out. */
export async function pickClip(deps: PickClipDeps = realDeps()): Promise<PickedClip | null> {
  const result = await deps.launch();
  const asset = result.canceled ? null : (result.assets?.[0] ?? null);
  if (!asset) return null;
  let discarded = false;
  return {
    uri: asset.uri,
    durationMs: typeof asset.duration === 'number' && Number.isFinite(asset.duration) && asset.duration >= 0 ? asset.duration : null,
    discard: () => {
      if (discarded) return;
      discarded = true;
      if (!isPickerCopy(asset.uri, deps.pickerCacheDir())) return;
      try {
        deps.deleteFile(asset.uri);
      } catch {
        // The cache is cleared by the system in time; a failed delete must not turn a finished read into an error.
      }
    },
  };
}

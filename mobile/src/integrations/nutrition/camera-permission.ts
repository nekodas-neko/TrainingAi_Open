/** What the barcode scanner shows when it has no camera access (#4364). */
export type CameraPermission = { granted: boolean; canAskAgain: boolean };

export function scannerPrompt(permission: CameraPermission | null | undefined): {
  message: string | null;
  button: 'Allow camera access' | 'Open settings';
} {
  // Once Android has stopped asking, a button that asks again does nothing: send the person to settings.
  if (permission && !permission.granted && !permission.canAskAgain) {
    return {
      message: 'The camera is off for TrainingAi. Turn it on in settings to scan barcodes.',
      button: 'Open settings',
    };
  }
  return { message: null, button: 'Allow camera access' };
}

/** A denied camera, as its own error so a screen can offer Open settings instead of guessing from text (#4364). */
export class CameraDeniedError extends Error {
  constructor(readonly canAskAgain: boolean) {
    super(
      canAskAgain
        ? 'TrainingAi needs the camera to take a photo. Try again and allow it, or choose a photo instead.'
        : 'The camera is off for TrainingAi. Turn it on in settings to take a photo, or choose a photo instead.',
    );
    this.name = 'CameraDeniedError';
  }
}

/** What a person reads when a food photo could not be picked or prepared. No developer wording. */
export const PHOTO_FAILED = 'Could not prepare or save the photo. Try again.';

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

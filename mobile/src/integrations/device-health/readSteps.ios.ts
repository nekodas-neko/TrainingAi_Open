// No Health Connect off Android; Apple Health steps are not read for a window yet.
export async function readDeviceStepsBetween(_startMs: number, _endMs: number): Promise<number | null> {
  return null;
}

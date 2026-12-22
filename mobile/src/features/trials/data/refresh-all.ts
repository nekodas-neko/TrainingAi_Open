/** One retry for a screen with several reads: each is refreshed, so none is left failed behind the others. */
export const refreshAll =
  (...reads: readonly { refresh: () => void }[]) =>
  () => {
    for (const read of reads) read.refresh();
  };

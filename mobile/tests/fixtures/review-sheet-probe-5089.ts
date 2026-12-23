// Records the day the evening review was opened on; everything else on the screen is a stand-in.
export const opened: { date: string | null } = { date: null };
export const EndOfDaySheet = ({ date }: { date: string }) => {
  opened.date = date;
  return null;
};

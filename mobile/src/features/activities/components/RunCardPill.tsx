import { View } from "react-native";
import { Badge } from "../../../shared/ui";

/**
 * The pill above a run card. Only the recommended card says anything ("Recommended"); the others
 * keep the same height with an invisible pill, so the carousel does not jump between cards.
 */
export function RunCardPill({ recommended }: { recommended: boolean }) {
  if (recommended) return <Badge label="Recommended" />;
  return (
    <View aria-hidden style={{ opacity: 0 }}>
      <Badge label=" " />
    </View>
  );
}

import type { ComponentProps, ReactNode } from "react";
import { View } from "react-native";
import { AppButton } from "./AppButton";
import { Stack } from "./Stack";

/**
 * The footer of a multi-step sheet: an optional secondary button at its own width, and the main
 * button (the child) filling the rest, so the main action sits in the same place on every step (#4361).
 */
export function SheetFooter({
  back,
  children,
}: {
  back?: Pick<ComponentProps<typeof AppButton>, "title" | "onPress">;
  children: ReactNode;
}) {
  return (
    <Stack direction="row" gap="md">
      {back && (
        <AppButton
          title={back.title}
          onPress={back.onPress}
          variant="secondary"
        />
      )}
      <View style={{ flex: 1 }}>{children}</View>
    </Stack>
  );
}

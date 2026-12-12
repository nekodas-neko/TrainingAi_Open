import { Linking } from 'react-native';
import { AppButton } from '../../../shared/ui';

/** The button under a denied-camera message: it opens the phone's settings for this app (#4364, #4372). */
export function OpenSettingsButton() {
  return <AppButton title="Open settings" variant="secondary" onPress={() => void Linking.openSettings()} />;
}

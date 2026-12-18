import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import type { PoseLandmarkerNative } from './types';

// Absent on iOS and on builds made before the module existed.
export const poseLandmarker: PoseLandmarkerNative | null =
  Platform.OS === 'android' ? requireOptionalNativeModule<PoseLandmarkerNative>('PoseLandmarker') : null;

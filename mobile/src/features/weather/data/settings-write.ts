import { reportWrite } from '../../../shared/attempt-write';

type ConfigureStore<P> = { configure(patch: P): Promise<unknown> | unknown; retry(): Promise<unknown> | unknown };

// The weather switch, unit control and city pick. A refused write leaves the stored setting as it
// was, so the switch and unit control read it back; the notice says why.
export function saveWeatherSetting<P>(
  store: ConfigureStore<P>,
  patch: P,
  show: (notice: string | null) => void,
  alive?: () => boolean,
): Promise<void> {
  return reportWrite(() => store.configure(patch), 'Could not save your weather settings.', show, alive);
}

export function refreshWeather<P>(
  store: ConfigureStore<P>,
  show: (notice: string | null) => void,
  alive?: () => boolean,
): Promise<void> {
  return reportWrite(() => store.retry(), 'Could not refresh the weather.', show, alive);
}

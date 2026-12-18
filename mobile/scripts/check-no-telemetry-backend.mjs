// Fails when Gradle's resolved dependency graph contains Google's datatransport CCT backend (the
// code that uploads usage statistics). Reads the text of `./gradlew :app:dependencies
// --configuration releaseRuntimeClasspath`, from a file argument or stdin.
import { readFileSync } from 'node:fs';

export function findTelemetryBackend(graphText) {
  return graphText.split('\n').filter((l) => /transport-backend-cct/.test(l));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const file = process.argv[2];
  const text = readFileSync(file ?? 0, 'utf8');
  if (!/mediapipe/.test(text)) {
    console.error('The dependency graph does not mention mediapipe: wrong configuration or empty output.');
    process.exit(2);
  }
  const hits = findTelemetryBackend(text);
  if (hits.length) {
    console.error('transport-backend-cct is in the release runtime classpath:\n' + hits.join('\n'));
    process.exit(1);
  }
  console.log('No transport-backend-cct in the release runtime classpath.');
}

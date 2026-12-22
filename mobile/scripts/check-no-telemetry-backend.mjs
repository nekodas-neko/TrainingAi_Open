// Fails when Gradle's resolved dependency graph holds Google's datatransport CCT backend (the code
// that uploads usage statistics) underneath the MediaPipe pose library. Reads the text of
// `./gradlew :app:dependencies --configuration releaseRuntimeClasspath`, from a file argument.
//
// Only the chains through com.google.mediapipe fail the check: the app's ML Kit barcode scanner
// (expo-camera) brings the same backend by its own path, which this module cannot remove; those
// chains are listed so the owner can see them (tracked in its own issue).
import { readFileSync } from 'node:fs';

const BACKEND = /transport-backend-cct/;

/** The chain of dependency lines above each hit, root first, ending with the hit itself. */
export function parentChains(graphText) {
  const lines = graphText.split('\n');
  const depth = (l) => l.match(/^[|\s]*/)?.[0].length ?? 0;
  const strip = (l) => l.replace(/^[|\s]*[+\\]---\s*/, '').trim();
  const out = [];
  lines.forEach((line, i) => {
    if (!BACKEND.test(line)) return;
    const chain = [strip(line)];
    let d = depth(line);
    for (let j = i - 1; j >= 0 && d > 0; j--) {
      const dj = depth(lines[j]);
      if (dj < d && /---/.test(lines[j])) {
        chain.unshift(strip(lines[j]));
        d = dj;
      }
    }
    out.push(chain);
  });
  return out;
}

/** Chains where the backend sits under the pose library (a failure of this module's promise). */
export function findTelemetryBackend(graphText) {
  return parentChains(graphText).filter((chain) => chain.some((l) => /^com\.google\.mediapipe:/.test(l)));
}

const show = (chains) => chains.map((c) => c.join('\n  -> ')).join('\n---\n');

if (import.meta.url === `file://${process.argv[1]}`) {
  const text = readFileSync(process.argv[2] ?? 0, 'utf8');
  if (!/com\.google\.mediapipe:tasks-vision/.test(text)) {
    console.error('The dependency graph does not hold the pose library: wrong configuration or empty output.');
    process.exit(2);
  }
  const bad = findTelemetryBackend(text);
  const all = parentChains(text);
  if (all.length > bad.length) {
    console.log(`Note: ${all.length - bad.length} other chain(s) reach transport-backend-cct outside the pose library (not this module's):`);
    console.log(show(all.filter((c) => !bad.includes(c))));
  }
  if (bad.length) {
    console.error('The pose library brings transport-backend-cct (usage statistics to Google):\n' + show(bad));
    process.exit(1);
  }
  console.log('No transport-backend-cct under the pose library in the release runtime classpath.');
}

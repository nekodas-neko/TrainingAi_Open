// Fails when Gradle's resolved dependency graph contains Google's datatransport CCT backend (the
// code that uploads usage statistics). Reads the text of `./gradlew :app:dependencies
// --configuration releaseRuntimeClasspath`, from a file argument or stdin.
import { readFileSync } from 'node:fs';

export function findTelemetryBackend(graphText) {
  return graphText.split('\n').filter((l) => /transport-backend-cct/.test(l));
}

// The chain of dependency lines above each hit, so a failure says which library pulled it in.
export function parentChains(graphText) {
  const lines = graphText.split('\n');
  const depth = (l) => (l.match(/^[|\s]*/)?.[0].length ?? 0);
  const out = [];
  lines.forEach((line, i) => {
    if (!/transport-backend-cct/.test(line)) return;
    const chain = [line.replace(/^[|\s]*[+\\]---\s*/, '').trim()];
    let d = depth(line);
    for (let j = i - 1; j >= 0 && d > 0; j--) {
      const dj = depth(lines[j]);
      if (dj < d && /---/.test(lines[j])) {
        chain.unshift(lines[j].replace(/^[|\s]*[+\\]---\s*/, '').trim());
        d = dj;
      }
    }
    out.push(chain.join('\n  -> '));
  });
  return out;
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
    console.error('\nWho asks for it (the line and its parents, from the graph):\n' + parentChains(text).join('\n---\n'));
    process.exit(1);
  }
  console.log('No transport-backend-cct in the release runtime classpath.');
}

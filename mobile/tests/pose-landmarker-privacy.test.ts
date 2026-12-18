import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

// The module's promises, held as checks: nothing leaves the phone and no file is written.
const root = join(import.meta.dirname, '..', 'modules', 'pose-landmarker');

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === '__check_fixture__') continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}
const kotlinMain = walk(join(root, 'android', 'src', 'main')).filter((p) => p.endsWith('.kt'));

test('the module asks Android for no permission at all', () => {
  const manifest = readFileSync(join(root, 'android', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
  assert.doesNotMatch(manifest, /uses-permission/);
});

// This reads only our own Kotlin: it cannot see what a library does. The library's telemetry is
// held out by pose-landmarker-telemetry.test.ts and the Gradle graph check in CI.
test('no Kotlin source can open a network connection or write a file', () => {
  assert.ok(kotlinMain.length > 0);
  const forbidden = /HttpURLConnection|HttpsURLConnection|java\.net\.|okhttp|OkHttp|URL\(|Socket|FileOutputStream|FileWriter|openFileOutput|createTempFile|writeBytes|writeText|\.compress\(|MediaStore|openOutputStream|getExternalFilesDir|cacheDir|filesDir/;
  for (const file of kotlinMain) {
    const code = readFileSync(file, 'utf8')
      .split('\n')
      .filter((l) => !l.trim().startsWith('//'))
      .join('\n');
    assert.doesNotMatch(code, forbidden, file);
  }
});

test('the module refuses http(s) sources', () => {
  const src = readFileSync(join(root, 'android', 'src', 'main', 'java', 'expo', 'modules', 'poselandmarker', 'ClipSource.kt'), 'utf8');
  assert.match(src, /"content"/);
  assert.match(src, /"file"/);
  assert.doesNotMatch(src, /"https?"/);
});

test('the one library is pinned to an exact version and the model file is bundled', () => {
  const gradle = readFileSync(join(root, 'android', 'build.gradle'), 'utf8');
  const deps = [...gradle.matchAll(/^\s*implementation\s+'([^']+)'/gm)].map((m) => m[1]);
  assert.deepEqual(deps.filter((d) => d.startsWith('com.google.mediapipe:')), ['com.google.mediapipe:tasks-vision:0.10.26']);
  assert.ok(!deps.some((d) => /[+\[]|latest/.test(d)), 'no floating versions');
  const model = join(root, 'android', 'src', 'main', 'assets', 'pose_landmarker_lite.task');
  assert.ok(existsSync(model));
  const size = statSync(model).size;
  assert.ok(size > 1_000_000 && size < 10_000_000, `model is ${size} bytes`);
});

test('the module is registered for Android only, under the name the wrapper asks for', () => {
  const cfg = JSON.parse(readFileSync(join(root, 'expo-module.config.json'), 'utf8'));
  assert.deepEqual(cfg.platforms, ['android']);
  assert.deepEqual(cfg.android.modules, ['expo.modules.poselandmarker.PoseLandmarkerModule']);
  const mod = readFileSync(join(root, 'android', 'src', 'main', 'java', 'expo', 'modules', 'poselandmarker', 'PoseLandmarkerModule.kt'), 'utf8');
  assert.match(mod, /Name\("PoseLandmarker"\)/);
  assert.match(readFileSync(join(import.meta.dirname, '..', 'src', 'integrations', 'pose-landmarker', 'platform.native.ts'), 'utf8'), /'PoseLandmarker'/);
});

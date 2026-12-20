// Reads the app's MERGED Android manifest after a build and fails when any of Google's datatransport
// components that upload usage statistics survived the merge. The pose module removes them with
// tools:node="remove" (#4893, #4899); this proves the removal holds in the app that is built, not
// only in the module's own manifest (#4908). It also lists every exported component, so a change
// in what other apps can start shows up in the job log.
// For the release build (#4932) it also fails on any exported component outside EXPORTED_ALLOWLIST,
// on android:debuggable="true", and on a component with an intent filter but no exported attribute
// (Android 12+ refuses to install an APK with that, and older readers treat it as exported).
// Usage: node scripts/check-merged-manifest.mjs [path to the merged AndroidManifest.xml | debug | release]
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const TELEMETRY_COMPONENTS = [
  'com.google.android.datatransport.runtime.backends.TransportBackendDiscovery',
  'com.google.android.datatransport.runtime.scheduling.jobscheduling.JobInfoSchedulerService',
  'com.google.android.datatransport.runtime.scheduling.jobscheduling.AlarmManagerSchedulerBroadcastReceiver',
];

/**
 * Every component other apps may start, each with why. A name is matched in full: a leading `.` or a bare
 * name is resolved against the manifest's package, as Android does, never matched by its ending. Adding a line here is a security review.
 */
export const EXPORTED_ALLOWLIST = [
  { name: '.MainActivity', reason: 'The launcher activity and the deep-link target for the app scheme.' },
  { name: 'ViewPermissionUsageActivity', reason: 'Health Connect: the alias it opens to show why the app reads health data (guarded by START_VIEW_PERMISSION_USAGE).' },
  { name: 'androidx.profileinstaller.ProfileInstallReceiver', reason: 'AndroidX baseline-profile installer; guarded by the DUMP permission, so only adb or the system can call it.' },
  { name: 'androidx.health.platform.client.impl.sdkservice.HealthDataSdkService', reason: 'Health Connect client library: the service the Health Connect app binds to for permission and data callbacks.' },
  { name: 'com.google.firebase.iid.FirebaseInstanceIdReceiver', reason: 'Firebase library receiver, guarded by the c2dm SEND permission, so only the system push service can call it.' },
];

/** The opening tag of every activity, activity-alias, service, receiver and provider, with its name and exported flag. */
export function components(xml) {
  const out = [];
  for (const m of xml.matchAll(/<(activity-alias|activity|service|receiver|provider)\b([^>]*?)(\/?)>/g)) {
    const attrs = m[2];
    const selfClosed = m[3] === '/';
    const body = selfClosed ? '' : xml.slice(m.index + m[0].length, xml.indexOf(`</${m[1]}>`, m.index + m[0].length));
    const hasIntentFilter = /<intent-filter\b/.test(body);
    const name = attrs.match(/android:name="([^"]+)"/)?.[1] ?? '';
    const exported = attrs.match(/android:exported="([^"]+)"/)?.[1] ?? null;
    const permission = attrs.match(/android:permission="([^"]+)"/)?.[1] ?? null;
    out.push({ kind: m[1], name, exported, permission, hasIntentFilter });
  }
  return out;
}

/** The telemetry components present in the merged manifest (empty when the removal held). */
export function telemetryLeft(xml) {
  const names = new Set(components(xml).map((c) => c.name));
  return TELEMETRY_COMPONENTS.filter((n) => names.has(n));
}

/** A component name as Android reads it: `.X` and a bare `X` belong to the manifest's package. */
export function resolveName(name, pkg) {
  if (name.startsWith('.')) return `${pkg}${name}`;
  if (!name.includes('.') && pkg) return `${pkg}.${name}`;
  return name;
}

/** Exported components not on the allowlist, compared on the full resolved class name. */
export function unexpectedExported(xml) {
  const pkg = xml.match(/<manifest\b[^>]*?\spackage="([^"]+)"/)?.[1] ?? '';
  const allowed = new Set(EXPORTED_ALLOWLIST.map((a) => resolveName(a.name, pkg)));
  return components(xml).filter((c) => c.exported === 'true' && !allowed.has(resolveName(c.name, pkg)));
}

/** Components with an intent filter and no android:exported attribute. */
export function implicitlyExported(xml) {
  return components(xml).filter((c) => c.hasIntentFilter && c.exported === null);
}

/** True when the application or manifest carries android:debuggable="true". */
export function isDebuggable(xml) {
  return /android:debuggable="true"/.test(xml);
}

/** The merged manifest of one build variant ('debug' or 'release'), found explicitly. */
export function findMerged(dir, variant) {
  if (variant !== 'debug' && variant !== 'release') throw new Error(`variant must be debug or release, got ${variant}`);
  const hits = [];
  const walk = (d) => {
    for (const e of readdirSync(d)) {
      const p = join(d, e);
      if (statSync(p).isDirectory()) walk(p);
      else if (e === 'AndroidManifest.xml' && /merged_manifest/.test(p) && p.split(/[\\/]/).includes(variant)) hits.push(p);
    }
  };
  walk(dir);
  return hits;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const given = process.argv[2];
  const variant = given === 'debug' || given === 'release' ? given : null;
  const paths = given && !variant ? [given] : variant ? findMerged('android/app/build/intermediates', variant) : findMerged('android/app/build/intermediates', 'debug');
  if (paths.length === 0) {
    console.error(`check-merged-manifest: no merged AndroidManifest.xml found under android/app/build/intermediates${variant ? ` for ${variant}` : ''}`);
    process.exit(1);
  }
  // The strict checks apply to a release build; a debug build is expected to be debuggable.
  const strict = variant === 'release' || (!variant && /release/i.test(given ?? ''));
  let failed = false;
  for (const p of paths) {
    const xml = readFileSync(p, 'utf8');
    const left = telemetryLeft(xml);
    const exported = components(xml).filter((c) => c.exported === 'true');
    console.log(`check-merged-manifest: ${p}`);
    for (const c of exported) console.log(`  exported ${c.kind} ${c.name}${c.permission ? ` (permission ${c.permission})` : ''}`);
    if (left.length > 0) {
      failed = true;
      for (const n of left) console.error(`  usage-statistics component still in the merged manifest: ${n}`);
    } else {
      console.log('  no usage-statistics component in the merged manifest');
    }
    if (strict) {
      for (const c of unexpectedExported(xml)) {
        failed = true;
        console.error(`  exported ${c.kind} not on the allowlist: ${c.name}`);
      }
      for (const c of implicitlyExported(xml)) {
        failed = true;
        console.error(`  ${c.kind} ${c.name} has an intent filter and no android:exported attribute`);
      }
      if (isDebuggable(xml)) {
        failed = true;
        console.error('  android:debuggable="true" in a release manifest');
      }
    }
  }
  process.exit(failed ? 1 : 0);
}

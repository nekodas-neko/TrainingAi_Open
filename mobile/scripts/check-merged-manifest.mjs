// Reads the app's MERGED Android manifest after a build and fails when any of Google's datatransport
// components that upload usage statistics survived the merge. The pose module removes them with
// tools:node="remove" (#4893, #4899); this proves the removal holds in the app that is built, not
// only in the module's own manifest (#4908). It also lists every exported component, so a change
// in what other apps can start shows up in the job log.
// Usage: node scripts/check-merged-manifest.mjs [path to the merged AndroidManifest.xml]
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const TELEMETRY_COMPONENTS = [
  'com.google.android.datatransport.runtime.backends.TransportBackendDiscovery',
  'com.google.android.datatransport.runtime.scheduling.jobscheduling.JobInfoSchedulerService',
  'com.google.android.datatransport.runtime.scheduling.jobscheduling.AlarmManagerSchedulerBroadcastReceiver',
];

/** The opening tag of every activity, activity-alias, service, receiver and provider, with its name and exported flag. */
export function components(xml) {
  const out = [];
  for (const m of xml.matchAll(/<(activity-alias|activity|service|receiver|provider)\b([^>]*)>/g)) {
    const attrs = m[2];
    const name = attrs.match(/android:name="([^"]+)"/)?.[1] ?? '';
    const exported = attrs.match(/android:exported="([^"]+)"/)?.[1] ?? null;
    const permission = attrs.match(/android:permission="([^"]+)"/)?.[1] ?? null;
    out.push({ kind: m[1], name, exported, permission });
  }
  return out;
}

/** The telemetry components present in the merged manifest (empty when the removal held). */
export function telemetryLeft(xml) {
  const names = new Set(components(xml).map((c) => c.name));
  return TELEMETRY_COMPONENTS.filter((n) => names.has(n));
}

function findMerged(dir) {
  const hits = [];
  const walk = (d) => {
    for (const e of readdirSync(d)) {
      const p = join(d, e);
      if (statSync(p).isDirectory()) walk(p);
      else if (e === 'AndroidManifest.xml' && /merged_manifest/.test(p) && /debug|release/i.test(p)) hits.push(p);
    }
  };
  walk(dir);
  return hits;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const given = process.argv[2];
  const paths = given ? [given] : findMerged('android/app/build/intermediates');
  if (paths.length === 0) {
    console.error('check-merged-manifest: no merged AndroidManifest.xml found under android/app/build/intermediates');
    process.exit(1);
  }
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
  }
  process.exit(failed ? 1 : 0);
}

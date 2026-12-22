import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const manifest = readFileSync('android/app/src/main/AndroidManifest.xml', 'utf8')
const filePaths = readFileSync('android/app/src/main/res/xml/file_paths.xml', 'utf8')

function receiver(name: string) {
  const start = manifest.indexOf(`android:name="${name}"`)
  expect(start).toBeGreaterThan(-1)
  return manifest.slice(start, manifest.indexOf('</receiver>', start))
}

describe('Capacitor manifest exposure', () => {
  it.each(['.oura.OuraBootReceiver', '.scale.ScaleBootReceiver'])(
    '%s is not exported, and still listens for boot and update',
    (name) => {
      const block = receiver(name)
      expect(block).toContain('android:exported="false"')
      expect(block).toContain('android.intent.action.BOOT_COMPLETED')
      expect(block).toContain('android.intent.action.MY_PACKAGE_REPLACED')
    },
  )

  it('no receiver or service is exported', () => {
    for (const match of manifest.matchAll(/<(receiver|service)\b[^>]*>/g)) {
      expect(match[0], match[0]).not.toContain('android:exported="true"')
    }
  })

  it('the file provider shares from the app folders only, not all external storage', () => {
    expect(filePaths).not.toMatch(/<external-path\b/)
    expect(filePaths).toMatch(/<external-files-path\b/)
    expect(filePaths).toMatch(/<cache-path\b/)
  })
})

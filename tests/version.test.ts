// @ts-ignore Bun supplies its test runner.
import { expect, test } from 'bun:test'
import { version as packageVersion } from '../package.json'
import { version as manifestVersion } from '../spindle.json'
import { versionLabel } from '../src/ui/version-label'

test('package and Spindle use the same release or staging SemVer', () => {
  expect(manifestVersion).toBe(packageVersion)
  expect(packageVersion).toMatch(/^0\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-staging\.[1-9]\d*)?$/)
})

test('only staging builds have a fourth number in Settings', () => {
  expect(versionLabel('0.4.1-staging.1')).toBe('0.4.1.1 (staging)')
  expect(versionLabel('0.4.1-staging.12')).toBe('0.4.1.12 (staging)')
  expect(versionLabel('0.4.1')).toBe('0.4.1')
})

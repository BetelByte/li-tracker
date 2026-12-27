/** Show the staging build as a fourth number; keep stable release labels unchanged. */
export function versionLabel(version: string): string {
  return version.replace(/-staging\.(\d+)$/, '.$1 (staging)')
}

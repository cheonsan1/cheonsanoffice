export function applyAndroidConfig(genRoot?: string): {
  applied: boolean
  manifestPath?: string
  reason?: string
  v2Test?: boolean
}

export function applyApplicationAttributes(manifest: string): string

export function isV2TestAppEnabled(env?: Record<string, string | undefined>): boolean

export function applyIosConfig(genRoot?: string): {
  applied: boolean
  plistPath?: string
  entitlementsOut?: string
  pbxprojPatched?: boolean
  localizedStringsOut?: string
  localizedNamePbxprojPatched?: boolean
  knownRegions?: boolean
  reason?: string
}

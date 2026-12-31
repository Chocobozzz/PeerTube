import { formatICU, getDisplayHost } from '@app/helpers'

export function buildMuteHostsLabel (hosts: string[], type: 'mute' | 'unmute') {
  const uniqueHosts = Array.from(new Set(hosts.filter(h => !!h)))

  if (uniqueHosts.length === 1) {
    const host = getDisplayHost(uniqueHosts[0])

    return type === 'mute'
      ? $localize`Mute ${host}`
      : $localize`Unmute ${host}`
  }

  return type === 'mute'
    ? formatICU($localize`{count, plural, =1 {Mute platform} other {Mute platforms}}`, { count: uniqueHosts.length })
    : formatICU($localize`{count, plural, =1 {Unmute platform} other {Unmute platforms}}`, { count: uniqueHosts.length })
}

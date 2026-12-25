import type { Scene, WeatherKind } from '../shared'

export function Weather({ kind, size = 64 }: {kind: WeatherKind; size?: number}) {
  const sun = ['clear', 'partly', 'heat', 'cold'].includes(kind)
  const cloud = ['partly', 'cloudy', 'rain', 'storm', 'snow', 'fog'].includes(kind)
  return <svg class="lit-wx" data-weather={kind} width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
    {sun && <><g class="lit-wx-rays" stroke="#ffc66c" stroke-width="3" stroke-linecap="round">{Array.from({length: 8}, (_, i) => <path key={i} d="M50 15v8" transform={`rotate(${i * 45} 50 48)`} />)}</g><circle cx="50" cy="48" r="18" fill={kind === 'cold' ? '#bbdcff' : '#ffd58b'} /></>}
    {cloud && <><path class="lit-wx-cloud c2" fill="#96b6d0" d="M30 48a10 10 0 0 1 11-10 16 16 0 0 1 29 0 11 11 0 1 1 0 22H39a11 11 0 0 1-9-12Z"/><path class="lit-wx-cloud" fill={kind === 'storm' ? '#a0b0d1' : '#dbeef7'} d="M12 54a12 12 0 0 1 12-12 19 19 0 0 1 35 0 13 13 0 1 1 0 26H24a13 13 0 0 1-12-14Z"/></>}
    {['rain', 'storm', 'snow'].includes(kind) && Array.from({length: 6}, (_, i) => kind === 'snow' ? <circle key={i} class="lit-wx-flake" cx={23 + i * 10} cy={72 + i % 2 * 7} r="2.4" fill="#eafaff" style={{animationDelay: `${i * -.51}s`}} /> : <path key={i} class="lit-wx-drop" d={`M${24 + i * 10} ${69 + i % 2 * 7}l-4 7`} stroke="#9bdfff" stroke-width="3" stroke-linecap="round" style={{animationDelay: `${i * -.21}s`}} />)}
    {kind === 'storm' && <path class="lit-wx-bolt" d="M54 55 43 74h10l-5 17 19-23H55l6-13Z" fill="#ffe398" />}
    {kind === 'fog' && [65, 73, 81].map((y,i) => <path key={y} class={`lit-wx-fog f${i}`} d={`M${12 + i * 5} ${y}h${65 - i * 8}`} stroke="#dceaf1" stroke-width="4" stroke-linecap="round" />)}
    {kind === 'wind' && [38, 53, 68].map((y,i) => <path key={y} class={`lit-wx-gust g${i}`} d={`M10 ${y}h58q20 0 10-11`} fill="none" stroke="#8bccc9" stroke-width="4" stroke-linecap="round" />)}
    {kind === 'heat' && [37, 50, 63].map((x,i) => <path key={x} class={`lit-wx-haze h${i}`} d={`M${x} 83q-7-5 0-10t0-10`} fill="none" stroke="#ffac81" stroke-width="3" />)}
    {kind === 'cold' && [22, 72, 82].map((x,i) => <path key={x} class={`lit-wx-sparkle s${i}`} d={`M${x} ${56+i*9}v10m-5-5h10`} stroke="#cdeaff" stroke-width="2" />)}
  </svg>
}
export function WeatherWidget({ scene, close }: {scene?: Scene; close: () => void}) {
  return <aside class="lit-scope lit-widget" aria-label="In-world weather"><div class="lit-widget-inner"><Weather kind={scene?.weatherKind ?? 'cloudy'} size={54} /><div class="lit-widget-text"><strong class="lit-widget-weather">{scene?.weather || 'No weather yet'}</strong><span class="lit-widget-loc">{scene?.location || 'Awaiting scene'}</span><span class="lit-widget-time">{scene?.datetime}</span></div></div><button type="button" class="lit-widget-close" aria-label="Close weather widget" onClick={close}>×</button><div class="lit-widget-bar" /></aside>
}

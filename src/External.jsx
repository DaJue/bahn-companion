import { Capacitor } from '@capacitor/core'
import { Browser } from '@capacitor/browser'

export function External({ href, className, children }) {
  return <a href={href} className={className} target="_blank" rel="noreferrer" onClick={event => {
    if (!Capacitor.isNativePlatform()) return
    event.preventDefault()
    void Browser.open({ url: href }).catch(() => window.open(href, '_blank', 'noopener,noreferrer'))
  }}>{children}</a>
}

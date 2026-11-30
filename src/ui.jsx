import { ArrowRight, ChevronRight, Map, TrainFront } from 'lucide-react'

export function Route({ from, to }) {
  return <span className="route"><span>{from}</span><ArrowRight aria-hidden="true" /><span>{to}</span></span>
}

export function Delay({ delay, cancelled }) {
  if (cancelled) return <span className="badge bad">已取消</span>
  if (delay > 0) return <span className="badge delay">+{delay} 分钟</span>
  if (delay < 0) return <span className="badge ok">提前 {Math.abs(delay)} 分钟</span>
  if (delay === 0) return <span className="badge ok">准点</span>
  return null
}

export function ErrorMessage({ children }) {
  return children ? <p className="message error" role="alert">{children}</p> : null
}

export function Empty({ icon: Icon = TrainFront, title, children }) {
  return <div className="empty"><Icon aria-hidden="true" /><h3>{title}</h3>{children && <p>{children}</p>}</div>
}

export function MapButton({ onClick, station }) {
  return <button type="button" className="text-button map-button" aria-label={'查看 ' + station + ' 站图'} onClick={onClick}>
    <Map size={19} /><span>查看站图</span><ChevronRight size={15} />
  </button>
}

export function Hero({ title, description }) {
  return <section className="hero">
    <svg viewBox="0 0 775 175" preserveAspectRatio="xMaxYMid meet" aria-hidden="true" className="tracks">
      <path d="M0 137h132c44 0 56-37 112-37h143c53 0 59-48 123-48h265" />
      <path d="M20 121h100c45 0 55-47 109-47h145c53 0 62-49 124-49h277" />
      <path d="M425 128h11c50 0 62-50 123-50h216" />
    </svg>
    <div><h1>{title}</h1><p>{description}</p></div>
  </section>
}

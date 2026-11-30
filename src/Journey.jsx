import { Fragment, useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, ExternalLink, Footprints, MapPinned, RefreshCw, Save, TrainFront, Trash2 } from 'lucide-react'
import { Delay, Empty, ErrorMessage, MapButton, Route } from './ui.jsx'
import { JourneyMaps } from './Maps.jsx'
import { TrainInsights } from './TrainInsights.jsx'
import { External } from './External.jsx'
import { displayDate, displayTime, endpoints, rail } from './model.js'

function EventTime({ event, label, stop, edge, onMap }) {
  const plan = event?.planned
  const change = event?.platform && event.plannedPlatform && event.platform !== event.plannedPlatform
  return <div className={'event-row' + (edge ? ' major' : '')}>
    <span className="event-dot" />
    <div className="stop-name">{stop.name}</div>
    <div className="event-time"><span>计划{label}</span><strong>{displayTime(plan)}</strong></div>
    <div className="event-time estimate">
      <span>{event?.cancelled ? label + '状态' : '预计' + label}</span>
      <div className="time-status">
        {!event?.cancelled && <strong>{displayTime(event?.expected)}</strong>}
        <Delay delay={event?.delay} cancelled={event?.cancelled} />
      </div>
    </div>
    <div className={'platform' + (change ? ' changed' : '')}>
      <span>站台{change ? '变更' : ''}</span>
      <strong>{change && <del>{event.plannedPlatform}</del>}{event?.platform ?? event?.plannedPlatform ?? '—'}</strong>
    </div>
    <MapButton station={stop.name} onClick={() => onMap(stop)} />
  </div>
}

function Leg({ leg, onMap }) {
  const [expanded, setExpanded] = useState(false)
  const [full, setFull] = useState(false)
  const stops = leg.stops
  const earlier = leg.before ?? []
  const later = leg.after ?? []
  const between = stops.slice(1, -1)
  const expandable = stops.length > 2 || earlier.length > 0 || later.length > 0

  return <section className="leg">
    {full && earlier.map((stop, index) => <EventTime key={index} event={stop.departure ?? stop.arrival}
      stop={stop} label={stop.departure ? '发车' : '到达'} onMap={onMap} />)}
    <EventTime event={stops[0].departure ?? stops[0].arrival} label="发车" stop={stops[0]} edge onMap={onMap} />
    <div className="leg-info">
      <span className={'train-pill' + (leg.mode === 'walk' ? ' walk' : '')}>{leg.mode === 'walk' ? <Footprints size={16} /> : null}{leg.train}</span>
      {expandable && <button className="text-button" onClick={() => { setExpanded(!expanded); if (expanded) setFull(false) }} aria-expanded={expanded}>
        {expanded ? '收起经停站' : '查看经停站'}{expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
      </button>}
      {expanded && (earlier.length > 0 || later.length > 0) && <button className="text-button" onClick={() => setFull(!full)} aria-pressed={full}>
        {full ? '仅显示乘坐区段' : '显示列车全程'}
      </button>}
    </div>
    {expanded && between.map((stop, index) => <EventTime
      key={index} stop={stop} event={stop.arrival ?? stop.departure} label={stop.arrival ? '到达' : '发车'} onMap={onMap} />)}
    <EventTime event={stops.at(-1).arrival ?? stops.at(-1).departure} label="到达" stop={stops.at(-1)} edge onMap={onMap} />
    {full && later.map((stop, index) => <EventTime key={index} event={stop.arrival ?? stop.departure}
      stop={stop} label={stop.arrival ? '到达' : '发车'} onMap={onMap} />)}
    {!!leg.notes?.length && <ul className="trip-notes">{leg.notes.map((note, index) => <li key={index}>{note}</li>)}</ul>}
  </section>
}

function RotationRun({ run }) {
  const [details, setDetails] = useState(null)
  async function open() {
    if (details) {
      setDetails(null)
      return
    }
    setDetails({ pending: true })
    try {
      const [result] = await rail('search', { train: run.train, date: run.date })
      setDetails({ result })
    } catch (error) {
      setDetails({ error: error.message })
    }
  }
  let description = null
  if (details?.result) {
    const [first, last] = endpoints(details.result)
    description = <div><Route from={first.name} to={last.name} /><p>{displayTime(first.departure?.planned)} · {displayTime(last.arrival?.planned)}</p></div>
  } else if (details) {
    description = <p>{details.pending ? '正在读取周转车次…' : details.error ?? '暂无该车次的路线详情。'}</p>
  }
  return <div className="run">
    <button className="text-button" type="button" onClick={open} disabled={details?.pending} aria-expanded={Boolean(details)}>
      <strong>{run.train}</strong><ChevronRight size={13} />
    </button>
    <span>{displayDate(run.date)}{run.vehicle ? ' · 车组 ' + run.vehicle : ''}</span>
    {description}
  </div>
}

function Rotation({ leg, date, demo }) {
  const [data, setData] = useState({ loading: !demo })
  const train = leg.train
  const serviceDay = leg.serviceDay ?? date
  useEffect(() => {
    if (demo) return
    let active = true
    rail('rotation', { train, date: serviceDay }).then(
      result => { if (active) setData({ result }) },
      error => { if (active) setData({ error: error.message }) },
    )
    return () => { active = false }
  }, [train, serviceDay, demo])

  const rows = [['前序', data.result?.before], ['当前', null], ['后续', data.result?.after]]
  return <>
    <div className="circulation">
      {rows.map(([label, runs]) => <div className={'circulation-row' + (label === '当前' ? ' current' : '')} key={label}>
        <span className="badge">{label}</span><span className="circulation-dot" />
        <div className="circulation-note">
          {label === '当前' ? <><Route from={leg.stops[0].name} to={leg.stops.at(-1).name} /><p>{train}</p></>
            : runs?.length ? runs.map((run, index) => <RotationRun key={index} run={run} />)
            : <span>{data.loading ? '正在查询车辆周转…' : '暂无车辆周转数据'}</span>}
        </div>
      </div>)}
    </div>
    {data.error && <ErrorMessage>{data.error}</ErrorMessage>}
    {data.result?.note && <p className="fineprint">{data.result.note}</p>}
  </>
}

function TrainLegTab({ journey, View, settingsVersion, onSettings }) {
  const trains = journey.legs.filter(leg => leg.mode === 'train')
  const [index, setIndex] = useState(0)
  if (!trains.length) return <Empty title="此行程没有可查询的列车" />
  const active = trains[index] ?? trains[0]
  return <div className="rotation-content">
    <label className="inline-label">选择车次
      <select value={index} onChange={event => setIndex(Number(event.target.value))}>
        {trains.map((leg, ix) => <option key={ix} value={ix}>{leg.train} · {leg.stops[0].name}</option>)}
      </select>
    </label>
    <View key={index + ':' + settingsVersion + ':' + active.train + ':' + (active.serviceDay ?? journey.date)}
      leg={active} date={journey.date} demo={journey.demo} onSettings={onSettings} />
  </div>
}

const tabItems = [['details', '行程详情'], ['insights', '车辆与延误'], ['rotation', '列车前序 / 后续'], ['maps', '车站平面图']]

export function JourneyPanel({ journey, onRefresh, onDelete, onSave, onSettings, settingsVersion, busy, error, saved = false }) {
  const [tab, setTab] = useState('details')
  const [station, setStation] = useState(null)
  const [first, last] = endpoints(journey)
  const stations = Array.from(new Map(journey.legs.flatMap(leg => [...(leg.before ?? []), ...leg.stops, ...(leg.after ?? [])])
    .map(stop => [stop.eva ?? stop.name, { name: stop.name, eva: stop.eva }])).values())

  function openMap(stop) {
    setStation({ name: stop.name, eva: stop.eva })
    setTab('maps')
  }

  return <article className="panel journey">
    <div className="panel-top">
      <div className="panel-title">
        <h2><Route from={first.name} to={last.name} /></h2>
        <p><span>{displayDate(journey.date)}</span><span aria-hidden="true">·</span><span className="badge">{journey.source}</span></p>
      </div>
      <div className="panel-actions">
        {onSave && <button className="button outline" onClick={onSave} disabled={saved}><Save size={17} />{saved ? '已保存' : '保存行程'}</button>}
        <button className="button outline" disabled={busy} onClick={onRefresh}><RefreshCw size={19} className={busy ? 'spin' : ''} />{busy ? '刷新中' : '刷新'}</button>
      </div>
    </div>
    <div className="tabs" aria-label="行程视图">
      {tabItems.map(([key, label]) => <button key={key} type="button" aria-pressed={key === tab} onClick={() => setTab(key)}>{label}</button>)}
    </div>
    <ErrorMessage>{error}</ErrorMessage>
    {journey.note && <p className="message">{journey.note}</p>}
    {tab === 'details' && <div className="timeline">
      {journey.legs.map((leg, index) => <Fragment key={index}>
        {index > 0 && <div className="transfer"><MapPinned size={16} />换乘</div>}
        <Leg leg={leg} onMap={openMap} />
      </Fragment>)}
    </div>}
    {tab === 'rotation' && <TrainLegTab journey={journey} View={Rotation} settingsVersion={settingsVersion} />}
    {tab === 'insights' && <TrainLegTab journey={journey} View={TrainInsights} settingsVersion={settingsVersion} onSettings={onSettings} />}
    {tab === 'maps' && <JourneyMaps stations={stations} selected={station} onSelect={setStation} />}
    <footer className="panel-footer">
      <span>德国时间 · Europe/Berlin</span>
      {journey.updated && <span>上次查询 {displayTime(journey.updated)}</span>}
      {journey.link && <External className="text-button" href={journey.link}>在 DB 打开<ExternalLink size={14} /></External>}
      {journey.publicUrl && <External className="text-button" href={journey.publicUrl}>查看车次来源<ExternalLink size={14} /></External>}
      {onDelete && !journey.demo && <button className="text-button remove" onClick={onDelete}><Trash2 size={16} />移除行程</button>}
    </footer>
  </article>
}

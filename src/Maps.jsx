import { lazy, Suspense, useEffect, useState } from 'react'
import { ExternalLink, FileText, Map, Search } from 'lucide-react'
import { ErrorMessage, Hero } from './ui.jsx'
import { rail } from './model.js'
import { External } from './External.jsx'

const PdfPlan = lazy(() => import('./PdfPlan.jsx'))

export function StationPlan({ station }) {
  const [state, setState] = useState({ loading: true })
  useEffect(() => {
    let active = true
    rail('map', { station }).then(
      result => { if (active) setState({ result }) },
      error => { if (active) setState({ error: error.message }) },
    )
    return () => { active = false }
  }, [station])

  if (state.loading) return <p className="message" role="status">正在寻找官方站图…</p>
  if (state.error) return <ErrorMessage>{state.error}</ErrorMessage>
  const { plan, site } = state.result
  return <section className="map-detail" aria-label={station.name + ' 站图'}>
    <div className="map-heading">
      <div><h3>{station.name}</h3><p>来源 · DB Info</p></div>
      {plan && <External className="button primary" href={plan}><ExternalLink size={16} />打开官方平面图</External>}
    </div>
    {plan && <Suspense fallback={<p className="message" role="status">正在加载站图预览…</p>}><PdfPlan plan={plan} /></Suspense>}
    {!plan && <p className="message"><FileText size={18} />暂无可预览的官方 PDF。</p>}
    <External className="text-button" href={site}><Map size={17} />在 DB Info 查看车站<ExternalLink size={15} /></External>
  </section>
}

export function JourneyMaps({ stations, selected, onSelect }) {
  const current = selected ?? stations[0]
  return <div className="map-content">
    <div className="station-selector" aria-label="选择车站">
      {stations.map(station => <button type="button" key={station.eva ?? station.name}
        aria-pressed={(current?.eva ?? current?.name) === (station.eva ?? station.name)}
        onClick={() => onSelect(station)}>{station.name}</button>)}
    </div>
    {current && <StationPlan key={current.eva ?? current.name} station={current} />}
  </div>
}

export function MapsPage() {
  const [query, setQuery] = useState('')
  const [stations, setStations] = useState([])
  const [selected, setSelected] = useState(null)
  const [pending, setPending] = useState(true)
  const [error, setError] = useState('')
  const [searched, setSearched] = useState(false)

  useEffect(() => {
    let active = true
    rail('stations', { query: '' }).then(
      result => { if (active) { setStations(result); setPending(false) } },
      error => { if (active) { setError(error.message); setPending(false) } },
    )
    return () => { active = false }
  }, [])

  async function search(event) {
    event.preventDefault()
    setPending(true)
    setError('')
    setSelected(null)
    setSearched(true)
    try {
      const result = await rail('stations', { query })
      setStations(result)
      if (result.length === 1) setSelected(result[0])
    } catch (error) {
      setStations([])
      setError(error.message)
    } finally {
      setPending(false)
    }
  }

  return <>
    <Hero title="车站地图" description="查找官方平面图、站台和车站出入口。" />
    <section className="panel standalone">
      <form className="search-form" onSubmit={search}>
        <label className="field"><span>车站名称</span><input autoComplete="off" value={query} onChange={event => setQuery(event.target.value)}
          placeholder="例如 Berlin Hbf、慕尼黑" maxLength={100} /></label>
        <button className="button primary" disabled={pending}><Search size={18} />搜索车站</button>
      </form>
      <ErrorMessage>{error}</ErrorMessage>
      {pending && <p className="message" role="status">正在查找车站…</p>}
      {!pending && !stations.length && !error && searched && <p className="message">未找到车站，请尝试输入德文站名。</p>}
      {!pending && !!stations.length && <div className="map-content standalone-map">
        <div className="station-selector" aria-label={searched ? '搜索结果' : '常用车站'}>
          {stations.map(station => <button key={station.eva ?? station.name} type="button"
            aria-pressed={selected === station} onClick={() => setSelected(station)}>{station.name}</button>)}
        </div>
        {selected && <StationPlan key={selected.eva ?? selected.name} station={selected} />}
      </div>}
    </section>
  </>
}

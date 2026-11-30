import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Bell, CalendarDays, ChevronRight, FileUp, Link2, Plus, Search, Settings, TrainFront, Trash2, Upload, X } from 'lucide-react'
import { JourneyPanel } from './Journey.jsx'
import { SourceSettings } from './Settings.jsx'
import { Capacitor, registerPlugin } from '@capacitor/core'
import { MapsPage } from './Maps.jsx'
import { Delay, Empty, ErrorMessage, Hero, Route } from './ui.jsx'
import { displayDate, displayTime, endpoints, rail, today, trainLabel } from './model.js'
import { useSavedTrips } from './saved-trips.js'
import { tripUpdate } from '../server/trip-updates.mjs'
import './style.css'

const SharedJourney = registerPlugin('SharedJourney')
if (Capacitor.getPlatform() === 'ios') document.documentElement.classList.add('ios-app')

function ImportDialog({ onClose, onImport, shared }) {
  const dialog = useRef(null)
  const file = useRef(null)
  const [link, setLink] = useState(shared?.link ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [choices, setChoices] = useState([])
  const [calendarChoices, setCalendarChoices] = useState(false)

  useEffect(() => { dialog.current.showModal() }, [])
  useEffect(() => {
    if (shared?.calendar) void importTrip({ calendar: shared.calendar })
  }, [])

  async function importTrip(payload) {
    setBusy(true)
    setError('')
    setChoices([])
    try {
      const trips = await rail('import', payload)
      if (trips.length === 1) await onImport(trips)
      else {
        setCalendarChoices(Boolean(payload.calendar))
        setChoices(trips)
      }
    } catch (error) {
      setError(error.message)
    } finally {
      setBusy(false)
    }
  }

  async function saveChoices(trips) {
    setBusy(true)
    setError('')
    try {
      await onImport(trips)
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  async function attach(event) {
    const selected = event.target.files?.[0]
    event.target.value = ''
    if (!selected) return
    if (selected.size > 150_000) {
      setError('请选择小于 150 KB 的行程日历文件。')
      return
    }
    try {
      await importTrip({ calendar: await selected.text() })
    } catch {
      setError('无法读取日历文件。')
    }
  }

  return <dialog ref={dialog} className="import-dialog" onCancel={event => { event.preventDefault(); onClose() }}
    onClick={event => { if (event.target === event.currentTarget) onClose() }} aria-labelledby="import-title">
    <div className="dialog-content">
      <header><h2 id="import-title"><Link2 size={25} />导入 DB 行程</h2>
        <button className="icon-button" onClick={onClose} aria-label="关闭导入窗口"><X size={22} /></button>
      </header>
      <form onSubmit={event => { event.preventDefault(); void importTrip({ link }) }}>
        <label className="field"><span>DB Navigator 分享链接</span>
          <textarea autoFocus rows={2} value={link} onChange={event => setLink(event.target.value)}
            placeholder="粘贴 DB Navigator 的行程分享链接或分享文字" required maxLength={6000} /></label>
        <p className="field-help">在 DB Navigator 打开行程详情，选择「分享」，然后复制链接。</p>
        <button className="button primary full" disabled={busy}>{busy ? '正在导入…' : '导入行程'}</button>
      </form>
      <div className="divider"><span>或</span></div>
      <input ref={file} type="file" accept=".ics,text/calendar" onChange={attach} hidden />
      <button type="button" className="text-button" onClick={() => file.current.click()} disabled={busy}><FileUp size={18} />从日历文件导入（.ics）</button>
      <ErrorMessage>{error}</ErrorMessage>
      {!!choices.length && <div className="results import-choices">
        <p>{calendarChoices ? '此日历包含 ' + choices.length + ' 条行程' : '请选择要保存的行程'}</p>
        {calendarChoices && <button className="button primary full" type="button" onClick={() => saveChoices(choices)} disabled={busy}>保存全部行程</button>}
        {choices.map((trip, index) => {
          const [first, last] = endpoints(trip)
          return <button key={trip.id + index} className="result-row" onClick={() => saveChoices([trip])} disabled={busy}>
            <span><Route from={first.name} to={last.name} /><small>{displayDate(trip.date)} · {displayTime(first.departure?.planned)} · {trainLabel(trip)}</small></span>
            <ChevronRight size={18} />
          </button>
        })}
      </div>}
    </div>
  </dialog>
}

function TrainPage({ onSave, trips, onRefresh, onSettings, settingsVersion, busy, refreshError }) {
  const [train, setTrain] = useState('')
  const [date, setDate] = useState(today)
  const [searchState, setSearchState] = useState({})
  const [selected, setSelected] = useState(null)
  const active = trips.find(trip => trip.id === selected?.id) ?? selected

  async function search(event) {
    event.preventDefault()
    setSearchState({ pending: true })
    setSelected(null)
    try {
      const results = await rail('search', { train, date })
      setSearchState({ results })
      if (results.length === 1) setSelected(results[0])
    } catch (error) {
      setSearchState({ error: error.message })
    }
  }

  return <>
    <Hero title="车次查询" description="按车次和日期查询经停站、延误及站台。" />
    <section className="panel standalone">
      <form className="search-form" onSubmit={search}>
        <label className="field"><span>车次号</span><input value={train} onChange={event => setTrain(event.target.value)}
          placeholder="例如 ICE 1005、RE 1" autoComplete="off" maxLength={30} required /></label>
        <label className="field"><span>运行日期</span><input type="date" value={date} onChange={event => setDate(event.target.value)} required /></label>
        <button className="button primary" disabled={searchState.pending}><Search size={18} />查询</button>
      </form>
      {searchState.pending && <p className="message" role="status">正在查询车次…</p>}
      <ErrorMessage>{searchState.error}</ErrorMessage>
      {searchState.results && (searchState.results.length ? <div className="results">
        {searchState.results.map(trip => {
          const [first, last] = endpoints(trip)
          return <button className="result-row" key={trip.id} aria-pressed={active?.id === trip.id} onClick={() => setSelected(trip)}>
            <TrainFront size={23} /><span><b>{trainLabel(trip)}</b><Route from={first.name} to={last.name} /></span>
            <small>{displayTime(first.departure?.planned)} · {displayTime(last.arrival?.planned)}</small><ChevronRight size={19} />
          </button>
        })}
      </div> : <Empty title="未找到该日期的车次">请核对车次和日期。对于区域列车，可以尝试输入完整车次号。</Empty>)}
    </section>
    {active && <JourneyPanel key={active.id} journey={active} busy={busy === active.id} error={refreshError.id === active.id ? refreshError.message : ''}
      onRefresh={() => onRefresh(active, setSelected)} onSave={() => onSave(active)} saved={trips.some(trip => trip.id === active.id)}
      onSettings={onSettings} settingsVersion={settingsVersion} />}
  </>
}

function DeleteAllDialog({ count, onClose, onConfirm }) {
  const dialog = useRef(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { dialog.current.showModal() }, [])

  async function confirm() {
    setBusy(true)
    try {
      await onConfirm()
      onClose()
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  return <dialog ref={dialog} className="import-dialog" aria-labelledby="delete-title"
    onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
    <div className="dialog-content">
      <header><h2 id="delete-title">删除全部行程？</h2></header>
      <p>将删除本机保存的 {count} 条行程及相应的更新通知。</p>
      <ErrorMessage>{error}</ErrorMessage>
      <div className="confirmation-actions">
        <button type="button" className="button outline" autoFocus disabled={busy} onClick={onClose}>取消</button>
        <button type="button" className="button danger" disabled={busy} onClick={confirm}>全部删除</button>
      </div>
    </div>
  </dialog>
}

function TripNotificationsToggle({ catalog, onChange }) {
  const active = catalog.enabled && catalog.allowed
  const ios = catalog.platform === 'ios'
  const instructions = active
    ? ios ? '出发前 24 小时内开始检查，时间由 iOS 调度。' : '出发前 24 小时内开始检查，约每 15 分钟一次。'
    : catalog.enabled ? '请在 ' + (ios ? 'iPhone' : 'Android') + ' 设置中允许通知。' : '接收已保存行程的延误、取消和站台变更。'
  const [pending, setPending] = useState(false)

  async function change() {
    setPending(true)
    try {
      await onChange(!active)
    } finally {
      setPending(false)
    }
  }

  return <div className="trip-notifications">
    <Bell size={20} aria-hidden="true" />
    <div>
      <strong>行程变更通知</strong>
      <p>{instructions}</p>
    </div>
    <button type="button" className="button outline" disabled={!catalog.ready || pending} onClick={change}>
      {active ? '关闭通知' : '开启通知'}
    </button>
  </div>
}

const navigation = [['trips', '我的行程'], ['train', '车次查询'], ['maps', '车站地图']]

function App() {
  const [page, setPage] = useState('trips')
  const [selected, setSelected] = useState(null)
  const catalog = useSavedTrips(id => { setPage('trips'); setSelected(id) })
  const { trips } = catalog
  const [deleteAllOpen, setDeleteAllOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsVersion, setSettingsVersion] = useState(0)
  const [shared, setShared] = useState(null)
  const [busy, setBusy] = useState(null)
  const [refreshError, setRefreshError] = useState({})
  const [notice, setNotice] = useState('')
  const trip = trips.find(item => item.id === selected) ?? trips[0]


  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return
    const subscription = SharedJourney.addListener('received', item => {
      setSettingsOpen(false)
      setShared({ ...item, version: Date.now() })
      setImportOpen(true)
    })
    return () => { void subscription.then(listener => listener.remove()).catch(() => {}) }
  }, [])

  function openSettings() {
    setSettingsOpen(true)
  }

  function closeImport() {
    setImportOpen(false)
    setShared(null)
  }

  async function saveTrips(incoming, openTrip) {
    setNotice('')
    await catalog.save(incoming)
    if (openTrip) {
      setPage('trips')
      setSelected(incoming[0].id)
      closeImport()
    }
  }

  async function removeTrip(id) {
    setNotice('')
    try {
      await catalog.remove(id)
      setSelected(current => current === id ? null : current)
    } catch (failure) {
      setNotice(failure.message)
    }
  }

  async function removeAllTrips() {
    setNotice('')
    await catalog.removeAll()
    setSelected(null)
    setRefreshError({})
  }

  async function changeNotifications(enabled) {
    setNotice('')
    try {
      await catalog.setNotifications(enabled)
    } catch (failure) {
      setNotice(failure.message)
    }
  }

  async function refresh(item, updateResult) {
    if (busy) return
    setRefreshError({})
    if (item.demo) {
      setRefreshError({ id: item.id, message: '这是示例行程。导入 DB 行程或查询车次后可刷新。' })
      return
    }
    setBusy(item.id)
    try {
      const live = await rail('refresh', { trip: item })
      const version = catalog.versions[item.id]
      if (version !== undefined) {
        const next = tripUpdate(item, live)
        const updated = await catalog.update(next.trip, version, next.alert)
        updateResult?.(updated.trips.find(saved => saved.id === item.id) ?? next.trip)
      } else {
        updateResult?.(live)
      }
    } catch (error) {
      setRefreshError({ id: item.id, message: error.message })
    } finally {
      setBusy(null)
    }
  }

  return <>
    <header className="app-header">
      <div className="header-inner">
        <button className="brand" onClick={() => setPage('trips')} aria-label="轨途首页">
          <span className="brand-mark"><TrainFront size={38} strokeWidth={2.35} /></span>
          <span><strong>轨途</strong><small>BAHN COMPANION</small></span>
        </button>
        <nav aria-label="主导航">
          {navigation.map(([key, label]) => <button key={key} aria-current={key === page ? 'page' : undefined} onClick={() => setPage(key)}>{label}</button>)}
        </nav>
        <button className="button outline import-top" onClick={() => setImportOpen(true)}><Upload size={21} /><span>导入 DB 行程</span></button>
      </div>
    </header>
    <main>
      <ErrorMessage>{notice || catalog.error}</ErrorMessage>
      {page === 'trips' && <>
        <Hero title="我的行程" description="查看德国铁路行程、实时延误与站台变化。" />
        <div className="dashboard">
          <aside className="panel saved">
            <div className="saved-heading">
              <h2>已保存行程</h2>
              <div className="saved-actions">
                {!!trips.length && <button className="text-button remove" type="button" disabled={!catalog.ready} onClick={() => setDeleteAllOpen(true)}>
                  <Trash2 size={16} />全部删除
                </button>}
                <button className="circle-button" type="button" aria-label="添加行程" onClick={() => setImportOpen(true)}><Plus size={22} /></button>
              </div>
            </div>
            <div className="saved-items">
              {trips.map(item => {
                const [first, last] = endpoints(item)
                const departure = first.departure
                const ride = [displayDate(item.date), departure?.planned && displayTime(departure.planned), trainLabel(item)].filter(Boolean).join(' · ')
                return <div className="saved-row" key={item.id}>
                  <button className="saved-item" type="button" aria-pressed={item.id === trip?.id}
                  onClick={() => { setSelected(item.id); setRefreshError({}) }}>
                  <TrainFront size={27} strokeWidth={2} />
                  <span className="saved-copy"><Route from={first.name} to={last.name} />
                    <span className="saved-meta"><span>{ride}</span>
                      <Delay delay={departure?.delay} cancelled={departure?.cancelled} /></span>
                  </span>
                  </button>
                  <button className="icon-button saved-remove" type="button" disabled={!catalog.ready} onClick={() => removeTrip(item.id)}
                    aria-label={'删除 ' + first.name + ' 至 ' + last.name + '，' + ride}>
                    <Trash2 size={19} aria-hidden="true" />
                  </button>
                </div>
              })}
            </div>
            <button className="import-tile" onClick={() => setImportOpen(true)}><Upload size={23} />从 DB Navigator 导入</button>
            {catalog.native && <TripNotificationsToggle catalog={catalog} onChange={changeNotifications} />}
          </aside>
          {trip ? <JourneyPanel key={trip.id} journey={trip} busy={busy === trip.id}
            onSettings={openSettings} settingsVersion={settingsVersion}
            error={refreshError.id === trip.id ? refreshError.message : ''} onRefresh={() => refresh(trip)}
            onDelete={() => removeTrip(trip.id)} />
            : <section className="panel"><Empty icon={CalendarDays} title="还没有保存的行程">导入 DB Navigator 行程，或在车次查询中保存列车。</Empty></section>}
        </div>
      </>}
      <div hidden={page !== 'train'}><TrainPage trips={trips} onSettings={openSettings} settingsVersion={settingsVersion} onSave={item => { void saveTrips([item], false).catch(failure => setNotice(failure.message)) }}
        onRefresh={refresh} busy={busy} refreshError={refreshError} /></div>
      {page === 'maps' && <MapsPage />}
      <footer className="app-footer">
        <button className="text-button" onClick={openSettings}><Settings size={16} />数据源设置</button>
      </footer>
    </main>
    {importOpen && <ImportDialog key={shared?.version ?? 'manual'} shared={shared} onClose={closeImport} onImport={items => saveTrips(items, true)} />}
    {deleteAllOpen && <DeleteAllDialog count={trips.length} onClose={() => setDeleteAllOpen(false)} onConfirm={removeAllTrips} />}
    {settingsOpen && <SourceSettings onClose={saved => {
      setSettingsOpen(false)
      if (saved !== true) return
      setSettingsVersion(value => value + 1)
      void catalog.syncSources().catch(failure => setNotice(failure.message))
    }} />}
  </>
}

createRoot(document.getElementById('root')).render(<App />)

import { useEffect, useRef, useState } from 'react'
import { Settings, X } from 'lucide-react'
import { getSources, setSources } from './model.js'
import { External } from './External.jsx'

export function SourceSettings({ onClose }) {
  const dialog = useRef(null)
  const [sources, update] = useState(getSources)
  useEffect(() => { dialog.current.showModal() }, [])

  function save(event) {
    event.preventDefault()
    const next = Object.fromEntries(Object.entries(sources).map(([key, value]) => [key, value.trim()]))
    setSources(next)
    onClose(true)
  }

  return <dialog ref={dialog} className="import-dialog" aria-labelledby="source-title"
    onCancel={event => { event.preventDefault(); onClose() }}
    onClick={event => { if (event.target === event.currentTarget) onClose() }}>
    <div className="dialog-content settings">
      <header><h2 id="source-title"><Settings size={22} />数据源设置</h2>
        <button type="button" className="icon-button" onClick={onClose} aria-label="关闭数据源设置"><X size={21} /></button></header>
      <p>车次数据来自 Bahnhoftafel 和 DELFI。下列密钥可选，保存在本机。</p>
      <form onSubmit={save}>
        <h3>DB 官方车次与实时状态</h3>
        <label className="field"><span>DB Client ID</span>
          <input maxLength={250} autoComplete="off" value={sources.dbClient ?? ''} onChange={event => update({ ...sources, dbClient: event.target.value })} /></label>
        <label className="field"><span>DB API Key</span>
          <input maxLength={250} type="password" autoComplete="off" value={sources.dbKey ?? ''} onChange={event => update({ ...sources, dbKey: event.target.value })} /></label>
        <External href="https://developers.deutschebahn.com/db-api-marketplace/apis/product/ris-journeys-netz" className="text-button">DB RIS::Journeys</External>
        <h3>车辆编组、周转与往期延误</h3>
        <label className="field"><span>Bahnhoftafel API Key</span>
          <input maxLength={250} type="password" autoComplete="off" value={sources.boardKey ?? ''} onChange={event => update({ ...sources, boardKey: event.target.value })} /></label>
        <p className="field-help">使用你自己的免费密钥，启用车底、机车和近 7 / 30 天延误统计。</p>
        <External href="https://developer.bahnhoftafel.de/" className="text-button">获取 Bahnhoftafel 免费密钥</External>
        <button className="button primary full">保存设置</button>
      </form>
    </div>
  </dialog>
}

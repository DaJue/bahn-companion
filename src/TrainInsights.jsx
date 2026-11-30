import { useEffect, useState } from 'react'
import { External } from './External.jsx'
import { displayDate, isoDate, rail } from './model.js'
import { Delay, Empty, ErrorMessage } from './ui.jsx'

const source = 'https://developer.bahnhoftafel.de/docs/datenquellen.html'

function VehicleCards({ vehicle, error, date }) {
  return <section aria-label="车辆编组">
    <header className="insights-heading">
      <h3>车辆编组</h3>
      <span>{displayDate(date)} · {vehicle?.operator ?? '运行日'}</span>
    </header>
    {error ? <ErrorMessage>{error}</ErrorMessage>
      : !vehicle ? <p className="message">这趟车暂无可确认的车辆编组。</p>
        : <ul className="vehicle-cards">
          {vehicle.parts.map((part, index) => <li key={index}>
            <div className="vehicle-title">
              <strong>{part.model ?? (part.locomotive ? '机车' : '车组')}</strong>
              {part.locomotive && part.model && <span className="badge">机车</span>}
              {part.series && <span className="badge">BR {part.series}</span>}
            </div>
            <div className="vehicle-meta">
              {part.trainset && <span>{part.locomotive ? '机车编号' : '车组编号'} {part.trainset}</span>}
              {!part.locomotive && part.vehicles && <span>{part.vehicles} 节编组</span>}
            </div>
            {part.age?.since ? <p>投运 {part.age.since} · {part.age.years ? '约 ' + part.age.years + ' 年' : '不足 1 年'}</p>
              : <p>{part.age?.year ? '该车型自 ' + part.age.year + ' 年运营 · 单组车龄未知' : '投运日期未知'}</p>}
            <div className="vehicle-links">
              {part.diagram && <External className="text-button" href={part.diagram}>编组图</External>}
              {part.info && <External className="text-button" href={part.info}>车型资料</External>}
              {part.age && <External className="text-button" href={part.age.source}>{part.age.since ? '投运日期来源' : '首投年份来源'}</External>}
              {part.age?.license && <External className="text-button" href={part.age.license}>CC BY-SA 4.0</External>}
            </div>
          </li>)}
        </ul>}
  </section>
}

const formatDelay = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 })
const minutes = value => value == null ? '—' : formatDelay.format(value) + ' 分钟'

function DelayHistory({ days, error }) {
  const [period, setPeriod] = useState(7)
  const visible = days?.slice(-period) ?? []
  const samples = visible.flatMap(day => Number.isFinite(day.delay) ? [Math.max(0, day.delay)] : [])
  const average = samples.length ? samples.reduce((sum, delay) => sum + delay, 0) / samples.length : null
  const cancelled = visible.filter(day => day.cancelled === 'full').length
  const partial = visible.filter(day => day.cancelled === 'partial').length
  const max = Math.max(1, ...samples)
  return <section aria-label="往期延误">
    <header className="insights-heading">
      <h3>往期延误</h3>
      <div className="station-selector period-selector" aria-label="统计范围">
        {[7, 30].map(count => <button type="button" key={count} aria-pressed={period === count}
          onClick={() => setPeriod(count)}>近 {count} 天</button>)}
      </div>
    </header>
    {error ? <ErrorMessage>{error}</ErrorMessage> : !visible.some(day => !day.missing) ? <p className="message">这个范围内暂无历史运行记录。</p> : <>
      <dl className="delay-summary">
        <div><dt>平均到站延误</dt><dd>{minutes(average)}</dd></div>
        <div><dt>有到站数据</dt><dd>{samples.length} / {period} 天</dd></div>
        <div><dt>全程取消</dt><dd>{cancelled} 天</dd></div>
        <div><dt>部分停运</dt><dd>{partial} 天</dd></div>
      </dl>
      {samples.length > 0 && <div className="history-bars" aria-hidden="true">
        {visible.map(day => <span key={day.date} className={day.cancelled === 'full' ? 'cancelled' : day.missing ? 'missing'
          : day.delay == null ? 'unmeasured' : day.delay > 0 ? 'late' : 'on-time'}
          style={{ height: day.delay > 0 ? Math.max(9, day.delay / max * 100) + '%' : undefined }} />)}
      </div>}
      <p className="fineprint">统计每趟车的终点到达，截止德国时间昨天。提前按 0 分钟计算，取消和无到达数据的记录不计入平均值。</p>
      <details className="history-details" open>
        <summary>逐日记录 · {displayDate(visible[0].date)}–{displayDate(visible.at(-1).date)}</summary>
        <div className="history-table">
          <table>
            <thead><tr><th scope="col">运行日</th><th scope="col">终点</th><th scope="col">到站情况</th></tr></thead>
            <tbody>{[...visible].reverse().map(day => <tr key={day.date}>
              <th scope="row">{displayDate(day.date)}</th>
              <td>{day.destination ?? '—'}</td>
              <td>{day.missing ? '无记录' : <>
                {day.cancelled === 'partial' && <span className="badge bad">部分停运</span>}
                <Delay delay={day.delay} cancelled={day.cancelled === 'full'} />
                {day.delay == null && !day.cancelled && '无到达数据'}
                {day.delay == null && day.cancelled === 'partial' && <small>无到达数据</small>}
              </>}</td>
            </tr>)}</tbody>
          </table>
        </div>
      </details>
    </>}
  </section>
}

export function TrainInsights({ leg, date, demo, onSettings }) {
  const [data, setData] = useState(null)
  const train = leg.train
  const start = leg.stops[0]?.departure?.planned ?? leg.stops[0]?.arrival?.planned
  const day = leg.serviceDay ?? isoDate(start) ?? date

  useEffect(() => {
    if (demo) return
    let active = true
    rail('insights', { train, date: day }).then(
      result => { if (active) setData(result) },
      error => { if (active) setData({ error: error.message }) },
    )
    return () => { active = false }
  }, [train, day, demo])

  if (demo) return <Empty title="查询实际车次后查看车辆与往期延误" />
  if (!data) return <p className="message" role="status">正在读取车辆编组和往期延误…</p>
  if (data.error) return <ErrorMessage>{data.error}</ErrorMessage>
  if (data.status === 'unsupported') return <Empty title="这个车次暂无进阶数据">目前支持有独立车次号的长途列车，例如 ICE 611。</Empty>
  if (data.status === 'key-required') return <div className="insights-empty">
    <h3>启用车辆与往期延误</h3>
    <p>在数据源设置中填入你自己的免费 Bahnhoftafel API 密钥。</p>
    <button type="button" className="button outline" onClick={onSettings}>打开数据源设置</button>
  </div>
  return <div className="insights">
    <VehicleCards vehicle={data.vehicle} error={data.vehicleError} date={day} />
    <DelayHistory days={data.days} error={data.historyError} />
    <External className="text-button fineprint" href={source}>运行与编组数据 · Bahnhoftafel</External>
  </div>
}

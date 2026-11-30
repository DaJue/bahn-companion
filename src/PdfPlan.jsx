import { useEffect, useRef, useState } from 'react'
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerSource from 'pdfjs-dist/legacy/build/pdf.worker.mjs?url'
import { ChevronLeft, ChevronRight, Minus, Plus } from 'lucide-react'
import { ErrorMessage } from './ui.jsx'
import { rail } from './model.js'

GlobalWorkerOptions.workerSrc = workerSource

export default function PdfPlan({ plan }) {
  const host = useRef(null)
  const canvas = useRef(null)
  const [state, setState] = useState({ loading: true })
  const [page, setPage] = useState(1)
  const [zoom, setZoom] = useState(1)
  const [width, setWidth] = useState(0)
  const [error, setError] = useState('')
  const id = plan.match(/\/(\d+)\.pdf/)?.[1]

  useEffect(() => {
    let disposed = false
    let task
    rail('pdf', { id }).then(async base64 => {
      if (disposed) return
      const data = Uint8Array.from(atob(base64), character => character.charCodeAt(0))
      task = getDocument({ data, isEvalSupported: false })
      const document = await task.promise
      if (!disposed) setState({ document })
    }).catch(() => {
      if (!disposed) setState({ error: '无法预览站图。可打开官方 PDF 查看。' })
    })
    return () => { disposed = true; void task?.destroy() }
  }, [id])

  useEffect(() => {
    if (!state.document) return
    const element = host.current
    const observer = new ResizeObserver(() => setWidth(element.clientWidth))
    observer.observe(element)
    return () => observer.disconnect()
  }, [state.document])

  useEffect(() => {
    if (!state.document || !width) return
    let disposed = false
    let render
    state.document.getPage(page).then(data => {
      if (disposed) return
      const element = canvas.current
      const fileWidth = data.getViewport({ scale: 1 }).width
      const displayScale = width * zoom / fileWidth
      const ratio = Math.min(window.devicePixelRatio || 1, 2)
      const display = data.getViewport({ scale: displayScale })
      const viewport = data.getViewport({ scale: displayScale * ratio })
      element.width = Math.ceil(viewport.width)
      element.height = Math.ceil(viewport.height)
      element.style.width = Math.floor(display.width) + 'px'
      element.style.height = Math.floor(display.height) + 'px'
      render = data.render({ canvas: element, viewport })
      return render.promise
    }).catch(() => { if (!disposed) setError('无法显示这一页。') })
    return () => { disposed = true; render?.cancel() }
  }, [page, state.document, width, zoom])

  if (state.loading) return <p className="message" role="status">正在加载站图预览…</p>
  if (state.error) return <ErrorMessage>{state.error}</ErrorMessage>
  return <div className="pdf-plan">
    <div className="pdf-tools">
      {state.document.numPages > 1 && <span className="pdf-pagination">
        <button className="icon-button" type="button" aria-label="上一页" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft size={18} /></button>
        {page} / {state.document.numPages}
        <button className="icon-button" type="button" aria-label="下一页" disabled={page >= state.document.numPages} onClick={() => setPage(page + 1)}><ChevronRight size={18} /></button>
      </span>}
      <button className="icon-button" type="button" aria-label="缩小站图" disabled={zoom <= 1} onClick={() => setZoom(zoom - .5)}><Minus size={17} /></button>
      <span>{Math.round(zoom * 100)}%</span>
      <button className="icon-button" type="button" aria-label="放大站图" disabled={zoom >= 3.5} onClick={() => setZoom(zoom + .5)}><Plus size={17} /></button>
    </div>
    <ErrorMessage>{error}</ErrorMessage>
    <div className="pdf-canvas" ref={host} tabIndex={0} aria-label="官方 PDF 平面图预览">
      <canvas ref={canvas} aria-label="车站平面图" />
    </div>
  </div>
}

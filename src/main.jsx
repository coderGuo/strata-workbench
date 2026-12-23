import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Activity, ArrowDownToLine, ArrowRight, Axis3D, Box, Check, ChevronDown, ChevronRight,
  CircleHelp, Columns2, Crosshair, Database, Download, FolderOpen, Grid2X2, Layers3, ListTree,
  Maximize, PanelTop, Plus, Ruler, Save, Scissors, Search, SlidersHorizontal, SquareDashed, Trash2, Upload, Wind, X,
} from 'lucide-react'
import { csv, download, json, meshBuffer, partUrl, post } from './api'
import { PALETTES, Viewport } from './Viewport'
import { AxisMarker, Chart, Dropdown, Gradient, IconButton, Legend, Modal, ObjectTree, ProbeCard, Timeline, Toggle, Value } from './widgets'
import './style.css'

const EMPTY = []
const DEFAULT_FILTER = { axis: 'y', position: '0', origin: ['0', '0', '0'], normal: ['0', '1', '0'], flip: false, only: false }
const DEFAULT_VIEW = {
  field: 'point:displacement', component: -1, target: 'soil', palette: 'ocean',
  rangeMode: 'global', manual: ['0', '25'], mode: 'surface', parallel: true, grid: true, inactive: false,
}
const VIEW_NAMES = { iso: '轴测视图', top: '俯视图', front: '前视图', side: '右视图' }
const SAVE_PREFIX = 'strata-view-v1:'
const FLOW_NAMES = { arrows: '矢量箭头', streamlines: '流线' }

function flowAvailable(step, flow) {
  return !!flow && !!step?.parts.find(part => part.id === flow.part)?.vectors?.includes(flow.field)
    && !['inactive', 'removed'].includes(step.status?.[flow.part])
}

function useRecords(manifest, step, field, component, target, clip, iso, flow) {
  const [state, setState] = useState({ key: '', records: EMPTY, error: '', loading: true })
  const requests = useMemo(() => {
    if (!step || !manifest) return EMPTY
    const list = []
    for (const part of step.parts) {
      const meta = manifest.parts.find(item => item.id === part.id)
      const id = field?.id
      const selected = !target || target === part.id
      const format = { field: id && selected && part.fields.includes(id) ? id : '', component }
      const url = (kind, args) => partUrl(manifest.id, step.id, part.id, kind, args)
      if (!clip?.only) list.push({ url: url('surface', format), part: part.id, color: meta.color, kind: 'surface' })
      if (clip) {
        const [x, y, z] = clip.origin, [nx, ny, nz] = clip.normal
        list.push({ url: url('slice', { ...format, x, y, z, nx, ny, nz }), part: part.id, color: meta.color, kind: 'slice' })
      }
      if (iso !== null && iso !== undefined && field?.association === 'point' && format.field) {
        list.push({ url: url('contour', { ...format, value: iso }), part: part.id, color: meta.color, kind: 'contour' })
      }
    }
    if (!clip?.only && flowAvailable(step, flow)) {
      const { part, ...params } = flow
      list.push({ url: partUrl(manifest.id, step.id, part, 'flow', params), part, kind: flow.kind,
        color: flow.kind === 'arrows' ? '#153f55' : '#087b72' })
    }
    return list
  }, [manifest, step, field, component, target, clip, iso, flow])
  const key = requests.map(item => item.url).join('|')

  useEffect(() => {
    let current = true
    if (!requests.length) {
      setState({ key, records: EMPTY, error: '', loading: false })
      return undefined
    }
    Promise.allSettled(requests.map(async entry => ({ ...entry, buffer: await meshBuffer(entry.url) }))).then(items => {
      if (!current) return
      setState({ key, records: items.filter(x => x.status === 'fulfilled').map(x => x.value),
        error: items.find(x => x.status === 'rejected')?.reason?.message || '', loading: false })
    })
    return () => { current = false }
  }, [requests, key])
  return state.key === key ? state : { records: EMPTY, error: '', loading: true }
}

function rangeFor(manifest, step, field, part, view) {
  if (view.rangeMode === 'manual' && view.manual.every(x => x.trim() !== '' && Number.isFinite(Number(x)))
    && +view.manual[0] < +view.manual[1]) return view.manual.map(Number)
  if (!field || !step) return [0, 1]
  const index = String(view.component)
  const ranges = stage => {
    if (!part) return stage.ranges[field.id]?.[index]
    return stage.parts.find(item => item.id === part)?.ranges[field.id]?.[index]
  }
  if (view.rangeMode === 'step') return ranges(step) || field.ranges[index] || [0, 1]
  if (!part) return field.ranges[index] || [0, 1]
  const available = manifest.steps.map(ranges).filter(Boolean)
  return available.length ? [Math.min(...available.map(x => x[0])), Math.max(...available.map(x => x[1]))] : [0, 1]
}

function clipping(pending) {
  const fixed = ['x', 'y', 'z'].indexOf(pending.axis)
  let normal
  let origin
  if (fixed >= 0) {
    if (pending.position.trim() === '' || !Number.isFinite(+pending.position)) return null
    normal = [0, 0, 0]
    origin = [0, 0, 0]
    normal[fixed] = 1
    origin[fixed] = +pending.position
  } else {
    if ([...pending.origin, ...pending.normal].some(value => value.trim() === '' || !Number.isFinite(+value))) return null
    normal = pending.normal.map(Number)
    origin = pending.origin.map(Number)
    if (Math.hypot(...normal) < 1e-10) return null
  }
  const norm = Math.hypot(...normal)
  return { origin, normal: normal.map(value => value / norm * (pending.flip ? -1 : 1)), only: pending.only }
}

function numericPoint(input) {
  return input.every(item => item.trim() !== '' && Number.isFinite(Number(item))) ? input.map(Number) : null
}

function casePath(id) { return `/api/cases/${encodeURIComponent(id)}` }

function seedDefaults(step, part) {
  const bounds = step?.parts.find(item => item.id === part)?.bounds ?? step?.bounds
  if (!bounds) return { origin: ['0', '0', '0'], radius: '0', axis: 'z' }
  const extent = [0, 2, 4].map(i => bounds[i + 1] - bounds[i])
  const axis = extent.indexOf(Math.min(...extent))
  const across = extent.filter((value, i) => i !== axis && value > 0)
  return {
    origin: [0, 2, 4].map(i => String(Number(((bounds[i] + bounds[i + 1]) / 2).toPrecision(9)))),
    radius: String(Number((across.length ? Math.min(...across) * .36 : 0).toPrecision(6))),
    axis: ['x', 'y', 'z'][axis],
  }
}

function flowFields(manifest, part) {
  const ids = new Set(manifest.steps.flatMap(stage => stage.parts.find(item => item.id === part)?.vectors || EMPTY))
  return manifest.fields.filter(field => ids.has(field.id))
}

function App() {
  const [cases, setCases] = useState([])
  const [caseId, setCaseId] = useState('excavation')
  const [manifest, setManifest] = useState(null)
  const [stageIndex, setStageIndex] = useState(0)
  const [fetchError, setFetchError] = useState('')
  const [retry, setRetry] = useState(0)
  const [view, setView] = useState(DEFAULT_VIEW)
  const [hidden, setHidden] = useState([])
  const [active, setActive] = useState('')
  const [query, setQuery] = useState('')
  const [left, setLeft] = useState('objects')
  const [panel, setPanel] = useState('display')
  const [cameraView, setCameraView] = useState('iso')
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState('1')
  const [open, setOpen] = useState('')
  const [exportOpen, setExportOpen] = useState(false)
  const [toolbar, setToolbar] = useState('')
  const [compare, setCompare] = useState(null)
  const [linked, setLinked] = useState(true)
  const [sliceForm, setSliceForm] = useState(DEFAULT_FILTER)
  const [slice, setSlice] = useState(null)
  const [isoForm, setIsoForm] = useState('')
  const [iso, setIso] = useState(null)
  const [flowForm, setFlowForm] = useState(null)
  const [flow, setFlow] = useState(null)
  const [flowRendered, setFlowRendered] = useState(false)
  const [compareFlowRendered, setCompareFlowRendered] = useState(false)
  const [measure, setMeasure] = useState([])
  const [coords, setCoords] = useState(['0', '0', '-6'])
  const [probePart, setProbePart] = useState('')
  const [sample, setSample] = useState(null)
  const [probing, setProbing] = useState(false)
  const [chart, setChart] = useState(null)
  const [chartBusy, setChartBusy] = useState(false)
  const [saved, setSaved] = useState([])
  const [notice, setNotice] = useState(null)
  const [fatalView, setFatalView] = useState('')
  const [importing, setImporting] = useState(false)
  const [importError, setImportError] = useState('')
  const mainView = useRef(null)
  const secondView = useRef(null)
  const uploadDirectory = useRef(null)
  const uploadFiles = useRef(null)
  const pendingCamera = useRef(null)
  const probeSequence = useRef(0)
  const chartSequence = useRef(0)

  const step = manifest?.steps[stageIndex]
  const compareStep = compare == null ? null : manifest?.steps[compare]
  const field = manifest?.fields.find(item => item.id === view.field)
  const part = step?.parts.find(item => item.id === active)
  const activePart = manifest?.parts.find(item => item.id === active)
  const hasField = !!field && step?.parts.some(item => (!view.target || item.id === view.target)
    && !hidden.includes(item.id) && !['inactive', 'removed'].includes(step.status?.[item.id])
    && item.ranges[field.id]?.[String(view.component)] != null)
  const range = rangeFor(manifest, step, field, view.target, view)
  const primary = useRecords(manifest, step, field, view.component, view.target, slice, iso, flow)
  const secondary = useRecords(manifest, compareStep, field, view.component, view.target, slice, iso, flow)
  const vectorParts = useMemo(() => {
    if (!manifest) return EMPTY
    const ids = new Set(manifest.steps.flatMap(stage => stage.parts.filter(part => part.vectors?.length).map(part => part.id)))
    return manifest.parts.filter(part => ids.has(part.id))
  }, [manifest])
  const flowLabel = flow && `${FLOW_NAMES[flow.kind]} · ${manifest?.fields.find(item => item.id === flow.field)?.label || flow.field}`

  const options = useMemo(() => ({ ...view, range, hidden, highlighted: active, clip: slice,
    sliceOnly: slice?.only || false, status: step?.status || {} }), [view, range[0], range[1], hidden, active, slice, step])
  const compareOptions = useMemo(() => ({ ...options, status: compareStep?.status || {} }), [options, compareStep])
  const markers = useMemo(() => ({ points: [...measure, ...(sample?.valid && sample.stage === step?.id ? [sample.point] : [])],
    measure }), [measure, sample, step?.id])
  const noMarkers = useMemo(() => ({ points: EMPTY, measure: EMPTY }), [])

  function inform(message, kind = 'ok') { setNotice({ message, kind }) }
  const changeView = (key, value) => setView(old => ({ ...old, [key]: value }))

  useEffect(() => {
    const controller = new AbortController()
    json('/api/cases', { signal: controller.signal }).then(setCases).catch(() => {})
    return () => controller.abort()
  }, [retry])

  useEffect(() => {
    const controller = new AbortController()
    setFetchError('')
    setFatalView('')
    pendingCamera.current = null
    setManifest(null)
    setStageIndex(0)
    setPlaying(false)
    setCompare(null)
    setSlice(null)
    setSliceForm(DEFAULT_FILTER)
    setIso(null)
    setIsoForm('')
    setFlow(null)
    setFlowForm(null)
    setSample(null)
    setChart(null)
    setChartBusy(false)
    setSaved([])
    setProbing(false)
    probeSequence.current++
    chartSequence.current++
    setToolbar('')
    setPanel('display')
    setLeft('objects')
    setQuery('')
    setMeasure([])
    setCoords(['0', '0', '-6'])
    setProbePart('')
    setCameraView('iso')
    setHidden([])
    json(`${casePath(caseId)}/manifest`, { signal: controller.signal }).then(data => {
      if (controller.signal.aborted) return
      const defaults = data.defaultView || {}
      const firstField = data.fields.find(value => value.id === (defaults.field || 'point:displacement')) || data.fields[0]
      setStageIndex(Math.max(0, data.steps.findIndex(stage => stage.id === defaults.stage)))
      setView({ ...DEFAULT_VIEW, field: firstField?.id || '', component: firstField?.components > 1 ? -1 : 0,
        target: defaults.part || '' })
      if (defaults.probePoint) setCoords(defaults.probePoint.map(String))
      setActive(data.parts[0]?.id || '')
      setManifest(data)
    }).catch(error => { if (!controller.signal.aborted) setFetchError(error.message) })
    return () => controller.abort()
  }, [caseId, retry])

  useEffect(() => {
    if (!playing || !manifest) return undefined
    const id = window.setInterval(() => setStageIndex(i => (i + 1) % manifest.steps.length), 1100 / Number(speed))
    return () => window.clearInterval(id)
  }, [playing, speed, manifest])

  useEffect(() => {
    if (!notice) return undefined
    const id = window.setTimeout(() => setNotice(null), 3700)
    return () => window.clearTimeout(id)
  }, [notice])

  useEffect(() => {
    if (!primary.loading && primary.records.length && pendingCamera.current) {
      mainView.current?.setCamera(pendingCamera.current)
      if (linked) secondView.current?.setCamera(pendingCamera.current)
      pendingCamera.current = null
    }
  }, [primary.loading, primary.records, linked])

  useEffect(() => {
    if (!secondary.loading && secondary.records.length && linked) secondView.current?.setCamera(mainView.current?.camera())
  }, [secondary.loading, linked])

  function move(index) {
    if (!manifest?.steps[index]) return
    setPlaying(false)
    setStageIndex(index)
  }

  function setField(id) {
    const next = manifest.fields.find(item => item.id === id)
    if (!next) { changeView('field', ''); setIso(null); return }
    const target = manifest.steps.some(stage => stage.parts.some(p => p.id === view.target && p.fields.includes(id)))
      ? view.target : ''
    setView(old => ({ ...old, field: id, target, component: next.components > 1 ? -1 : 0 }))
    setIso(null)
  }

  function applySlice() {
    const parsed = clipping(sliceForm)
    if (!parsed) { inform('请输入有效的切面原点和法向', 'error'); return }
    setSlice(parsed)
    inform('切面已应用到视图')
  }

  function openFlow() {
    if (panel === 'flow') { activate(''); return }
    if (!flowForm) {
      const candidate = step.parts.find(part => part.id === active && part.vectors?.length)
        || step.parts.find(part => part.vectors?.length)
      const part = candidate?.id || vectorParts[0].id
      const fieldId = candidate?.vectors.includes(view.field) ? view.field
        : candidate?.vectors[0] || flowFields(manifest, part)[0].id
      setFlowForm({ part, field: fieldId, kind: 'arrows', arrowCount: '100', seedCount: '32', scale: '1',
        direction: 'both', seeds: 'auto', ...seedDefaults(step, part) })
    }
    activatePanel('flow')
  }

  function applyFlow() {
    const { part, field, kind, arrowCount, seedCount, scale, direction, seeds, origin, radius, axis } = flowForm
    const count = Number(kind === 'arrows' ? arrowCount : seedCount)
    const maximum = kind === 'arrows' ? 600 : 128
    if (!Number.isInteger(count) || count < 1 || count > maximum) {
      inform(`采样数量须为 1–${maximum} 的整数`, 'error')
      return
    }
    let params = { part, field, kind, count }
    if (kind === 'arrows') {
      if (!(+scale >= .25 && +scale <= 4)) { inform('箭头倍率须在 0.25–4 之间', 'error'); return }
      params = { ...params, scale: +scale }
    } else {
      params.direction = direction
      if (seeds === 'disk') {
        const center = numericPoint(origin)
        if (!center || radius.trim() === '' || !Number.isFinite(+radius) || +radius < 0) {
          inform('请输入有效的种子圆盘中心和非负半径', 'error')
          return
        }
        const [x, y, z] = center
        params = { ...params, x, y, z, radius: +radius, axis }
      }
    }
    setFlow(params)
  }

  function keepAnalysis(kind) {
    const id = crypto.randomUUID?.() || Date.now().toString(36)
    const group = kind === 'slice' ? '切片' : '探针'
    setSaved(items => {
      let next = items.length + 1
      while (items.some(item => item.label === group + ' ' + next)) next++
      const settings = kind === 'slice' ? { slice, sliceForm } : { sample }
      return [...items, { id, kind, label: group + ' ' + next, ...settings }]
    })
    setLeft('analysis')
    inform(`已保留${group}`)
  }

  function openAnalysis(item) {
    activatePanel(item.kind)
    if (item.kind === 'slice') {
      setSliceForm(item.sliceForm)
      setSlice(item.slice)
    } else {
      setSample(item.sample)
      setCoords(item.sample.point.map(String))
      const spec = item.sample.spec
      setProbePart(spec.part || '')
      setView(old => ({ ...old, field: spec.field, component: spec.component, target: spec.part || '' }))
      setIso(null)
    }
  }

  function activate(tool) {
    setToolbar(old => old === tool ? '' : tool)
    if (tool) setPanel(tool)
    if (!tool) setPanel('display')
    setExportOpen(false)
  }

  function showCompare() {
    if (compare !== null) setCompare(null)
    else if (manifest.steps.length > 1) setCompare(stageIndex === 0 ? 1 : stageIndex - 1)
    requestAnimationFrame(() => mainView.current?.orient(cameraView, view.parallel))
  }

  async function runProbe(point, preferred = probePart) {
    if (!field) { inform('请先选择结果变量', 'error'); return }
    const location = point || numericPoint(coords)
    if (!location) { inform('请输入有效坐标', 'error'); return }
    const token = ++probeSequence.current
    const spec = { point: location, field: field.id, component: view.component, part: preferred || null }
    setProbing(true)
    setCoords(location.map(value => String(Number(value.toPrecision(10)))))
    try {
      const result = await post(`${casePath(caseId)}/steps/${step.id}/probe`, spec)
      if (token === probeSequence.current) setSample({ ...result, stage: step.id, spec, unit: field.unit, fieldLabel: field.label })
    } catch (error) {
      if (token === probeSequence.current) inform(error.message, 'error')
    } finally {
      if (token === probeSequence.current) setProbing(false)
    }
  }

  async function showHistory() {
    if (!sample) return
    const token = ++chartSequence.current
    setChartBusy(true)
    setOpen('chart')
    try {
      const data = await post(`${casePath(caseId)}/history`, sample.spec)
      if (token === chartSequence.current) setChart({ data, unit: sample.unit, field: sample.fieldLabel, spec: sample.spec })
    } catch (error) {
      if (token === chartSequence.current) { setOpen(''); inform(error.message, 'error') }
    } finally {
      if (token === chartSequence.current) setChartBusy(false)
    }
  }

  function pick(point, source) {
    if (toolbar === 'probe') runProbe(point, probePart || source)
    if (toolbar === 'measure') setMeasure(items => items.length === 2 ? [point] : [...items, point])
  }

  function updateCamera(kind) {
    setCameraView(kind)
    mainView.current?.orient(kind, view.parallel)
    if (compare != null && !linked) secondView.current?.orient(kind, view.parallel)
  }

  function saveView() {
    const state = { view, stageIndex, active, hidden, slice, sliceForm, iso, isoForm, flow, flowForm, compare, linked, saved,
      camera: mainView.current?.camera(), cameraView }
    try {
      localStorage.setItem(SAVE_PREFIX + caseId, JSON.stringify(state))
      inform('当前视图已保存到本机')
    } catch { inform('浏览器无法保存视图', 'error') }
  }

  function restoreView() {
    try {
      const raw = localStorage.getItem(SAVE_PREFIX + caseId)
      if (!raw) { inform('此算例还没有保存的视图', 'error'); return }
      const saved = JSON.parse(raw)
      if (!manifest.steps[saved.stageIndex]) throw new Error('保存的阶段当前不可用')
      setStageIndex(saved.stageIndex)
      setView({ ...DEFAULT_VIEW, ...saved.view })
      setActive(saved.active)
      setHidden(saved.hidden || [])
      setSlice(saved.slice)
      setSliceForm(saved.sliceForm || DEFAULT_FILTER)
      setIso(saved.iso ?? null)
      setIsoForm(saved.isoForm || '')
      setFlow(saved.flow ?? null)
      setFlowForm(saved.flowForm ?? null)
      setCompare(manifest.steps[saved.compare] ? saved.compare : null)
      setLinked(saved.linked)
      setSaved(saved.saved || [])
      setCameraView(saved.cameraView || 'iso')
      setPlaying(false)
      if (saved.camera) {
        pendingCamera.current = saved.camera
        mainView.current?.setCamera(saved.camera)
      }
      setOpen('')
      inform('已恢复保存的视图')
    } catch (error) { inform(error.message, 'error') }
  }

  async function importData(files) {
    const accepted = [...files].filter(file => /\.(vtu|vtp|pvtu|pvd)$/i.test(file.name) || file.name === 'strata.json')
    if (!accepted.length) { setImportError('请选择 VTU、VTP、PVTU 或 PVD 文件。'); return }
    setImporting(true)
    setImportError('')
    const body = new FormData()
    const first = accepted[0]
    const title = first.webkitRelativePath.split('/').at(0) || first.name.replace(/\.[^.]+$/, '')
    body.append('title', title)
    for (const file of accepted) {
      body.append('files', file)
      body.append('paths', file.webkitRelativePath || file.name)
    }
    try {
      const next = await json('/api/cases/import', { method: 'POST', body })
      setCases(items => [...items, next])
      setCaseId(next.id)
      setOpen('')
      inform('算例已导入')
    } catch (error) { setImportError(error.message) }
    finally { setImporting(false) }
  }

  function probeCsv(history = false) {
    if (history && chart) {
      const heading = ['Stage', 'Time', 'Value', 'Unit', 'Field', 'X', 'Y', 'Z', 'Part', 'Valid']
      const timeUnit = manifest.timeUnit
      if (timeUnit) heading.push('TimeUnit')
      const rows = chart.data.map(item => [item.stage, item.time, item.value, chart.unit, chart.field,
        ...chart.spec.point, item.part, item.valid, ...(timeUnit ? [timeUnit] : [])])
      download(`${caseId}-history.csv`, csv([heading, ...rows]), 'text/csv;charset=utf-8')
    } else if (sample?.valid) {
      download(`${caseId}-${sample.stage}-probe.csv`, csv([
        ['Stage', 'Part', 'Field', 'Component', 'X', 'Y', 'Z', 'Value', 'Unit', 'Method', 'Cell'],
        [sample.stage, sample.part, sample.fieldLabel, sample.spec.component, ...sample.point, sample.value, sample.unit,
          sample.method, sample.cell],
      ]), 'text/csv;charset=utf-8')
    }
    setExportOpen(false)
  }

  async function screenshot() {
    setExportOpen(false)
    if (primary.loading || (compareStep && secondary.loading)) { inform('请等待当前网格加载完成'); return }
    try {
      const entries = [[mainView, step, flowRendered], ...(compareStep ? [[secondView, compareStep, compareFlowRendered]] : [])]
      const images = await Promise.all(entries.map(async ([viewport, stage, vector]) => {
        const url = await viewport.current?.capture()
        if (!url) throw new Error('当前视口无法导出')
        const image = new Image()
        image.src = url
        await image.decode()
        return { image, stage, vector }
      }))
      const canvas = document.createElement('canvas')
      const exportWidth = images.reduce((sum, item) => sum + item.image.naturalWidth, 0)
      const exportHeight = Math.max(...images.map(item => item.image.naturalHeight))
      canvas.width = exportWidth
      canvas.height = exportHeight + 110
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#122034'
      ctx.fillRect(0, 0, canvas.width, 56)
      ctx.fillStyle = '#ffffff'
      ctx.font = '600 20px sans-serif'
      ctx.fillText(manifest.title + (manifest.demo ? '  ·  演示数据' : ''), 22, 35)
      let offset = 0
      for (const { image, stage, vector } of images) {
        ctx.drawImage(image, offset, 56)
        ctx.fillStyle = '#122034'
        ctx.font = '600 15px sans-serif'
        ctx.fillText(`${stage.id} · ${stage.label}`, offset + 18, 80)
        if (flow && vector && !hidden.includes(flow.part)) {
          ctx.fillStyle = '#145a54'
          ctx.font = '600 13px sans-serif'
          ctx.fillText(flowLabel, offset + 18, 100, Math.max(1, image.naturalWidth - 34))
        }
        offset += image.naturalWidth
      }
      ctx.fillStyle = '#edf2f7'
      ctx.fillRect(0, exportHeight + 56, canvas.width, 54)
      if (field && hasField) {
        const start = Math.min(220, Math.floor(canvas.width * .37))
        const width = Math.min(220, canvas.width - start - 65)
        ctx.fillStyle = '#26384d'
        ctx.font = '14px sans-serif'
        ctx.fillText(`${field.label} ${field.unit || ''}`, 22, exportHeight + 88)
        if (width > 30) {
          const gradient = ctx.createLinearGradient(start, 0, start + width, 0)
          PALETTES[view.palette].stops.forEach((color, i, items) => gradient.addColorStop(i / (items.length - 1), color))
          ctx.fillStyle = gradient
          ctx.fillRect(start, exportHeight + 75, width, 13)
          ctx.fillStyle = '#26384d'
          ctx.fillText(range.map(value => Number(value.toPrecision(4))).join(' – '), start + width + 12, exportHeight + 88)
        }
      }
      download(`${caseId}-${step.id}${compareStep ? '-' + compareStep.id : ''}.png`, canvas.toDataURL('image/png'))
    } catch (error) { inform(error.message, 'error') }
  }

  const activatePanel = key => { setPanel(key); setToolbar(['probe', 'measure'].includes(key) ? key : '') }

  function flowBadge(stage, data, rendered) {
    if (!flow || data.loading || data.error || slice?.only || hidden.includes(flow.part)) return null
    const caption = !flowAvailable(stage, flow) ? '当前结果步无此矢量场'
      : rendered ? flowLabel : '当前参数未生成矢量图形'
    return <div className="flow-badge"><Wind size={13} />{caption}</div>
  }

  return <>
    <header className="topbar">
      <button className="brand" type="button" onClick={() => setOpen('cases')} aria-label="岩序算例列表">
        <span className="brand-mark"><Layers3 size={22} strokeWidth={2} /></span>
        <span><strong>岩序</strong><small>STRATA</small></span>
      </button>
      <nav aria-label="主导航">
        <button className="nav-active" type="button" onClick={() => activatePanel('display')}><Box size={15} />结果工作台</button>
        <button type="button" onClick={() => setOpen('cases')}><Database size={15} />数据管理</button>
      </nav>
      <div className="header-end"><span className="local-status"><i />本地工作区</span>
        <IconButton icon={CircleHelp} label="使用说明" onClick={() => setOpen('help')} /></div>
    </header>
    <main className="page">
      <section className="heading">
        <div>
          <div className="breadcrumb"><button onClick={() => setOpen('cases')}>算例库</button><ChevronRight size={13} /><span>结果查看</span></div>
          <div className="headline"><h1>{manifest?.title || '仿真结果查看'}</h1>{manifest?.demo && <span className="demo-chip">演示算例</span>}</div>
          {manifest && <p>{manifest.category || '求解结果'} <b /> {manifest.steps.length} 个{manifest.stepLabel || '结果步'} <b /> {manifest.parts.length} 个模型对象</p>}
        </div>
        <div className="page-actions">
          <button className="button secondary" onClick={() => setOpen('cases')}><FolderOpen size={17} />打开算例</button>
          <button className="button secondary" disabled={!manifest} onClick={saveView}><Save size={16} />保存视图</button>
          <div className="export-anchor">
            <button className="button primary" disabled={!manifest} aria-expanded={exportOpen}
              onClick={() => setExportOpen(!exportOpen)}><Download size={17} />导出<ChevronDown size={13} /></button>
            {exportOpen && <><button className="menu-dismiss" aria-label="关闭导出菜单" onClick={() => setExportOpen(false)} />
              <div className="floating-menu">
                <button onClick={screenshot}><PanelTop size={16} /> 导出视图 PNG</button>
                <button disabled={!sample?.valid} onClick={() => probeCsv()}><Crosshair size={16} /> 导出探针 CSV</button>
                <button disabled={!chart} onClick={() => probeCsv(true)}><Activity size={16} /> 导出阶段曲线 CSV</button>
              </div></>}
          </div>
        </div>
      </section>

      {!manifest && <div className="panel landing-state">
        {fetchError ? <><Box size={32} /><h2>无法打开算例</h2><p>{fetchError}</p>
          <button className="button secondary" onClick={() => setRetry(n => n + 1)}>重新加载</button></> : <><span className="spinner" />正在读取算例</>}
      </div>}

      {manifest && step && <>
        <div className={`workspace ${compareStep ? 'is-comparing' : ''}`}>
          <aside className="scene-panel panel">
            <div className="panel-heading"><ListTree size={18} /><h2>场景树</h2><span className="count">{manifest.parts.length}</span></div>
            <div className="tabs" aria-label="场景树分类">
              <button className={left === 'objects' ? 'selected' : ''} onClick={() => setLeft('objects')}>对象</button>
              <button className={left === 'analysis' ? 'selected' : ''} onClick={() => setLeft('analysis')}>分析结果</button>
            </div>
            <div className="tree-content">
              {left === 'objects' ? <>
                <label className="search"><Search size={15} /><input placeholder="搜索对象" aria-label="搜索对象"
                  value={query} onChange={event => setQuery(event.target.value)} />
                  {query && <IconButton icon={X} size={13} label="清空搜索" onClick={() => setQuery('')} />}</label>
                <ObjectTree {...{ manifest, step, active, hidden, query, setQuery }} select={setActive}
                  toggle={id => setHidden(old => old.includes(id) ? old.filter(item => item !== id) : [...old, id])}
                  isolate={id => { setActive(id); setHidden(manifest.parts.map(item => item.id).filter(item => item !== id)) }}
                  reset={() => setHidden([])} />
              </> : <div className="analysis-list">
                {saved.map(item => <div key={item.id} className="saved-analysis">
                  <button className="analysis-item" onClick={() => openAnalysis(item)}>
                    {item.kind === 'slice' ? <Scissors size={16} /> : <Crosshair size={16} />}{item.label}
                  </button>
                  <IconButton icon={Trash2} label={`移除 ${item.label}`} size={14}
                    onClick={() => setSaved(items => items.filter(entry => entry.id !== item.id))} />
                </div>)}
                {slice && <button className="analysis-item" onClick={() => activatePanel('slice')}><Scissors size={16} />当前切片<ChevronRight size={15} /></button>}
                {iso !== null && <button className="analysis-item" onClick={() => activatePanel('iso')}><Layers3 size={16} />等值面 {iso}<ChevronRight size={15} /></button>}
                {flow && <button className="analysis-item" onClick={() => activatePanel('flow')}><Wind size={16} />{FLOW_NAMES[flow.kind]}<ChevronRight size={15} /></button>}
                {sample && <button className="analysis-item" onClick={() => activatePanel('probe')}><Crosshair size={16} />点探针 · {sample.stage}<ChevronRight size={15} /></button>}
                {measure.length === 2 && <button className="analysis-item" onClick={() => activatePanel('measure')}><Ruler size={16} />两点测距<ChevronRight size={15} /></button>}
                {!saved.length && !slice && iso == null && !flow && !sample && measure.length !== 2 && <div className="empty-analysis"><Layers3 size={23} />
                  <span>暂无分析结果</span><button className="small-button" onClick={() => activatePanel('slice')}><Plus size={14} />创建切片</button></div>}
              </div>}
            </div>
            {left === 'objects' && <div className="selection-card">
              <span className="selection-label">当前对象</span><strong>{activePart?.label || '—'}</strong>
              <div><span>节点</span><b>{part ? part.points.toLocaleString() : '—'}</b></div>
              <div><span>单元</span><b>{part ? part.cells.toLocaleString() : '—'}</b></div>
            </div>}
          </aside>

          <section className="viewer-panel panel" aria-label="三维结果查看">
            <div className="viewer-toolbar">
              <div className="viewer-heading"><Axis3D size={18} /><strong>三维视图</strong></div>
              <div className="view-tools">
                <IconButton icon={Maximize} label="适配模型" onClick={() => updateCamera(cameraView)} />
                <span className="divider" />
                <Tool icon={Scissors} label="切片" active={panel === 'slice'} onClick={() => activate(panel === 'slice' ? '' : 'slice')} />
                <Tool icon={Crosshair} label="探针" active={panel === 'probe'} onClick={() => activate(panel === 'probe' ? '' : 'probe')} />
                <Tool icon={Ruler} label="测距" active={panel === 'measure'} onClick={() => activate(panel === 'measure' ? '' : 'measure')} />
                <IconButton icon={Layers3} label="等值面" active={panel === 'iso'} onClick={() => activate(panel === 'iso' ? '' : 'iso')} />
                <IconButton icon={Wind} label="矢量与流线" active={panel === 'flow' || !!flow} onClick={openFlow} disabled={!vectorParts.length} />
                <span className="divider" />
                <Tool icon={Columns2} label="对比" active={!!compareStep} onClick={showCompare} disabled={manifest.steps.length < 2} />
              </div>
            </div>
            <div className={`viewport-grid ${compareStep ? 'split' : ''}`}>
              <div className="viewport-frame">
                <Viewport ref={mainView} resetToken={caseId} records={primary.records} bounds={step.bounds}
                  {...{ caseId, options, markers }} interaction={['probe', 'measure'].includes(toolbar) ? toolbar : ''}
                  onPick={pick} onCamera={state => { if (linked) secondView.current?.setCamera(state) }}
                  onFailure={setFatalView} onFlowRendered={setFlowRendered} />
                <div className="viewport-meta"><span className="stage-flag">{step.id}</span><span>{step.label}</span>
                  {step.depth != null && <span className="depth-tag">开挖 {step.depth.toFixed(1)} m</span>}</div>
                <div className="camera-control"><Dropdown label="视角" value={cameraView} onChange={updateCamera}>
                  {Object.entries(VIEW_NAMES).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
                </Dropdown></div>
                <Legend {...{ field, range }} component={view.component} palette={view.palette} available={hasField} />
                <AxisMarker />
                {flowBadge(step, primary, flowRendered)}
                {primary.loading && <div className="viewport-overlay"><span className="spinner" /><span>正在加载 {step.id}</span></div>}
                {(primary.error || fatalView) && <div className="viewport-alert">{fatalView || primary.error}</div>}
                {!primary.loading && !primary.error && !fatalView && step.parts.length === 0 && <div className="viewport-overlay">该阶段无有效网格</div>}
              </div>
              {compareStep && <div className="viewport-frame comparison">
                <Viewport ref={secondView} resetToken="comparison" records={secondary.records} bounds={compareStep.bounds}
                  caseId={caseId} options={compareOptions} markers={noMarkers} onCamera={state => { if (linked) mainView.current?.setCamera(state) }}
                  onFailure={setFatalView} onFlowRendered={setCompareFlowRendered} />
                <div className="viewport-meta compare-meta"><Dropdown label="对比阶段" value={compare}
                  onChange={value => setCompare(Number(value))}>{manifest.steps.map((item, index) =>
                    <option key={item.id} value={index}>{item.id} · {item.label}</option>)}</Dropdown></div>
                <AxisMarker />
                {flowBadge(compareStep, secondary, compareFlowRendered)}
                {secondary.loading && <div className="viewport-overlay"><span className="spinner" />正在加载 {compareStep.id}</div>}
                {secondary.error && <div className="viewport-alert">{secondary.error}</div>}
              </div>}
            </div>
            <div className="viewer-status">
              <span><i />{primary.loading ? '加载中' : (fatalView || primary.error) ? '显示异常' : '视口就绪'}</span>
              {compareStep ? <Toggle label="同步相机" checked={linked} onChange={setLinked} /> :
                <span className="interaction-note">{toolbar === 'probe' ? '点击模型或切片取值' :
                  toolbar === 'measure' ? '依次点击两个点' : '拖动旋转 · 滚轮缩放 · 右键平移'}</span>}
              <span className="status-cells">{step.parts.reduce((sum, item) => sum + item.cells, 0).toLocaleString()} 单元</span>
            </div>
          </section>

          <aside className="properties-panel panel">
            <div className="panel-heading"><SlidersHorizontal size={18} /><h2>{{
              display: '显示属性', slice: '平面切片', probe: '点探针', measure: '两点测距', iso: '等值面', flow: '矢量与流线',
            }[panel]}</h2>{panel !== 'display' && <IconButton icon={X} label="返回显示属性" onClick={() => activatePanel('display')} size={16} />}</div>
            {panel === 'display' && <>
              <div className="prop-section"><h3>结果云图</h3>
                <label className="form-label">结果变量</label>
                <Dropdown label="结果变量" value={view.field} onChange={setField}>
                  <option value="">部件色</option>
                  {manifest.fields.map(item => <option key={item.id} value={item.id}>{item.label}{item.unit ? ` (${item.unit})` : ''}
                    {manifest.fields.some(other => other.id !== item.id && other.label === item.label) ? (item.association === 'point' ? ' · 节点' : ' · 单元') : ''}</option>)}
                </Dropdown>
                {field && <>
                  <div className="field-meta">
                    <span className="type-chip">{field.association === 'point' ? '节点场' : '单元场'}</span>
                    <span>{field.components === 1 ? '标量' : `${field.components} 分量`}</span>
                  </div>
                  {field.components > 1 && <div className="field-block"><label className="form-label">分量</label>
                    <Dropdown label="分量" value={view.component} onChange={value => { changeView('component', +value); setIso(null) }}>
                      <option value="-1">模量</option>{Array.from({ length: field.components }, (_, i) =>
                        <option key={i} value={i}>{manifest.demo && field.components === 3 ? ['X 分量', 'Y 分量', 'Z 分量'][i] : `分量 ${i + 1}`}</option>)}
                    </Dropdown></div>}
                  <div className="field-block"><label className="form-label">着色对象</label>
                    <Dropdown label="着色对象" value={view.target} onChange={value => changeView('target', value)}>
                      <option value="">全部可用对象</option>{manifest.parts.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
                    </Dropdown></div>
                  {!hasField && <p className="form-hint">当前可见对象无此结果分量。</p>}
                </>}
              </div>
              {field && <div className="prop-section"><div className="section-title"><h3>色标</h3><span>{field.unit}</span></div>
                <div className="palette-buttons" aria-label="调色板">
                  {Object.entries(PALETTES).map(([key, palette]) => <button key={key}
                    aria-label={`${palette.label}色标`} title={palette.label} aria-pressed={view.palette === key}
                    className={view.palette === key ? 'active' : ''} onClick={() => changeView('palette', key)}><Gradient palette={key} /></button>)}
                </div>
                <label className="form-label">显示范围</label>
                <Dropdown label="显示范围" value={view.rangeMode} onChange={value => {
                  if (value === 'manual') setView(old => ({ ...old, rangeMode: value, manual: range.map(String) }))
                  else changeView('rangeMode', value)
                }}>
                  <option value="global">全阶段范围</option><option value="step">当前阶段范围</option><option value="manual">固定范围</option>
                </Dropdown>
                {view.rangeMode === 'manual' ? <div className="number-pair">
                  {view.manual.map((value, index) => <input key={index} type="number" step="any" value={value} aria-label={index ? '最大值' : '最小值'}
                    onChange={event => changeView('manual', view.manual.map((item, i) => i === index ? event.target.value : item))} />)}
                </div> : <div className="range-numbers"><span><Value value={range[0]} /></span><span><Value value={range[1]} /></span></div>}
              </div>}
              <div className="prop-section appearance"><h3>视图外观</h3>
                <div className="segmented">
                  <Mode icon={Box} label="表面" active={view.mode === 'surface'} onClick={() => changeView('mode', 'surface')} />
                  <Mode icon={Grid2X2} label="网格" active={view.mode === 'mesh'} onClick={() => changeView('mode', 'mesh')} />
                  <Mode icon={SquareDashed} label="线框" active={view.mode === 'wire'} onClick={() => changeView('mode', 'wire')} />
                </div>
                <Toggle label="参考网格" checked={view.grid} onChange={v => changeView('grid', v)} />
                <Toggle label="正交投影" checked={view.parallel} onChange={v => changeView('parallel', v)} />
                {step.status && Object.values(step.status).some(value => value !== 'active') &&
                  <Toggle label="显示非激活几何" checked={view.inactive} onChange={v => changeView('inactive', v)} />}
              </div>
            </>}
            {panel === 'flow' && flowForm && <FlowPanel {...{ manifest, step, flow, flowForm, vectorParts }}
              change={setFlowForm} apply={applyFlow} remove={() => setFlow(null)} />}
            {panel === 'slice' && <div className="prop-section tool-properties">
              <h3>切面参数</h3>
              <label className="form-label">法向</label>
              <Dropdown label="切面法向" value={sliceForm.axis} onChange={value => setSliceForm(old => ({ ...old, axis: value }))}>
                <option value="x">X 轴法向</option><option value="y">Y 轴法向</option><option value="z">Z 轴法向</option><option value="custom">自定义</option>
              </Dropdown>
              {sliceForm.axis !== 'custom' ? <NumberField label={`切面坐标${manifest.lengthUnit ? ' (' + manifest.lengthUnit + ')' : ''}`}
                value={sliceForm.position} onChange={position => setSliceForm(old => ({ ...old, position }))} /> : <>
                <VectorInputs label="原点" values={sliceForm.origin} onChange={origin => setSliceForm(old => ({ ...old, origin }))} />
                <VectorInputs label="法向" values={sliceForm.normal} onChange={normal => setSliceForm(old => ({ ...old, normal }))} />
              </>}
              {sliceForm.axis !== 'custom' && step.bounds && (() => {
                const index = 2 * ['x', 'y', 'z'].indexOf(sliceForm.axis)
                const min = step.bounds[index], max = step.bounds[index + 1]
                return max > min && <input className="slice-slider" type="range" aria-label="移动切面" min={min} max={max}
                  step={(max - min) / 200} value={Math.min(max, Math.max(min, +sliceForm.position || 0))}
                  onChange={event => setSliceForm(old => ({ ...old, position: event.target.value }))} />
              })()}
              <Toggle label="翻转保留侧" checked={sliceForm.flip} onChange={flip => setSliceForm(old => ({ ...old, flip }))} />
              <Toggle label="仅显示切片" checked={sliceForm.only} onChange={only => setSliceForm(old => ({ ...old, only }))} />
              <div className="tool-buttons"><button className="button primary" onClick={applySlice}>应用切片</button>
                <button className="button secondary" disabled={!slice} onClick={() => setSlice(null)}>移除</button></div>
              {slice && <p className="form-hint">已应用。切换阶段时沿用当前切面。</p>}
              {slice && <button className="small-button keep-button" onClick={() => keepAnalysis('slice')}><Save size={14} />保留切片</button>}
            </div>}
            {panel === 'probe' && <div className="prop-section tool-properties">
              <h3>采样位置</h3><p className="form-hint">点击模型表面或切片，也可以直接输入坐标。</p>
              <VectorInputs label="坐标" values={coords} onChange={setCoords} />
              <div className="field-block"><label className="form-label">采样对象</label>
                <Dropdown label="采样对象" value={probePart} onChange={setProbePart}>
                  <option value="">自动定位</option>{manifest.parts.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
                </Dropdown></div>
              <div className="tool-buttons"><button className="button primary" disabled={probing || !field}
                onClick={() => runProbe()}>{probing ? '采样中…' : '读取结果'}</button></div>
              {sample && <ProbeCard result={sample} {...{ field, manifest }} onHistory={showHistory} exportProbe={() => probeCsv()} />}
              {sample?.valid && <button className="small-button keep-button" onClick={() => keepAnalysis('probe')}><Save size={14} />保留探针</button>}
            </div>}
            {panel === 'measure' && <div className="prop-section tool-properties">
              <h3>空间距离</h3><p className="form-hint">在视口依次点击起点和终点。</p>
              <div className="measurement">{measure.length === 2 ? <><Value value={Math.hypot(...measure[0].map((v, i) => v - measure[1][i]))} precision={4} /> <small>{manifest.lengthUnit}</small></> :
                `已选择 ${measure.length} / 2 点`}</div>
              {measure.map((point, i) => <p className="form-hint" key={i}>{i ? '终点' : '起点'} · {point.map(v => v.toFixed(3)).join(', ')}</p>)}
              <button className="button secondary" disabled={!measure.length} onClick={() => setMeasure([])}>清除测距</button>
            </div>}
            {panel === 'iso' && <div className="prop-section tool-properties">
              <h3>当前结果变量</h3><p className="form-hint">{field?.label || '部件色'} · 等值面使用节点结果。</p>
              <NumberField label={`等值${field?.unit ? ' (' + field.unit + ')' : ''}`} value={isoForm} onChange={setIsoForm} />
              <div className="tool-buttons"><button className="button primary"
                disabled={field?.association !== 'point' || isoForm.trim() === '' || !Number.isFinite(+isoForm)}
                onClick={() => setIso(+isoForm)}>生成等值面</button>
                <button className="button secondary" disabled={iso === null} onClick={() => setIso(null)}>移除</button></div>
            </div>}
          </aside>
        </div>
        <Timeline {...{ manifest, step, stageIndex, move, playing, setPlaying, speed, setSpeed }} />
        <footer className="page-footer"><span>岩序 · 仿真结果工作台</span>
          {manifest.lengthUnit && <span>模型坐标单位 {manifest.lengthUnit}</span>}</footer>
      </>}
    </main>

    {open === 'cases' && <Modal title="算例库" onClose={() => importing || setOpen('')}>
      <div className="case-list">
        {cases.map(item => <button type="button" key={item.id} className="case-item" onClick={() => { setCaseId(item.id); setOpen('') }}>
          <span className="case-icon"><Box size={19} /></span><span><strong>{item.title}</strong>
            <small>{item.summary || '已导入的求解结果'}</small></span>
          {item.id === caseId ? <Check size={17} className="check-icon" /> : <ArrowRight size={17} />}
        </button>)}
      </div>
      <div className="upload-box">
        <Upload size={20} /><div><strong>导入求解结果</strong><p>支持 VTU、VTP、PVTU 与 PVD。可以同时导入阶段与字段配置 strata.json。</p></div>
      </div>
      <input ref={uploadDirectory} type="file" multiple webkitdirectory="" hidden
        onChange={event => { importData(event.target.files); event.target.value = '' }} />
      <input ref={uploadFiles} type="file" multiple accept=".vtu,.vtp,.pvtu,.pvd,.json" hidden
        onChange={event => { importData(event.target.files); event.target.value = '' }} />
      {importError && <p className="error-text">{importError}</p>}
      <div className="modal-actions">
        <button className="button secondary" disabled={!manifest || importing} onClick={restoreView}>恢复保存的视图</button>
        <button className="button secondary" disabled={importing} onClick={() => uploadFiles.current.click()}>选择文件</button>
        <button className="button primary" disabled={importing} onClick={() => uploadDirectory.current.click()}>{importing ? '正在导入…' : '选择算例目录'}</button>
      </div>
    </Modal>}
    {open === 'help' && <Modal title="操作说明" onClose={() => setOpen('')}><div className="help-copy">
      <p><strong>浏览</strong> 拖动旋转，滚轮缩放，右键拖动平移。场景树可隐藏或隔离对象。</p>
      <p><strong>结果序列</strong> 点击步进刻度切换，播放时可保持视角、色标和已应用的切面。</p>
      <p><strong>分析</strong> 建立切面后可在切片上取值。探针也支持坐标输入和跨阶段曲线。</p>
      <p><strong>矢量与流线</strong> 使用三分量字段生成定长箭头或当前结果步的流线。流线提供自动和圆盘布种。</p>
      <p><strong>保存</strong> 保存视图记录当前浏览器中的显示设置。在算例库可恢复。</p>
    </div></Modal>}
    {open === 'chart' && <Modal title="探针阶段曲线" onClose={() => setOpen('')}>
      {chartBusy ? <div className="chart-empty"><span className="spinner" />正在计算各阶段结果</div> : chart && <>
        <p className="chart-caption">{chart.field} · {chart.spec.point.map(value => Number(value.toPrecision(5))).join(', ')}</p>
        <Chart data={chart.data} unit={chart.unit} timeUnit={manifest?.timeUnit} />
        <div className="modal-actions"><button className="button primary" onClick={() => probeCsv(true)}>
          <ArrowDownToLine size={16} />导出曲线 CSV</button></div>
      </>}
    </Modal>}
    {notice && <div className={`toast ${notice.kind}`} role="status">{notice.kind === 'ok' ? <Check size={18} /> : <CircleHelp size={18} />}
      {notice.message}<IconButton icon={X} label="关闭提示" onClick={() => setNotice(null)} size={14} /></div>}
  </>
}

function FlowPanel({ manifest, step, flow, flowForm, vectorParts, change, apply, remove }) {
  const draft = flowForm
  const fields = flowFields(manifest, draft.part)
  const field = fields.find(item => item.id === draft.field)
  const arrows = draft.kind === 'arrows'
  const disk = !arrows && draft.seeds === 'disk'
  const update = (key, value) => change(old => ({ ...old, [key]: value }))
  return <div className="prop-section tool-properties flow-properties">
    <div className="segmented">
      <Mode icon={ArrowRight} label="矢量箭头" active={arrows} onClick={() => update('kind', 'arrows')} />
      <Mode icon={Wind} label="流线" active={!arrows} onClick={() => update('kind', 'streamlines')} />
    </div>
    <div className="field-block"><label className="form-label">矢量对象</label>
      <Dropdown label="矢量对象" value={draft.part} onChange={part => {
        const next = flowFields(manifest, part)
        change({ ...draft, part, field: next.some(item => item.id === draft.field) ? draft.field : next[0].id,
          ...seedDefaults(step, part) })
      }}>
        {vectorParts.map(part => <option key={part.id} value={part.id}>{part.label}</option>)}
      </Dropdown>
    </div>
    <div className="field-block"><label className="form-label">矢量字段</label>
      <Dropdown label="矢量字段" value={draft.field} onChange={value => update('field', value)}>
        {fields.map(item => <option key={item.id} value={item.id}>
          {item.label} · {item.association === 'point' ? '节点' : '单元'}{item.unit ? ` (${item.unit})` : ''}
        </option>)}
      </Dropdown>
    </div>
    {arrows ? <>
      <NumberField label="箭头数量上限" value={draft.arrowCount} onChange={value => update('arrowCount', value)} />
      <NumberField label="箭头长度倍率" value={draft.scale} onChange={value => update('scale', value)} />
      <p className="form-hint">箭头使用 XYZ 分量指示方向，长度按模型尺度设定。</p>
    </> : <>
      <div className="field-block"><label className="form-label">积分方向</label>
        <Dropdown label="积分方向" value={draft.direction} onChange={value => update('direction', value)}>
          <option value="both">双向</option><option value="forward">顺流</option><option value="backward">逆流</option>
        </Dropdown>
      </div>
      <div className="field-block"><label className="form-label">布种方式</label>
        <Dropdown label="布种方式" value={draft.seeds} onChange={value => update('seeds', value)}>
          <option value="auto">自动布种</option><option value="disk">圆盘布种</option>
        </Dropdown>
      </div>
      <NumberField label="种子数量上限" value={draft.seedCount} onChange={value => update('seedCount', value)} />
      {disk && <>
        <div className="field-block"><label className="form-label">圆盘法向</label>
          <Dropdown label="圆盘法向" value={draft.axis} onChange={value => update('axis', value)}>
            <option value="x">X 轴</option><option value="y">Y 轴</option><option value="z">Z 轴</option>
          </Dropdown>
        </div>
        <VectorInputs label="圆盘中心" values={draft.origin} onChange={value => update('origin', value)} />
        <NumberField label={manifest.lengthUnit ? `圆盘半径 (${manifest.lengthUnit})` : '圆盘半径'}
          value={draft.radius} onChange={value => update('radius', value)} />
      </>}
      <p className="form-hint">流线沿当前结果步的 XYZ 矢量场积分。{field?.association === 'cell' && '单元矢量先平均到节点。'}</p>
    </>}
    {!flowAvailable(step, draft) && <p className="form-hint">当前结果步的目标对象无此矢量数据。</p>}
    <div className="tool-buttons">
      <button className="button primary" onClick={apply}>{arrows ? '应用箭头' : '生成流线'}</button>
      <button className="button secondary" disabled={!flow} onClick={remove}>移除</button>
    </div>
  </div>
}

function Tool({ icon: Icon, label, active, disabled, onClick }) {
  return <button type="button" className={`tool ${active ? 'active' : ''}`} aria-pressed={active} disabled={disabled} onClick={onClick}>
    <Icon size={17} strokeWidth={1.8} /><span>{label}</span></button>
}

function Mode({ icon: Icon, label, active, onClick }) {
  return <button type="button" className={active ? 'active' : ''} aria-pressed={active} onClick={onClick}><Icon size={14} />{label}</button>
}

function NumberField({ label, value, onChange }) {
  return <label className="number-field"><span className="form-label">{label}</span>
    <input type="number" step="any" value={value} onChange={event => onChange(event.target.value)} /></label>
}

function VectorInputs({ label, values, onChange }) {
  return <div className="vector"><span className="form-label">{label}</span><div>
    {['X', 'Y', 'Z'].map((axis, i) => <label key={axis}><span>{axis}</span><input type="number" step="any" aria-label={`${label} ${axis}`}
      value={values[i]} onChange={event => onChange(values.map((value, j) => i === j ? event.target.value : value))} /></label>)}
  </div></div>
}

createRoot(document.getElementById('root')).render(<App />)

import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import '@kitware/vtk.js/Rendering/Profiles/Geometry'
import vtkGenericRenderWindow from '@kitware/vtk.js/Rendering/Misc/GenericRenderWindow'
import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor'
import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper'
import vtkLookup from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction'
import vtkXMLPolyDataReader from '@kitware/vtk.js/IO/XML/XMLPolyDataReader'
import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData'
import vtkCellPicker from '@kitware/vtk.js/Rendering/Core/CellPicker'
import vtkPlane from '@kitware/vtk.js/Common/DataModel/Plane'
import vtkSphereSource from '@kitware/vtk.js/Filters/Sources/SphereSource'
import vtkTubeFilter from '@kitware/vtk.js/Filters/General/TubeFilter'

export const PALETTES = {
  ocean: { label: '海洋', stops: ['#244d83', '#327da5', '#59b5bf', '#b5daca', '#f1cb85', '#e48258'] },
  thermal: { label: '热力', stops: ['#38245f', '#744181', '#b75786', '#e57976', '#f6a679', '#fae4a6'] },
  balance: { label: '冷暖', stops: ['#2d60a0', '#71a8cf', '#d6e7ed', '#f3e8d9', '#e8a17e', '#b54a51'] },
}

const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
const VIEW_VECTORS = { iso: [1.05, -1.4, 1.13], top: [0, 0, 1], front: [0, -1, 0], side: [1, 0, 0] }
const CAMERA_PROPS = ['Position', 'FocalPoint', 'ViewUp', 'ParallelScale', 'ParallelProjection']

function drawLines(points) {
  const data = vtkPolyData.newInstance()
  data.getPoints().setData(new Float32Array(points.flat(2)), 3)
  data.getLines().setData(new Uint32Array(points.flatMap((_, i) => [2, i * 2, i * 2 + 1])))
  return data
}

function actorFor(data, color) {
  const mapper = vtkMapper.newInstance()
  mapper.setInputData(data)
  mapper.setScalarVisibility(false)
  const actor = vtkActor.newInstance()
  actor.setMapper(mapper)
  actor.getProperty().setColor(...rgb(color))
  return { actor, mapper, data }
}

function dispose(renderer, entry) {
  renderer.removeActor(entry.actor)
  entry.actor.delete()
  entry.mapper.delete()
  entry.data?.delete()
  entry.source?.delete()
}

function gridFor(bounds) {
  const [xmin, xmax, ymin, ymax, zmin, zmax] = bounds
  const span = Math.max(xmax - xmin, ymax - ymin, zmax - zmin, .01)
  const step = 10 ** Math.floor(Math.log10(span / 8))
  const delta = span * .23
  const z = zmin - span * .013
  const minx = Math.floor((xmin - delta) / step) * step
  const maxx = Math.ceil((xmax + delta) / step) * step
  const miny = Math.floor((ymin - delta) / step) * step
  const maxy = Math.ceil((ymax + delta) / step) * step
  const lines = []
  const stride = Math.max(1, Math.ceil(span / step / 21)) * step
  for (let x = minx; x <= maxx; x += stride) lines.push([[x, miny, z], [x, maxy, z]])
  for (let y = miny; y <= maxy; y += stride) lines.push([[minx, y, z], [maxx, y, z]])
  const entry = actorFor(drawLines(lines), '#a9bfd2')
  entry.actor.getProperty().setLighting(false)
  entry.actor.getProperty().setOpacity(.48)
  entry.actor.setPickable(false)
  return entry
}

function orient(scene, kind, bounds, parallel, close = true) {
  if (!bounds) return
  const camera = scene.renderer.getActiveCamera()
  const target = [0, 2, 4].map(i => (bounds[i] + bounds[i + 1]) / 2)
  const direction = VIEW_VECTORS[kind] || VIEW_VECTORS.iso
  const span = Math.max(1e-6, ...[0, 2, 4].map(i => bounds[i + 1] - bounds[i]))
  camera.setParallelProjection(parallel)
  camera.setViewUp(...(kind === 'top' ? [0, 1, 0] : [0, 0, 1]))
  camera.setFocalPoint(...target)
  camera.setPosition(...target.map((value, i) => value + direction[i] * span * 2))
  scene.renderer.resetCamera(bounds)
  const { width, height } = scene.view.getContainer().getBoundingClientRect()
  const aspect = height > 0 ? width / height : 1
  const fit = Math.max(1, 1.18 / Math.max(.1, aspect))
  if (parallel) camera.setParallelScale(camera.getParallelScale() * (close ? .83 : 1) * fit)
  else camera.zoom((close ? 1.18 : 1) / fit)
  scene.renderer.resetCameraClippingRange(bounds)
  scene.window.render()
}

function setStyle(scene, options) {
  const { mode, range, palette, hidden, highlighted, clip, sliceOnly, grid, inactive, status } = options
  const stops = PALETTES[palette].stops
  const [min, max] = range
  const end = min === max ? min + Math.max(1e-8, Math.abs(min) * 1e-7) : max
  scene.lut.removeAllPoints()
  stops.forEach((color, i) => scene.lut.addRGBPoint(min + (end - min) * i / (stops.length - 1), ...rgb(color)))
  scene.lut.setNanColor(.63, .68, .73, 1)
  const contours = new Set(scene.objects.filter(entry => entry.item.kind === 'contour').map(entry => entry.item.part))
  const flows = new Set(scene.objects.filter(entry => isFlow(entry.item)).map(entry => entry.item.part))
  for (const entry of scene.objects) {
    const { actor, mapper, data, item } = entry
    const property = actor.getProperty()
    const selected = item.part === highlighted
    const isSlice = item.kind === 'slice'
    const flow = isFlow(item)
    const stagedOut = ['inactive', 'removed'].includes(status[item.part])
    actor.setVisibility(!hidden.includes(item.part) && !(sliceOnly && item.kind === 'surface') && (inactive || !stagedOut))
    property.setRepresentation(mode === 'wire' && !isSlice && !flow ? 1 : 2)
    property.setEdgeVisibility(mode === 'mesh' && !isSlice && !flow && data.getNumberOfPolys() > 0)
    property.setEdgeColor(...rgb(selected ? '#406588' : '#5f7d99'))
    property.setEdgeOpacity?.(.34)
    property.setLineWidth(item.part === 'anchors' ? 2.6 : selected ? 2 : 1.25)
    property.setPointSize(5)
    property.setAmbient(.4)
    property.setDiffuse(.78)
    property.setSpecular(.12)
    property.setSpecularPower(20)
    property.setColor(...rgb(item.kind === 'contour' ? '#f3ae72' : item.color))
    const opacity = stagedOut ? .18 : item.kind === 'contour' ? .78
      : item.kind === 'surface' && flows.has(item.part) ? .25
        : item.kind === 'surface' && contours.has(item.part) ? .28 : 1
    property.setOpacity(opacity)
    mapper.setLookupTable(scene.lut)
    mapper.setUseLookupTableScalarRange(true)
    mapper.setScalarVisibility(!stagedOut && item.kind !== 'contour' && (
      !!data.getPointData().getArrayByName('StrataValue') || !!data.getCellData().getArrayByName('StrataValue')
    ))
    mapper.setColorByArrayName('StrataValue')
    if (data.getPointData().getArrayByName('StrataValue')) mapper.setScalarModeToUsePointFieldData()
    else mapper.setScalarModeToUseCellFieldData()
    mapper.removeAllClippingPlanes()
    if (clip && item.kind !== 'slice') mapper.addClippingPlane(scene.clip)
  }
  if (clip) {
    scene.clip.setOrigin(...clip.origin)
    scene.clip.setNormal(...clip.normal)
  }
  scene.grid?.actor.setVisibility(grid)
  scene.window.render()
}

function isFlow(item) {
  return item.kind === 'arrows' || item.kind === 'streamlines'
}

export const Viewport = forwardRef(function Viewport(
  { records, bounds, caseId, options, markers, interaction, onPick, onCamera, onFailure, onFlowRendered, resetToken }, ref,
) {
  const host = useRef(null)
  const scene = useRef(null)
  const current = useRef({})
  current.current = { options, bounds, interaction, onPick, onCamera, onFailure, onFlowRendered }

  useImperativeHandle(ref, () => ({
    orient: (kind, parallel) => {
      if (scene.current) orient(scene.current, kind, current.current.bounds, parallel)
    },
    camera: () => readCamera(scene.current),
    setCamera: state => applyCamera(scene.current, state),
    capture: () => scene.current?.window.captureImages('image/png')[0],
  }), [])

  useEffect(() => {
    const element = host.current
    let view
    try {
      const canvas = document.createElement('canvas')
      if (!globalThis.WebGL2RenderingContext || !canvas.getContext('webgl2')) {
        current.current.onFailure('当前浏览器无法初始化 WebGL 2。')
        return
      }
      view = vtkGenericRenderWindow.newInstance({ background: [.895, .927, .96], listenWindowResize: false })
      view.setContainer(element)
    } catch {
      current.current.onFailure('三维视口初始化失败。')
      return
    }
    const renderer = view.getRenderer()
    const window = view.getRenderWindow()
    const s = {
      view, renderer, window, objects: [], pins: [], lut: vtkLookup.newInstance(),
      picker: vtkCellPicker.newInstance(), clip: vtkPlane.newInstance(), grid: null,
    }
    scene.current = s
    s.picker.setPickFromList(true)
    s.picker.setTolerance(.0009)
    let down
    const clickDown = event => { down = [event.clientX, event.clientY] }
    const clickUp = event => {
      if (!down || event.button !== 0 || !current.current.interaction
        || Math.hypot(event.clientX - down[0], event.clientY - down[1]) > 5) return
      const rect = element.getBoundingClientRect()
      const [width, height] = view.getApiSpecificRenderWindow().getSize()
      s.picker.initializePickList()
      s.objects.filter(({ actor, item }) => actor.getVisibility() && ['surface', 'slice'].includes(item.kind))
        .forEach(({ actor }) => s.picker.addPickList(actor))
      s.picker.pick([(event.clientX - rect.left) * width / rect.width,
        (rect.bottom - event.clientY) * height / rect.height, 0], renderer)
      const hit = s.picker.getActors()[0]
      const match = s.objects.find(({ actor }) => actor === hit)
      if (match) current.current.onPick([...s.picker.getPickPosition()], match.item.part)
    }
    const sub = renderer.getActiveCamera().onModified(() => {
      if (s.ready && !s.syncing && !s.cameraFrame) {
        s.cameraFrame = requestAnimationFrame(() => {
          s.cameraFrame = null
          current.current.onCamera?.(readCamera(s))
        })
      }
    })
    element.addEventListener('pointerdown', clickDown)
    element.addEventListener('pointerup', clickUp)
    const observer = new ResizeObserver(() => view.resize())
    observer.observe(element)
    view.resize()
    return () => {
      sub.unsubscribe()
      if (s.cameraFrame) cancelAnimationFrame(s.cameraFrame)
      observer.disconnect()
      element.removeEventListener('pointerdown', clickDown)
      element.removeEventListener('pointerup', clickUp)
      s.objects.concat(s.pins, s.grid || []).forEach(item => dispose(renderer, item))
      s.lut.delete()
      s.clip.delete()
      s.picker.delete()
      view.delete()
      scene.current = null
    }
  }, [])

  useEffect(() => {
    const s = scene.current
    if (!s) return
    s.objects.forEach(item => dispose(s.renderer, item))
    s.objects = []
    for (const item of records) {
      const reader = vtkXMLPolyDataReader.newInstance()
      try {
        reader.parseAsArrayBuffer(item.buffer)
        const data = reader.getOutputData(0)
        if (data?.getNumberOfPoints()) {
          const entry = { ...actorFor(data, item.color), item }
          if (isFlow(item)) entry.actor.setPickable(false)
          if (item.kind === 'streamlines' && bounds) {
            const span = Math.hypot(...[0, 2, 4].map(i => bounds[i + 1] - bounds[i]))
            entry.source = vtkTubeFilter.newInstance({ radius: span * .0009, numberOfSides: 6 })
            entry.source.setInputData(data)
            entry.mapper.setInputConnection(entry.source.getOutputPort())
          }
          s.objects.push(entry)
          s.renderer.addActor(entry.actor)
        } else data?.delete()
      } catch {
        current.current.onFailure('有一部分网格无法显示。')
      } finally {
        reader.delete()
      }
    }
    current.current.onFlowRendered?.(s.objects.some(({ item }) => isFlow(item)))
    setStyle(s, current.current.options)
    if (bounds && s.objects.length && (s.caseId !== caseId || s.resetToken !== resetToken)) {
      s.grid && dispose(s.renderer, s.grid)
      s.grid = gridFor(bounds)
      s.renderer.addActor(s.grid.actor)
      s.grid.actor.setVisibility(current.current.options.grid)
      s.caseId = caseId
      s.resetToken = resetToken
      s.ready = false
      orient(s, 'iso', bounds, current.current.options.parallel, resetToken !== 'comparison')
      s.ready = true
    }
  }, [records, bounds, caseId, resetToken])

  useEffect(() => {
    if (!scene.current) return
    const s = scene.current
    s.renderer.getActiveCamera().setParallelProjection(options.parallel)
    setStyle(s, options)
  }, [options])

  useEffect(() => {
    const s = scene.current
    if (!s) return
    s.pins.forEach(item => dispose(s.renderer, item))
    s.pins = []
    const span = bounds ? Math.max(...[0, 2, 4].map(i => bounds[i + 1] - bounds[i])) : 1
    function attach(entry) {
      entry.actor.setPickable(false)
      s.pins.push(entry)
      s.renderer.addActor(entry.actor)
    }
    markers.points.forEach(point => {
      const source = vtkSphereSource.newInstance({ center: point, radius: span * .0105, thetaResolution: 13, phiResolution: 10 })
      const mapper = vtkMapper.newInstance()
      mapper.setInputConnection(source.getOutputPort())
      const actor = vtkActor.newInstance()
      actor.setMapper(mapper)
      actor.getProperty().setColor(...rgb('#ffd590'))
      attach({ actor, mapper, source })
    })
    if (markers.measure.length === 2) {
      const line = actorFor(drawLines([markers.measure]), '#ffce7a')
      line.actor.getProperty().setLineWidth(3)
      attach(line)
    }
    s.window.render()
  }, [markers, bounds])

  return <div className={`vtk-host ${interaction ? 'picking' : ''}`} ref={host} aria-label="三维模型视口" />
})

function readCamera(scene) {
  if (!scene?.ready) return null
  const camera = scene.renderer.getActiveCamera()
  return CAMERA_PROPS.map(prop => {
    const value = camera[`get${prop}`]()
    return Array.isArray(value) ? [...value] : value
  })
}

function applyCamera(scene, values) {
  if (!scene?.ready || !values || values.length !== CAMERA_PROPS.length) return
  if (scene.cameraFrame) {
    cancelAnimationFrame(scene.cameraFrame)
    scene.cameraFrame = null
  }
  scene.syncing = true
  const camera = scene.renderer.getActiveCamera()
  CAMERA_PROPS.forEach((prop, i) => {
    const value = values[i]
    if (Array.isArray(value)) camera[`set${prop}`](...value)
    else camera[`set${prop}`](value)
  })
  scene.renderer.resetCameraClippingRange()
  scene.window.render()
  scene.syncing = false
}

<script setup lang="ts">
import { ref, onMounted, watch, defineEmits, nextTick } from 'vue'
import * as Cesium from 'cesium'
import * as THREE from 'three'
import { useSimulationStore } from '@/stores/simulation'
import type { SceneModel, AreaSelection, DISEntity } from '@/types'

const emit = defineEmits(['ready'])
const container = ref<HTMLDivElement | null>(null)
const store = useSimulationStore()
const isMapReady = ref(false)
console.log('[MapViewer] Store ID:', store.storeId)

let viewer: Cesium.Viewer | null = null
let scene: Cesium.Scene | null = null
let threeScene: THREE.Scene | null = null
let threeCamera: THREE.PerspectiveCamera | null = null
let threeRenderer: THREE.WebGLRenderer | null = null
const modelEntities = new Map<string, Cesium.Entity>()
const modelMeshes = new Map<string, THREE.Mesh>()
const areaEntities = new Map<string, Cesium.Entity>()
const disEntityMap = new Map<string, Cesium.Entity>()
const routeEntities = new Map<string, Cesium.Entity>()
const trackPointEntities = ref<Cesium.Entity[]>([])
let currentTrackLine: Cesium.Entity | null = null

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function isPlatformFile(fileNode: { type: string; path?: string }): boolean {
  if (fileNode.type !== 'file' || !fileNode.path) return false
  return fileNode.path.startsWith('platform/')
}

function parsePositionLine(line: string): { lng: number; lat: number; alt: number } | null {
  const withDirection = line.match(
    /position\s+([+-]?\d+(?:\.\d+)?)([ns])\s+([+-]?\d+(?:\.\d+)?)([ew])(?:\s+altitude\s+([+-]?\d+(?:\.\d+)?))?/i,
  )
  if (withDirection) {
    const latValue = parseFloat(withDirection[1])
    const latDir = withDirection[2].toLowerCase()
    const lngValue = parseFloat(withDirection[3])
    const lngDir = withDirection[4].toLowerCase()
    const alt = withDirection[5] ? parseFloat(withDirection[5]) : 0
    const lat = latDir === 's' ? -Math.abs(latValue) : Math.abs(latValue)
    const lng = lngDir === 'w' ? -Math.abs(lngValue) : Math.abs(lngValue)
    return { lng, lat, alt }
  }

  const signedDegree = line.match(
    /position\s+([+-]?\d+(?:\.\d+)?)\s+([+-]?\d+(?:\.\d+)?)(?:\s+altitude\s+([+-]?\d+(?:\.\d+)?))?/i,
  )
  if (signedDegree) {
    const lat = parseFloat(signedDegree[1])
    const lng = parseFloat(signedDegree[2])
    const alt = signedDegree[3] ? parseFloat(signedDegree[3]) : 0
    return { lng, lat, alt }
  }

  return null
}

function parsePlatformPositionFromCode(code: string): { lng: number; lat: number } | null {
  const positionLine = code.match(/position[^\r\n]*/i)
  if (!positionLine) return null
  const parsed = parsePositionLine(positionLine[0])
  if (!parsed) return null
  return { lng: parsed.lng, lat: parsed.lat }
}

function parseAllRoutesFromCode(code: string): { lng: number; lat: number; alt: number }[][] {
  const routes: { lng: number; lat: number; alt: number }[][] = []
  const routeRegex = /route\s*\r?\n([\s\S]*?)end_route/gi
  let routeMatch: RegExpExecArray | null
  while ((routeMatch = routeRegex.exec(code)) !== null) {
    const points: { lng: number; lat: number; alt: number }[] = []
    const routeContent = routeMatch[1]
    const lines = routeContent.split(/\r?\n/)
    for (const line of lines) {
      const parsed = parsePositionLine(line)
      if (!parsed) continue
      points.push(parsed)
    }
    if (points.length >= 2) {
      routes.push(points)
    }
  }
  return routes
}

function getTrackTargetPlatformFile(selected: { name: string; lng: number; lat: number }) {
  const allFiles = store.getAllFiles()
  const platformFiles = allFiles.filter((f) => isPlatformFile(f) && !!f.code)
  if (platformFiles.length === 0) return null

  const platformNameRegex = new RegExp(`\\bplatform\\s+${escapeRegExp(selected.name)}\\b`, 'i')
  const exactByPlatformName = platformFiles.find((f) => f.code && platformNameRegex.test(f.code))
  if (exactByPlatformName) return exactByPlatformName

  const exactByFileName = platformFiles.find((f) => f.name.includes(selected.name))
  if (exactByFileName) return exactByFileName

  let nearest: (typeof platformFiles)[number] | null = null
  let nearestDistance = Number.POSITIVE_INFINITY
  for (const fileNode of platformFiles) {
    if (!fileNode.code) continue
    const pos = parsePlatformPositionFromCode(fileNode.code)
    if (!pos) continue
    const dLng = pos.lng - selected.lng
    const dLat = pos.lat - selected.lat
    const distance = dLng * dLng + dLat * dLat
    if (distance < nearestDistance) {
      nearestDistance = distance
      nearest = fileNode
    }
  }
  return nearest || platformFiles[0]
}

function renderTrackPlanningPreview(viewerRef: Cesium.Viewer) {
  for (const entity of trackPointEntities.value) {
    viewerRef.entities.remove(entity)
  }
  trackPointEntities.value = []

  if (currentTrackLine) {
    viewerRef.entities.remove(currentTrackLine)
    currentTrackLine = null
  }

  if (store.currentTrackPoints.length === 0) return

  for (const point of store.currentTrackPoints) {
    const pointEntity = viewerRef.entities.add({
      position: Cesium.Cartesian3.fromDegrees(point.lng, point.lat, point.alt),
      point: {
        pixelSize: 8,
        color: Cesium.Color.YELLOW,
        outlineColor: Cesium.Color.BLACK,
        outlineWidth: 1,
      },
    })
    trackPointEntities.value.push(pointEntity)
  }

  if (store.currentTrackPoints.length < 2) return
  const positions = store.currentTrackPoints.map((point) =>
    Cesium.Cartesian3.fromDegrees(point.lng, point.lat, point.alt),
  )
  currentTrackLine = viewerRef.entities.add({
    polyline: {
      positions,
      width: 3,
      material: Cesium.Color.YELLOW,
    },
  })
}

function renderRouteByFileId(fileId: string) {
  if (!viewer) return
  const viewerRef = viewer
  const allFiles = store.getAllFiles()
  const fileNode = allFiles.find((f) => f.id === fileId)
  if (!fileNode?.code) return

  for (const [key, entity] of routeEntities.entries()) {
    if (!key.startsWith(`${fileId}::`)) continue
    viewerRef.entities.remove(entity)
    routeEntities.delete(key)
  }

  const routes = parseAllRoutesFromCode(fileNode.code)
  routes.forEach((routePoints, index) => {
    const positions = routePoints.map((p) => Cesium.Cartesian3.fromDegrees(p.lng, p.lat, p.alt))
    const key = `${fileId}::${index}`
    routeEntities.set(
      key,
      viewerRef.entities.add({
        polyline: {
          positions,
          width: 4,
          material: Cesium.Color.CYAN,
        },
      }),
    )
  })
}

function renderPersistedRoutes() {
  if (!viewer) return
  const allFiles = store.getAllFiles()
  const routeKeys = new Set<string>()

  for (const fileNode of allFiles) {
    if (!fileNode.code) continue
    const routes = parseAllRoutesFromCode(fileNode.code)
    if (routes.length === 0) continue
    routes.forEach((_, index) => routeKeys.add(`${fileNode.id}::${index}`))
    renderRouteByFileId(fileNode.id)
  }

  for (const [key, entity] of routeEntities.entries()) {
    if (routeKeys.has(key)) continue
    viewer.entities.remove(entity)
    routeEntities.delete(key)
  }
}

const cesiumToken = import.meta.env.VITE_CESIUM_TOKEN || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJqdGkiOiJmNGQzNTM3OS02M2YwLTQyYmItOTNlNi0wNGZlZWM3NjY4ZjUiLCJpZCI6NDAxMTcxLCJpYXQiOjE3NzMxMjUwODh9.vBadIOe7lx0HQ1caNTJ4WDyI5qGWvuctNPfxQ0eqGAQ'
Cesium.Ion.defaultAccessToken = cesiumToken

onMounted(async () => {
  if (!container.value) return

  viewer = new Cesium.Viewer(container.value, {
    terrainProvider: await Cesium.createWorldTerrainAsync(),
    baseLayerPicker: false,
    geocoder: false,
    homeButton: false,
    sceneModePicker: true,
    navigationHelpButton: true,
    animation: false,
    timeline: false,
    fullscreenButton: false,
    vrButton: false,
    infoBox: false,
    selectionIndicator: false,
    navigationInstructionsInitiallyVisible: false
  })

  scene = viewer.scene
  scene.camera.setView({
    destination: Cesium.Cartesian3.fromDegrees(116.4, 39.9, 50000)
  })

  initThreeLayer()
  setupDragDrop()
  setupClickHandler()
  setupZoomControls()
  setupAreaSelection()
  setupTrackPlan()
  isMapReady.value = true
  emit('ready')
})

function initThreeLayer() {
  if (!scene || !viewer || !container.value) return

  threeScene = new THREE.Scene()
  threeCamera = new THREE.PerspectiveCamera(60, container.value.clientWidth / container.value.clientHeight, 0.1, 1000000)
  
  const threeCanvas = document.createElement('canvas')
  threeCanvas.style.position = 'absolute'
  threeCanvas.style.top = '0'
  threeCanvas.style.left = '0'
  threeCanvas.style.width = '100%'
  threeCanvas.style.height = '100%'
  threeCanvas.style.pointerEvents = 'none'
  container.value.appendChild(threeCanvas)
  
  threeRenderer = new THREE.WebGLRenderer({
    canvas: threeCanvas,
    alpha: true,
    antialias: true
  })
  threeRenderer.setClearColor(0x000000, 0)
  threeRenderer.setSize(container.value.clientWidth, container.value.clientHeight)

  const ambientLight = new THREE.AmbientLight(0xffffff, 0.6)
  threeScene.add(ambientLight)

  const directionalLight = new THREE.DirectionalLight(0xffffff, 0.8)
  directionalLight.position.set(100, 100, 50)
  threeScene.add(directionalLight)

  const callback = () => {
    updateThreeCamera()
    renderThree()
  }
  ;(scene.postUpdate as any).addEventListener(callback)
  viewer.clock.onTick.addEventListener(callback)
}

function updateThreeCamera() {
  if (!scene || !threeCamera) return
  
  const camera = scene.camera
  const position = camera.position
  const direction = camera.direction
  const up = camera.up
  
  threeCamera.position.set(position.x, position.y, position.z)
  threeCamera.lookAt(
    position.x + direction.x * 1000,
    position.y + direction.y * 1000,
    position.z + direction.z * 1000
  )
  threeCamera.up.set(up.x, up.y, up.z)
  threeCamera.updateProjectionMatrix()
}

function renderThree() {
  if (!threeRenderer || !threeScene || !threeCamera) return
  threeRenderer.resetState()
  threeRenderer.render(threeScene, threeCamera)
}

function setupAreaSelection() {
  if (!container.value || !viewer || !scene) return

  let areaPoints: { lng: number; lat: number }[] = []
  let areaPointEntities: Cesium.Entity[] = []
  let areaPolygonEntity: Cesium.Entity | null = null

  container.value.addEventListener('contextmenu', (e: MouseEvent) => {
    e.preventDefault()
    
    if (store.toolMode !== 'areaSelect') return

    const rect = container.value!.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top

    const cartesian = scene!.pickPosition(new Cesium.Cartesian2(x, y))
    let position: Cesium.Cartesian3 | undefined = cartesian

    if (!position) {
      const ray = viewer!.camera.getPickRay(new Cesium.Cartesian2(x, y))
      if (ray) {
        position = scene!.globe.pick(ray, scene!) ?? undefined
      }
    }

    if (!position) return

    const cartographic = Cesium.Cartographic.fromCartesian(position)
    const lng = Cesium.Math.toDegrees(cartographic.longitude)
    const lat = Cesium.Math.toDegrees(cartographic.latitude)

    areaPoints.push({ lng, lat })

    const pointEntity = viewer!.entities.add({
      position: Cesium.Cartesian3.fromDegrees(lng, lat),
      point: {
        pixelSize: 10,
        color: Cesium.Color.fromCssColorString('#00aaff') || Cesium.Color.CYAN,
        outlineColor: Cesium.Color.WHITE,
        outlineWidth: 2
      }
    })
    areaPointEntities.push(pointEntity)

    if (areaPoints.length > 1) {
      const positions = Cesium.Cartesian3.fromDegreesArray(
        areaPoints.flatMap(p => [p.lng, p.lat])
      )
      
      if (areaPolygonEntity) {
        viewer!.entities.remove(areaPolygonEntity)
      }
      
      areaPolygonEntity = viewer!.entities.add({
        polygon: {
          hierarchy: new Cesium.PolygonHierarchy(positions),
          material: Cesium.Color.fromCssColorString('rgba(0, 170, 255, 0.3)'),
          outline: true,
          outlineColor: Cesium.Color.fromCssColorString('#00aaff'),
          outlineWidth: 2
        }
      })
    }
  })

  watch(() => store.toolMode, (mode) => {
    if (mode !== 'areaSelect') {
      if (areaPoints.length >= 3) {
        const area: AreaSelection = {
          id: `area_${Date.now()}`,
          name: `区域${store.areaSelections.length + 1}`,
          points: areaPoints,
          color: 'rgba(0, 170, 255, 0.3)'
        }
        store.addAreaSelection(area)
      }
      
      areaPointEntities.forEach(entity => viewer?.entities.remove(entity))
      areaPointEntities = []
      if (areaPolygonEntity) {
        viewer?.entities.remove(areaPolygonEntity)
        areaPolygonEntity = null
      }
      areaPoints = []
    }
  })
}

function setupTrackPlan() {
  if (!container.value || !scene || !viewer) return
  
  const handler = new Cesium.ScreenSpaceEventHandler(scene.canvas)

  // Right click: append waypoint and persist route. Stay in planning mode for continuous edits.
  handler.setInputAction((click: any) => {
    if (store.toolMode !== 'trackPlan') return
    if (!viewer || !store.selectedModel) return

    const sceneRef = scene!
    const viewerRef = viewer!
    let cartesian = sceneRef.pickPosition(click.position)
    if (!cartesian) {
      const ellipsoidPos = viewerRef.camera.pickEllipsoid(click.position)
      if (ellipsoidPos) {
        cartesian = ellipsoidPos
      }
    }
    if (!cartesian) return

    const cartographic = Cesium.Cartographic.fromCartesian(cartesian)
    const targetLng = Cesium.Math.toDegrees(cartographic.longitude)
    const targetLat = Cesium.Math.toDegrees(cartographic.latitude)
    const targetAlt = cartographic.height

    const selected = store.selectedModel
    const targetPlatformFile = getTrackTargetPlatformFile(selected)
    if (!targetPlatformFile) {
      alert('未找到平台文件，无法保存航迹')
      return
    }

    const sameTarget = store.currentTrackModelId === targetPlatformFile.id
    if (!sameTarget) {
      store.clearTrackPoints()
      store.finalizeTrack(targetPlatformFile.id)
    }

    // First waypoint is always the selected model's current location.
    if (store.currentTrackPoints.length === 0) {
      store.addTrackPoint(selected.lng, selected.lat, selected.alt || 0)
    }
    store.addTrackPoint(targetLng, targetLat, targetAlt)
    renderTrackPlanningPreview(viewerRef)

    if (!store.currentTrackModelId) {
      alert('未找到平台文件，无法保存航迹')
      return
    }

    store.syncRouteToFile(store.currentTrackModelId)
    renderRouteByFileId(store.currentTrackModelId)
    store.savedRouteFileId = null
    store.savedRouteFileId = store.currentTrackModelId
  }, Cesium.ScreenSpaceEventType.RIGHT_CLICK)
  
  // Watch for mode change to cleanup
  watch(() => store.toolMode, (mode) => {
    if (mode !== 'trackPlan') {
      // Cleanup
      if (!viewer) return
      const viewerRef = viewer
      for (const entity of trackPointEntities.value) {
        viewerRef.entities.remove(entity)
      }
      trackPointEntities.value = []
      if (currentTrackLine) {
        viewerRef.entities.remove(currentTrackLine)
        currentTrackLine = null
      }
    }
  })
}

function setupDragDrop() {
  if (!container.value) return

  container.value.addEventListener('dragover', (e) => {
    e.preventDefault()
    e.dataTransfer!.dropEffect = 'copy'
  })

  container.value.addEventListener('drop', (e) => {
    e.preventDefault()
    const modelType = e.dataTransfer?.getData('modelType')
    const modelName = e.dataTransfer?.getData('modelName')
    const targetFolder = e.dataTransfer?.getData('targetFolder') || 'equipment'
    console.log('[setupDragDrop] targetFolder from dataTransfer:', JSON.stringify(e.dataTransfer?.getData('targetFolder')), '→ used:', targetFolder)
    const modelIcon = e.dataTransfer?.getData('modelIcon') || '📦'
    
    if (!modelType || !viewer || !scene) return

    const canvas = scene.canvas
    const rect = canvas.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    const cartesian = new Cesium.Cartesian2(x, y)

    const position = scene.pickPosition(cartesian)
    if (position) {
      createModelInstance(modelType, modelName || modelType, targetFolder, position, modelIcon)
    } else {
      const ray = viewer.camera.getPickRay(cartesian)
      if (ray) {
        const cartesian2 = scene.globe.pick(ray, scene)
        if (cartesian2) {
          createModelInstance(modelType, modelName || modelType, targetFolder, cartesian2, modelIcon)
        }
      }
    }
  })
}

function setupZoomControls() {
  if (!viewer || !container.value) return

  const zoomContainer = document.createElement('div')
  zoomContainer.className = 'zoom-controls'
  zoomContainer.style.position = 'absolute'
  zoomContainer.style.top = '20px'
  zoomContainer.style.right = '20px'
  zoomContainer.style.zIndex = '1000'
  container.value.appendChild(zoomContainer)

  const buttonStyle = 'width: 36px; height: 36px; background: rgba(0, 0, 0, 0.5); border: 1px solid rgba(255, 255, 255, 0.3); border-radius: 4px; color: white; cursor: pointer; font-size: 18px; display: flex; align-items: center; justify-content: center; margin-bottom: 8px; transition: background 0.2s;'

  const zoomInButton = document.createElement('button')
  zoomInButton.innerHTML = '+'
  zoomInButton.style.cssText = buttonStyle
  zoomInButton.title = '放大'
  zoomInButton.addEventListener('click', () => {
    if (viewer) {
      viewer.camera.zoomIn()
    }
  })
  zoomContainer.appendChild(zoomInButton)

  const zoomOutButton = document.createElement('button')
  zoomOutButton.innerHTML = '−'
  zoomOutButton.style.cssText = buttonStyle
  zoomOutButton.title = '缩小'
  zoomOutButton.addEventListener('click', () => {
    if (viewer) {
      viewer.camera.zoomOut()
    }
  })
  zoomContainer.appendChild(zoomOutButton)

  const resetButton = document.createElement('button')
  resetButton.innerHTML = '⟲'
  resetButton.style.cssText = buttonStyle
  resetButton.title = '重置视图'
  resetButton.addEventListener('click', () => {
    if (viewer) {
      viewer.camera.setView({
        destination: Cesium.Cartesian3.fromDegrees(116.4, 39.9, 50000)
      })
    }
  })
  zoomContainer.appendChild(resetButton)
}

function createModelInstance(type: string, name: string, targetFolder: string, position: Cesium.Cartesian3, icon: string = '📦') {
  const cartographic = Cesium.Cartographic.fromCartesian(position)
  const lng = Cesium.Math.toDegrees(cartographic.longitude)
  const lat = Cesium.Math.toDegrees(cartographic.latitude)
  const alt = cartographic.height

  const id = `${type}_${Date.now()}`
  const modelName = `${name}_${store.sceneModels.length + 1}`
  const model: SceneModel = {
    id,
    name: modelName,
    type,
    lng,
    lat,
    alt: alt || 0,
    icon
  }

  store.addModel(model)
  store.addModelWithFile(type, name, targetFolder, lng, lat, alt || 0)
  addModelToScene(model)
}

function addModelToScene(model: SceneModel) {
  if (!viewer || !scene || !threeScene) return

  const colorMap: Record<string, number> = {
    red: 0xff0000,
    green: 0x00ff00,
    blue: 0x0000ff,
    yellow: 0xffff00,
    white: 0xffffff
  }

  const color = model.color ? (colorMap[model.color] || 0xffffff) : 0xffffff

  let geometry: THREE.BufferGeometry
  switch (model.type) {
    case 'aircraft':
      geometry = new THREE.ConeGeometry(50, 150, 8)
      geometry.rotateX(Math.PI / 2)
      break
    case 'vehicle':
      geometry = new THREE.BoxGeometry(80, 40, 40)
      break
    case 'building':
      geometry = new THREE.BoxGeometry(100, 100, 200)
      break
    default:
      geometry = new THREE.SphereGeometry(50)
  }

  const material = new THREE.MeshPhongMaterial({ color })
  const mesh = new THREE.Mesh(geometry, material)
  
  const position = Cesium.Cartesian3.fromDegrees(model.lng, model.lat, model.alt)
  mesh.position.set(position.x, position.y, position.z)
  
  mesh.userData = { modelId: model.id }
  threeScene!.add(mesh)
  modelMeshes.set(model.id, mesh)

  const entity = viewer.entities.add({
    id: model.id,
    position: Cesium.Cartesian3.fromDegrees(model.lng, model.lat, model.alt),
    point: {
      pixelSize: 10,
      color: Cesium.Color.fromCssColorString('#00ff00') || Cesium.Color.GREEN
    },
    label: {
      text: `${model.icon || '📦'} ${model.name}`,
      font: '14px sans-serif',
      fillColor: Cesium.Color.WHITE,
      verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
      pixelOffset: new Cesium.Cartesian2(0, -20),
      showBackground: true,
      backgroundColor: new Cesium.Color(0, 0, 0, 0.6),
      backgroundPadding: new Cesium.Cartesian2(6, 4),
      distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 1e10)
    }
  })
  modelEntities.set(model.id, entity)
  // Force Cesium to re-render immediately
  if (scene) scene.requestRender()
}

function setupClickHandler() {
  if (!viewer) return

  viewer.selectedEntityChanged.addEventListener((entity) => {
    if (entity) {
      store.selectModel(entity.id as string)
    } else {
      store.selectModel(null)
    }
  })
}

function renderAreas() {
  if (!viewer) return
  
  areaEntities.forEach((entity) => {
    viewer!.entities.remove(entity)
  })
  areaEntities.clear()
  
  for (const area of store.areaSelections) {
    if (area.points && area.points.length >= 3) {
      const positions = Cesium.Cartesian3.fromDegreesArray(
        area.points.flatMap(p => [p.lng, p.lat])
      )
      const entity = viewer.entities.add({
        polygon: {
          hierarchy: new Cesium.PolygonHierarchy(positions),
          material: Cesium.Color.fromCssColorString(area.color || 'rgba(0, 170, 255, 0.3)'),
          outline: true,
          outlineColor: Cesium.Color.fromCssColorString('#00aaff'),
          outlineWidth: 2
        }
      })
      areaEntities.set(area.id, entity)
    } else if (area.west !== undefined) {
      const entity = viewer.entities.add({
        rectangle: {
          coordinates: Cesium.Rectangle.fromDegrees(area.west, area.south, area.east, area.north),
          material: Cesium.Color.fromCssColorString(area.color || 'rgba(0, 170, 255, 0.3)'),
          outline: true,
          outlineColor: Cesium.Color.fromCssColorString('#00aaff'),
          outlineWidth: 2
        }
      })
      areaEntities.set(area.id, entity)
    }
  }
}



function updateModelPosition(modelId: string, lng: number, lat: number, alt: number) {
  const mesh = modelMeshes.get(modelId)
  if (mesh) {
    const position = Cesium.Cartesian3.fromDegrees(lng, lat, alt)
    mesh.position.set(position.x, position.y, position.z)
  }
  
  const entity = modelEntities.get(modelId)
  if (entity) {
    (entity as any).position = Cesium.Cartesian3.fromDegrees(lng, lat, alt)
  }
  
  store.updateModel(modelId, { lng, lat, alt })
}

watch(() => store.sceneModels, (models) => {
  if (!threeScene || !viewer) return
  
  const currentIds = new Set(models.map(m => m.id))
  const existingIds = new Set(modelEntities.keys())
  
  for (const model of models) {
    if (!existingIds.has(model.id)) {
      addModelToScene(model)
    } else {
      const mesh = modelMeshes.get(model.id)
      if (mesh) {
        const position = Cesium.Cartesian3.fromDegrees(model.lng, model.lat, model.alt)
        mesh.position.set(position.x, position.y, position.z)
      }
      const entity = modelEntities.get(model.id)
      if (entity && entity.position) {
        (entity.position as any) = Cesium.Cartesian3.fromDegrees(model.lng, model.lat, model.alt)
      }
    }
  }
  
  modelEntities.forEach((entity, id) => {
    if (!currentIds.has(id)) {
      const mesh = modelMeshes.get(id)
      if (mesh && threeScene) {
        threeScene.remove(mesh)
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
      }
      modelMeshes.delete(id)
      viewer!.entities.remove(entity)
      modelEntities.delete(id)
    }
  })
}, { deep: true, immediate: true })

watch(() => store.selectedModel, (model) => {
  if (!model || !threeScene) return
  
  threeScene.children.forEach(child => {
    if (child instanceof THREE.Mesh) {
      const mat = child.material as THREE.MeshPhongMaterial
      if (child.userData.modelId === model.id) {
        mat.color.setHex(0xffff00)
        mat.emissive.setHex(0x444400)
      } else {
        mat.color.setHex(0xffffff)
        mat.emissive.setHex(0x000000)
      }
    }
  })
})

watch(() => store.areaSelections, () => {
  renderAreas()
}, { deep: true })



watch(() => store.areaSelections, () => {
  renderAreas()
}, { deep: true })

// 当地图准备好后，渲染初始数据
watch(isMapReady, (ready) => {
  console.log('[MapViewer] isMapReady watch triggered, ready:', ready)
  if (!ready) return
  
  // 使用 setTimeout 确保数据已经恢复（因为 restoreFromConfig 是异步的）
  setTimeout(() => {
    // 渲染所有初始数据
    if (store.sceneModels.length > 0) {
      // 强制触发sceneModels watch
      const models = store.sceneModels
      store.sceneModels = []
      nextTick(() => {
        store.sceneModels = models
      })
    }
    if (store.areaSelections.length > 0) {
      renderAreas()
    }
    renderPersistedRoutes()
  }, 100)
}, { immediate: true })

watch(() => store.savedRouteFileId, (fileId) => {
  if (!fileId) return
  renderRouteByFileId(fileId)
})

watch(
  () => store.allCode,
  () => {
    if (!isMapReady.value || !viewer) return
    renderPersistedRoutes()
  },
)



// ==================== DIS 实体渲染 ====================

function getForceColor(forceId: number): string {
  switch (forceId) {
    case 1: return '#4488ff'  // Blue - 友方
    case 2: return '#ff4444'  // Red - 敌方
    case 3: return '#ffffff'  // White - 中立
    default: return '#888888' // Unknown
  }
}

function getForceName(forceId: number): string {
  switch (forceId) {
    case 1: return 'Blue'
    case 2: return 'Red'
    case 3: return 'White'
    default: return 'Unknown'
  }
}

function renderDISEntities(entities: DISEntity[]) {
  if (!viewer) return

  const currentEntityIds = new Set(entities.map(e => e.entityId))

  // 移除不再存在的实体
  disEntityMap.forEach((entity, entityId) => {
    if (!currentEntityIds.has(entityId)) {
      viewer!.entities.remove(entity)
      disEntityMap.delete(entityId)
    }
  })

  // 添加或更新实体
  for (const dis of entities) {
    if (dis.entityState !== 0) continue // 只显示 Active 实体

    const position = Cesium.Cartesian3.fromDegrees(dis.longitude, dis.latitude, dis.altitude)
    const color = Cesium.Color.fromCssColorString(getForceColor(dis.forceId))

    const existing = disEntityMap.get(dis.entityId)
    if (existing) {
      // 更新位置
      ;(existing as any).position = position
    } else {
      // 创建新实体
      const entity = viewer.entities.add({
        id: `dis_${dis.entityId}`,
        position,
        point: {
          pixelSize: 12,
          color,
          outlineColor: Cesium.Color.WHITE,
          outlineWidth: 1
        },
        label: {
          text: `${dis.entityId}\n[${getForceName(dis.forceId)}]`,
          font: '11px sans-serif',
          fillColor: Cesium.Color.WHITE,
          outlineColor: Cesium.Color.BLACK,
          outlineWidth: 2,
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
          pixelOffset: new Cesium.Cartesian2(0, -16),
          showBackground: true,
          backgroundColor: Cesium.Color.fromCssColorString('rgba(0,0,0,0.6)')
        }
      })
      disEntityMap.set(dis.entityId, entity)
    }
  }
}

watch(() => store.disEntities, (entities) => {
  renderDISEntities(entities)
}, { deep: true })

defineExpose({ updateModelPosition })
</script>

<template>
  <div ref="container" class="map-viewer">
    <div class="mode-hint" v-if="store.toolMode === 'areaSelect' || store.toolMode === 'trackPlan'">
      <span v-if="store.toolMode === 'areaSelect'">📐 左键绘制区域，右键完成</span>
      <span v-if="store.toolMode === 'trackPlan'">📍 连续右键可追加航点；再次点击“航迹规划”结束</span>
    </div>
  </div>
</template>

<style scoped>
.map-viewer {
  width: 100%;
  height: 100%;
  position: relative;
}

.zoom-controls button {
  width: 36px;
  height: 36px;
  background: rgba(0, 0, 0, 0.5);
  border: 1px solid rgba(255, 255, 255, 0.3);
  border-radius: 4px;
  color: white;
  cursor: pointer;
  font-size: 18px;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 8px;
  transition: background 0.2s;
}

.zoom-controls button:hover {
  background: rgba(0, 0, 0, 0.7);
}

.zoom-controls button:active {
  background: rgba(0, 0, 0, 0.9);
}

.mode-hint {
  position: absolute;
  top: 60px;
  left: 50%;
  transform: translateX(-50%);
  padding: 8px 16px;
  background: rgba(0, 0, 0, 0.7);
  color: #fff;
  border-radius: 4px;
  font-size: 14px;
  z-index: 100;
}
</style>

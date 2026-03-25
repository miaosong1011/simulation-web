<script setup lang="ts">
import { ref, onMounted, onUnmounted, computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import * as Cesium from 'cesium'
import SockJS from 'sockjs-client'
import { Client } from '@stomp/stompjs'
import { simulationApi, scenarioApi, SOCKJS_URL } from '@/api/client'
import type { Simulation, DISEntity, Scenario } from '@/types'
import type { SceneModel, AreaSelection } from '@/types'

const route = useRoute()
const router = useRouter()

// Data
const simulation = ref<Simulation | null>(null)
const scenario = ref<Scenario | null>(null)
const disEntities = ref<DISEntity[]>([])
const selectedEntity = ref<DISEntity | null>(null)
const loading = ref(true)
const error = ref('')

// Simulation control state
const isRunning = ref(false)
const isPaused = ref(false)
const progress = ref(0)
const speed = ref(1)

// WebSocket (STOMP)
const isConnected = ref(false)

// Cesium viewer
let viewer: Cesium.Viewer | null = null
const entityPositions = new Map<string, Cesium.Entity>()
const pendingDisSamples = new Map<string, NormalizedRealtimeEntity[]>()
const disPositionProperties = new Map<string, Cesium.SampledPositionProperty>()
const disSampleCounts = new Map<string, number>()
const disLastSampleMs = new Map<string, number>()
const disOrientationProperties = new Map<string, Cesium.SampledProperty>()
const disOrientationSampleCounts = new Map<string, number>()
const disOrientationLastSampleMs = new Map<string, number>()
const disRenderPositionCallbacks = new Map<string, Cesium.CallbackPositionProperty>()
const disLastQueuedPointByEntity = new Map<string, { latitude: number; longitude: number }>()
const disDebugLastPointByEntity = new Map<string, { latitude: number; longitude: number }>()
const disEntityLastSeenAt = new Map<string, number>()
const disSimTimeAnchors = new Map<string, { baseSimTime: number; baseWallMs: number }>()
const scenarioPositionProperties = new Map<string, Cesium.SampledPositionProperty>()
const scenarioSampleCounts = new Map<string, number>()
const scenarioLastSampleMs = new Map<string, number>()
let disRenderTimerId: number | null = null
let disCleanupTickMs = 0
const DIS_STALE_ENTITY_GRACE_MS = 3000
const DIS_CLEANUP_INTERVAL_MS = 500
const DIS_SHORT_EXTRAPOLATION_MS = 120
const DIS_MAX_SAMPLES_PER_ENTITY_PER_FRAME = 1
const DIS_PROCESS_INTERVAL_MS = 100
const DIS_RENDER_DELAY_MS = 350
const DIS_MIN_SAMPLE_INTERVAL_MS = 100
const DIS_MAX_STALE_SAMPLE_MS = 5000
const DIS_MAX_FUTURE_SAMPLE_MS = 1500
const DIS_PATH_RESOLUTION_SECONDS = 1
const DIS_REALTIME_TRAIL_SECONDS = 60
const routeEntities = ref<Cesium.Entity[]>([])

// Scenario data (loaded from configJson)
const sceneModels = ref<SceneModel[]>([])
const areaSelections = ref<AreaSelection[]>([])
const routeTrajectories = ref<{ lng: number; lat: number; alt: number }[][]>([])

function monotonicNowMs(): number {
  if (typeof performance !== 'undefined' && Number.isFinite(performance.timeOrigin) && Number.isFinite(performance.now())) {
    return performance.timeOrigin + performance.now()
  }
  return Date.now()
}

function normalizeTimestampMs(value: unknown): number | null {
  const parsed = toNumber(value)
  if (parsed === null) return null
  if (parsed > 0 && parsed < 1_000_000_000_000) {
    const secondEpochMs = parsed * 1000
    if (secondEpochMs > 1_500_000_000_000 && secondEpochMs < 4_000_000_000_000) {
      return secondEpochMs
    }
    return null
  }

  if (parsed > 1_500_000_000_000 && parsed < 4_000_000_000_000) {
    return parsed
  }
  return null
}

function resolveSampleTimeMs(
  sourceTimestamp: unknown,
  previousSampleMs: number,
  entityId: string,
  sourceSimTime?: unknown,
  simTimeAnchorStore?: Map<string, { baseSimTime: number; baseWallMs: number }>,
): number {
  const nowMs = monotonicNowMs()
  const normalizedMs = normalizeTimestampMs(sourceTimestamp)

  let candidateMs = normalizedMs ?? nowMs

  const simTime = toNumber(sourceSimTime)
  if (simTime !== null && simTimeAnchorStore) {
    const anchor = simTimeAnchorStore.get(entityId)
    if (!anchor) {
      simTimeAnchorStore.set(entityId, {
        baseSimTime: simTime,
        baseWallMs: candidateMs,
      })
    } else {
      const derivedMs = anchor.baseWallMs + (simTime - anchor.baseSimTime) * 1000
      if (Number.isFinite(derivedMs)) {
        candidateMs = derivedMs
      }
    }
  }

  const minAllowedMs = nowMs - DIS_MAX_STALE_SAMPLE_MS
  const maxAllowedMs = nowMs + DIS_MAX_FUTURE_SAMPLE_MS
  if (candidateMs < minAllowedMs) candidateMs = minAllowedMs
  if (candidateMs > maxAllowedMs) candidateMs = maxAllowedMs

  if (Math.abs(candidateMs - nowMs) > 2000) {
    candidateMs = nowMs
  }

  return Math.max(previousSampleMs + DIS_MIN_SAMPLE_INTERVAL_MS, candidateMs)
}

function createSmoothedPositionProperty(initialPosition: Cesium.Cartesian3): Cesium.SampledPositionProperty {
  const property = new Cesium.SampledPositionProperty()
  property.setInterpolationOptions({
    interpolationDegree: 1,
    interpolationAlgorithm: Cesium.LinearApproximation,
  })
  property.forwardExtrapolationType = Cesium.ExtrapolationType.HOLD
  property.backwardExtrapolationType = Cesium.ExtrapolationType.HOLD
  property.addSample(Cesium.JulianDate.now(), initialPosition)
  return property
}

function createDelayedDisPositionCallback(entityId: string, fallbackPosition: Cesium.Cartesian3): Cesium.CallbackPositionProperty {
  return new Cesium.CallbackPositionProperty((time, result) => {
    const property = disPositionProperties.get(entityId)
    const fallback = Cesium.Cartesian3.clone(fallbackPosition, result)
    if (!property) return fallback
    if (!time) return property.getValue(Cesium.JulianDate.now(), result) ?? fallback

    const delayedTime = Cesium.JulianDate.addSeconds(
      time,
      -DIS_RENDER_DELAY_MS / 1000,
      new Cesium.JulianDate(),
    )
    const delayed = property.getValue(delayedTime, result)
    if (delayed) return delayed

    return property.getValue(time, result) ?? fallback
  }, false)
}

function buildHeadingQuaternion(position: Cesium.Cartesian3, headingDeg: number): Cesium.Quaternion {
  return Cesium.Transforms.headingPitchRollQuaternion(
    position,
    new Cesium.HeadingPitchRoll(Cesium.Math.toRadians(headingDeg), 0, 0),
  )
}

function createSmoothedOrientationProperty(
  initialPosition: Cesium.Cartesian3,
  headingDeg: number,
): Cesium.SampledProperty {
  const property = new Cesium.SampledProperty(Cesium.Quaternion)
  property.setInterpolationOptions({
    interpolationDegree: 1,
    interpolationAlgorithm: Cesium.LinearApproximation,
  })
  property.forwardExtrapolationType = Cesium.ExtrapolationType.HOLD
  property.backwardExtrapolationType = Cesium.ExtrapolationType.HOLD
  property.addSample(Cesium.JulianDate.now(), buildHeadingQuaternion(initialPosition, headingDeg))
  return property
}

function pushSmoothedSample(
  property: Cesium.SampledPositionProperty,
  sampleStore: Map<string, number>,
  sampleCountStore: Map<string, number>,
  entityId: string,
  position: Cesium.Cartesian3,
  options?: {
    sourceTimestamp?: unknown
    sourceSimTime?: unknown
    simTimeAnchorStore?: Map<string, { baseSimTime: number; baseWallMs: number }>
    velocityEcef?: { x: number; y: number; z: number } | null
    shortExtrapolationMs?: number
  },
): Cesium.SampledPositionProperty {
  const prevSampleMs = sampleStore.get(entityId) ?? 0
  const nextSampleMs = resolveSampleTimeMs(
    options?.sourceTimestamp,
    prevSampleMs,
    entityId,
    options?.sourceSimTime,
    options?.simTimeAnchorStore,
  )
  sampleStore.set(entityId, nextSampleMs)

  const nextCount = (sampleCountStore.get(entityId) ?? 0) + 1
  if (nextCount > 120) {
    const resetProperty = createSmoothedPositionProperty(position)
    sampleCountStore.set(entityId, 1)
    sampleStore.set(entityId, nextSampleMs)
    return resetProperty
  }

  property.addSample(Cesium.JulianDate.fromDate(new Date(nextSampleMs)), position)
  let finalCount = nextCount

  const velocity = options?.velocityEcef
  const leadMs = options?.shortExtrapolationMs ?? 0
  if (
    velocity &&
    Number.isFinite(velocity.x) &&
    Number.isFinite(velocity.y) &&
    Number.isFinite(velocity.z) &&
    leadMs > 0
  ) {
    const dtSec = leadMs / 1000
    const predicted = new Cesium.Cartesian3(
      position.x + velocity.x * dtSec,
      position.y + velocity.y * dtSec,
      position.z + velocity.z * dtSec,
    )
    const leadSampleMs = nextSampleMs + leadMs
    property.addSample(Cesium.JulianDate.fromDate(new Date(leadSampleMs)), predicted)
    sampleStore.set(entityId, leadSampleMs)
    finalCount += 1
  }

  sampleCountStore.set(entityId, finalCount)
  return property
}

function getRealtimeKinematic(entity: {
  longitude: number
  latitude: number
  altitude: number
  x: number
  y: number
  z: number
  velocityX?: number
  velocityY?: number
  velocityZ?: number
}): {
  position: Cesium.Cartesian3
  velocityEcef: { x: number; y: number; z: number } | null
} {
  const hasValidEcef = [entity.x, entity.y, entity.z].every((value) => Number.isFinite(value))
  const ecefMagnitude = Math.abs(entity.x) + Math.abs(entity.y) + Math.abs(entity.z)

  const velocityEcef = [entity.velocityX, entity.velocityY, entity.velocityZ].every((value) => Number.isFinite(value))
    ? {
      x: entity.velocityX as number,
      y: entity.velocityY as number,
      z: entity.velocityZ as number,
    }
    : null

  if (hasValidEcef && ecefMagnitude > 1000) {
    return {
      position: new Cesium.Cartesian3(entity.x, entity.y, entity.z),
      velocityEcef,
    }
  }

  return {
    position: Cesium.Cartesian3.fromDegrees(entity.longitude, entity.latitude, entity.altitude || 0),
    velocityEcef: null,
  }
}

function queueDisSample(sample: NormalizedRealtimeEntity) {
  const previous = disLastQueuedPointByEntity.get(sample.entityId)
  if (isSameCoordinatePoint(previous, sample.latitude, sample.longitude)) {
    return
  }
  disLastQueuedPointByEntity.set(sample.entityId, {
    latitude: sample.latitude,
    longitude: sample.longitude,
  })

  const queue = pendingDisSamples.get(sample.entityId)
  if (queue) {
    queue.push(sample)
    if (queue.length > 180) {
      queue.splice(0, queue.length - 180)
    }
    return
  }
  pendingDisSamples.set(sample.entityId, [sample])
}

function pushSmoothedOrientationSample(
  property: Cesium.SampledProperty,
  sampleStore: Map<string, number>,
  sampleCountStore: Map<string, number>,
  entityId: string,
  position: Cesium.Cartesian3,
  headingDeg: number,
  options?: {
    sourceTimestamp?: unknown
    sourceSimTime?: unknown
    simTimeAnchorStore?: Map<string, { baseSimTime: number; baseWallMs: number }>
  },
): Cesium.SampledProperty {
  const prevSampleMs = sampleStore.get(entityId) ?? 0
  const nextSampleMs = resolveSampleTimeMs(
    options?.sourceTimestamp,
    prevSampleMs,
    entityId,
    options?.sourceSimTime,
    options?.simTimeAnchorStore,
  )
  sampleStore.set(entityId, nextSampleMs)

  const nextCount = (sampleCountStore.get(entityId) ?? 0) + 1
  if (nextCount > 120) {
    const resetProperty = createSmoothedOrientationProperty(position, headingDeg)
    sampleCountStore.set(entityId, 1)
    sampleStore.set(entityId, nextSampleMs)
    return resetProperty
  }

  property.addSample(
    Cesium.JulianDate.fromDate(new Date(nextSampleMs)),
    buildHeadingQuaternion(position, headingDeg),
  )
  sampleCountStore.set(entityId, nextCount)
  return property
}

function normalizeEntityAlias(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

function baseEntityAlias(value: unknown): string {
  let token = normalizeEntityAlias(value)
  if (!token) return ''
  if (token.startsWith('afsim_')) {
    token = token.slice('afsim_'.length)
  }
  return token.replace(/_\d+$/, '')
}

function collectEntityAliases(...values: unknown[]): string[] {
  const aliasSet = new Set<string>()
  for (const value of values) {
    const normalized = normalizeEntityAlias(value)
    if (normalized) aliasSet.add(normalized)
    const base = baseEntityAlias(value)
    if (base) aliasSet.add(base)
  }
  return Array.from(aliasSet)
}

function syncScenarioEntityVisibility() {
  if (!viewer) return

  const disAliases = new Set<string>()
  for (const dis of disEntities.value) {
    for (const alias of collectEntityAliases(dis.entityId, (dis as any).name)) {
      disAliases.add(alias)
    }
  }

  for (const model of sceneModels.value) {
    const scenarioEntity = viewer.entities.getById(`scenario_${model.id}`)
    if (!scenarioEntity) continue
    const modelAliases = collectEntityAliases(model.id, model.name)
    const hasDisAlias = modelAliases.some((alias) => disAliases.has(alias))
    scenarioEntity.show = !hasDisAlias
  }
}

// Computed
const statusText = computed(() => {
  if (!simulation.value) return ''
  const map: Record<string, string> = {
    INIT: '待运行',
    RUNNING: '运行中',
    PAUSED: '已暂停',
    STOPPED: '已停止',
    FINISHED: '已完成'
  }
  return map[simulation.value.status] || simulation.value.status
})

const progressPercent = computed(() => {
  if (!simulation.value?.duration || simulation.value.duration === 0) {
    return Math.max(0, Math.min(progress.value, 100))
  }
  return Math.min((progress.value / simulation.value.duration) * 100, 100)
})

// 所有实体（场景模型 + DIS实体）
const allEntities = computed(() => {
  const entities: any[] = []
  const disAliases = new Set<string>()

  for (const e of disEntities.value) {
    for (const alias of collectEntityAliases(e.entityId, (e as any).name)) {
      disAliases.add(alias)
    }
  }

  // 添加场景模型
  for (const m of sceneModels.value) {
    const modelAliases = collectEntityAliases(m.id, m.name)
    const hasDisAlias = modelAliases.some((alias) => disAliases.has(alias))
    if (hasDisAlias) {
      continue
    }

    entities.push({
      entityId: 'scenario_' + m.id,
      name: m.name,
      entityType: m.type,
      forceId: 0,
      forceName: '场景模型',
      latitude: m.lat,
      longitude: m.lng,
      altitude: m.alt || 0,
      color: m.color,
    })
  }
  // 添加DIS实体
  for (const e of disEntities.value) {
    entities.push(e)
  }
  return entities
})

function getEntityDisplayName(ent: DISEntity | any): string {
  if (ent && typeof ent.name === 'string' && ent.name.trim()) {
    return ent.name.trim()
  }

  const candidateAliases = collectEntityAliases(ent?.entityId, ent?.name)
  if (candidateAliases.length > 0) {
    const matchedModel = sceneModels.value.find((model) => {
      const modelAliases = collectEntityAliases(model.id, model.name)
      return modelAliases.some((alias) => candidateAliases.includes(alias))
    })
    if (matchedModel?.name) {
      return matchedModel.name
    }
  }

  return ent?.entityId || '未知实体'
}

// Methods
async function loadData() {
  loading.value = true
  error.value = ''
  
  const simId = Number(route.params.id)
  if (!simId) {
    error.value = '无效的仿真ID'
    loading.value = false
    return
  }

  try {
    const scenarioId = Number(route.params.id)
    if (!scenarioId) {
      error.value = '无效的想定ID'
      loading.value = false
      return
    }

    const scenarioRes = await scenarioApi.get(scenarioId)
    if (scenarioRes.data.success && scenarioRes.data.data) {
      scenario.value = scenarioRes.data.data
      const scenarioData = scenarioRes.data.data
      
      if (scenarioData.configJson) {
        try {
          const config = JSON.parse(scenarioData.configJson)
          sceneModels.value = config.sceneModels || []
          areaSelections.value = config.areaSelections || []
          routeTrajectories.value = parseRoutesFromFiles(config.files || [])
          console.log('[SimulationView] Loaded from configJson:', {
            sceneModels: sceneModels.value.length,
            areaSelections: areaSelections.value.length
          })
        } catch (e) {
          console.warn('[SimulationView] configJson parse failed:', e)
          routeTrajectories.value = []
        }
      } else {
        routeTrajectories.value = []
      }

      if (viewer) {
        renderRoutes()
      }
    } else {
      error.value = '想定不存在'
    }
  } catch (e: any) {
    error.value = e.message || '加载失败'
  } finally {
    loading.value = false
  }
}

function parseAllRoutesFromCode(code: string): { lng: number; lat: number; alt: number }[][] {
  const routes: { lng: number; lat: number; alt: number }[][] = []
  const routeRegex = /route\s*\n([\s\S]*?)end_route/g
  const posRegex = /position\s+([+-]?\d+(?:\.\d+)?)([ns])\s+([+-]?\d+(?:\.\d+)?)([ew])(?:\s+altitude\s+([+-]?\d+(?:\.\d+)?))?/gi
  let routeMatch: RegExpExecArray | null
  while ((routeMatch = routeRegex.exec(code)) !== null) {
    const points: { lng: number; lat: number; alt: number }[] = []
    const routeContent = routeMatch[1]
    let posMatch: RegExpExecArray | null
    while ((posMatch = posRegex.exec(routeContent)) !== null) {
      const latValue = parseFloat(posMatch[1])
      const latDir = posMatch[2].toLowerCase()
      const lngValue = parseFloat(posMatch[3])
      const lngDir = posMatch[4].toLowerCase()
      const alt = posMatch[5] ? parseFloat(posMatch[5]) : 0
      const lat = latDir === 's' ? -Math.abs(latValue) : Math.abs(latValue)
      const lng = lngDir === 'w' ? -Math.abs(lngValue) : Math.abs(lngValue)
      points.push({ lng, lat, alt })
    }
    if (points.length >= 2) {
      routes.push(points)
    }
    posRegex.lastIndex = 0
  }
  return routes
}

function parseRoutesFromFiles(files: Array<{ code?: string }>): { lng: number; lat: number; alt: number }[][] {
  const allRoutes: { lng: number; lat: number; alt: number }[][] = []
  for (const file of files) {
    if (!file.code) continue
    const routes = parseAllRoutesFromCode(file.code)
    if (routes.length > 0) {
      allRoutes.push(...routes)
    }
  }
  return allRoutes
}

function clearRouteEntities() {
  if (!viewer) return
  for (const entity of routeEntities.value) {
    viewer.entities.remove(entity)
  }
  routeEntities.value = []
}

function renderRoutes() {
  if (!viewer) return
  clearRouteEntities()
  for (const routePoints of routeTrajectories.value) {
    const positions = routePoints.map((point) =>
      Cesium.Cartesian3.fromDegrees(point.lng, point.lat, point.alt),
    )
    const routeEntity = viewer.entities.add({
      polyline: {
        positions,
        width: 4,
        material: Cesium.Color.CYAN,
      },
    })
    routeEntities.value.push(routeEntity)
  }
}

function initCesium() {
  const container = document.getElementById('cesium-container')
  if (!container) return

  viewer = new Cesium.Viewer(container, {
    baseLayerPicker: false,
    geocoder: false,
    homeButton: false,
    sceneModePicker: true,
    navigationHelpButton: false,
    animation: false,
    timeline: false,
    fullscreenButton: false,
    vrButton: false,
    infoBox: false, // 禁用infoBox避免camera按钮错误
    selectionIndicator: true,
    terrainProvider: undefined // 禁用terrain避免矩阵错误
  })
  viewer.clock.shouldAnimate = true

  // Set initial view to world (will fly to first model after rendering)
  viewer.camera.setView({
    destination: Cesium.Cartesian3.fromDegrees(116.4, 39.9, 500000)
  })

  // 添加Cesium点击事件监听
  viewer.selectedEntityChanged.addEventListener((entity: any) => {
    if (entity && entity.id) {
      const entityId = entity.id
      // 检查是否是DIS实体
      const disEntity = disEntities.value.find(e => e.entityId === entityId)
      if (disEntity) {
        selectedEntity.value = disEntity
        return
      }
      // 检查是否是场景模型
      const sceneModel = sceneModels.value.find(m => `scenario_${m.id}` === entityId)
      if (sceneModel) {
        // 创建临时实体信息
        selectedEntity.value = {
          entityId: entityId,
          forceId: 0,
          forceName: sceneModel.type || '场景模型',
          entityType: '场景模型',
          latitude: sceneModel.lat,
          longitude: sceneModel.lng,
          altitude: sceneModel.alt || 0,
          x: 0, y: 0, z: 0,
          psi: 0, theta: 0, phi: 0,
          velocityX: 0, velocityY: 0, velocityZ: 0,
          entityState: 0,
          timestamp: Date.now()
        }
      }
    }
  })

  // Add entities to map
  updateEntitiesOnMap()
}

function updateEntitiesOnMap() {
  if (!viewer) return

  const removeExpiredDisEntity = (entityId: string, entity: Cesium.Entity) => {
    viewer!.entities.remove(entity)
    entityPositions.delete(entityId)
    disPositionProperties.delete(entityId)
    disSampleCounts.delete(entityId)
    disLastSampleMs.delete(entityId)
    disOrientationProperties.delete(entityId)
    disOrientationSampleCounts.delete(entityId)
    disOrientationLastSampleMs.delete(entityId)
    disRenderPositionCallbacks.delete(entityId)
    disLastQueuedPointByEntity.delete(entityId)
    disEntityLastSeenAt.delete(entityId)
    disSimTimeAnchors.delete(entityId)
    pendingDisSamples.delete(entityId)
    const idx = disEntities.value.findIndex((item) => item.entityId === entityId)
    if (idx >= 0) {
      disEntities.value.splice(idx, 1)
    }
    if (selectedEntity.value?.entityId === entityId) {
      selectedEntity.value = null
    }
    syncScenarioEntityVisibility()
  }

  if (pendingDisSamples.size === 0) {
    const now = Date.now()
    if (now - disCleanupTickMs < DIS_CLEANUP_INTERVAL_MS) {
      return
    }

    disCleanupTickMs = now
    for (const [entityId, entity] of entityPositions.entries()) {
      const lastSeenAt = disEntityLastSeenAt.get(entityId) ?? 0
      if (now - lastSeenAt <= DIS_STALE_ENTITY_GRACE_MS) continue
      removeExpiredDisEntity(entityId, entity)
    }
    syncScenarioEntityVisibility()
    return
  }

  const now = Date.now()

  for (const [entityId, samples] of pendingDisSamples.entries()) {
    if (!Array.isArray(samples) || samples.length === 0) {
      pendingDisSamples.delete(entityId)
      continue
    }

    const consumeCount = Math.min(samples.length, DIS_MAX_SAMPLES_PER_ENTITY_PER_FRAME)
    const frameSamples = samples.splice(0, consumeCount)
    if (samples.length === 0) {
      pendingDisSamples.delete(entityId)
    }

    let existing = entityPositions.get(entityId)
    let sampled = disPositionProperties.get(entityId)
    let orientation = disOrientationProperties.get(entityId)
    let lastSample: NormalizedRealtimeEntity | null = null

    for (const ent of frameSamples) {
      if (!Number.isFinite(ent.latitude) || !Number.isFinite(ent.longitude)) continue

      lastSample = ent
      disEntityLastSeenAt.set(entityId, now)
      const kinematic = getRealtimeKinematic(ent)

      if (!existing) {
        sampled = createSmoothedPositionProperty(kinematic.position)
        orientation = createSmoothedOrientationProperty(kinematic.position, Number.isFinite(ent.psi) ? ent.psi : 0)
        const delayedPosition = createDelayedDisPositionCallback(entityId, kinematic.position)
        disPositionProperties.set(entityId, sampled)
        disOrientationProperties.set(entityId, orientation)
        disRenderPositionCallbacks.set(entityId, delayedPosition)
        const entity = viewer.entities.add({
          id: entityId,
          position: delayedPosition,
          orientation,
          point: {
            pixelSize: 12,
            color: getForceColor(ent.forceId),
            outlineColor: Cesium.Color.WHITE,
            outlineWidth: 2,
          },
          path: {
            show: true,
            resolution: DIS_PATH_RESOLUTION_SECONDS,
            leadTime: 0,
            trailTime: DIS_REALTIME_TRAIL_SECONDS,
            width: 2,
            material: getForceColor(ent.forceId).withAlpha(0.65),
          },
          label: {
            text: getEntityDisplayName(ent),
            font: '12px sans-serif',
            fillColor: Cesium.Color.WHITE,
            pixelOffset: new Cesium.Cartesian2(0, -15),
            showBackground: true,
            backgroundColor: new Cesium.Color(0, 0, 0, 0.6),
          },
          description: `
            <table>
              <tr><td>阵营:</td><td>${ent.forceName}</td></tr>
              <tr><td>类型:</td><td>${ent.entityType}</td></tr>
              <tr><td>经度:</td><td>${ent.longitude?.toFixed(6)}</td></tr>
              <tr><td>纬度:</td><td>${ent.latitude?.toFixed(6)}</td></tr>
              <tr><td>高度:</td><td>${ent.altitude?.toFixed(1)}m</td></tr>
            </table>
          `,
        })
        entityPositions.set(entityId, entity)
        existing = entity
      }

      const property = sampled ?? createSmoothedPositionProperty(kinematic.position)
      const activeProperty = pushSmoothedSample(
        property,
        disLastSampleMs,
        disSampleCounts,
        entityId,
        kinematic.position,
        {
          sourceTimestamp: ent.timestamp,
          sourceSimTime: ent.simTime,
          simTimeAnchorStore: disSimTimeAnchors,
          velocityEcef: kinematic.velocityEcef,
          shortExtrapolationMs: DIS_SHORT_EXTRAPOLATION_MS,
        },
      )

      sampled = activeProperty
      disPositionProperties.set(entityId, activeProperty)
      const delayedPosition = disRenderPositionCallbacks.get(entityId)
      if (existing && delayedPosition && existing.position !== delayedPosition) {
        existing.position = delayedPosition
      }

      const headingDeg = Number.isFinite(ent.psi) ? ent.psi : 0
      const orientationProperty = orientation ?? createSmoothedOrientationProperty(kinematic.position, headingDeg)
      const activeOrientation = pushSmoothedOrientationSample(
        orientationProperty,
        disOrientationLastSampleMs,
        disOrientationSampleCounts,
        entityId,
        kinematic.position,
        headingDeg,
        {
          sourceTimestamp: ent.timestamp,
          sourceSimTime: ent.simTime,
          simTimeAnchorStore: disSimTimeAnchors,
        },
      )
      orientation = activeOrientation
      disOrientationProperties.set(entityId, activeOrientation)
      if (existing && existing.orientation !== activeOrientation) {
        existing.orientation = activeOrientation
      }
    }

    if (existing && lastSample) {
      if (existing.label) {
        existing.label.text = new Cesium.ConstantProperty(getEntityDisplayName(lastSample))
      }
    }
  }
  if (now - disCleanupTickMs < DIS_CLEANUP_INTERVAL_MS) return

  disCleanupTickMs = now

  for (const [entityId, entity] of entityPositions.entries()) {
    const lastSeenAt = disEntityLastSeenAt.get(entityId) ?? 0
    if (now - lastSeenAt <= DIS_STALE_ENTITY_GRACE_MS) continue
    removeExpiredDisEntity(entityId, entity)
  }

  syncScenarioEntityVisibility()

}

function scheduleDisEntityRender() {
  if (disRenderTimerId !== null) return
  disRenderTimerId = window.setInterval(() => {
    updateEntitiesOnMap()
  }, DIS_PROCESS_INTERVAL_MS)
}

function getForceColor(forceId: number): Cesium.Color {
  switch (forceId) {
    case 1: return Cesium.Color.fromCssColorString('#4fc3f7') // Blue
    case 2: return Cesium.Color.fromCssColorString('#ef5350') // Red
    case 3: return Cesium.Color.fromCssColorString('#81c784') // White
    default: return Cesium.Color.WHITE
  }
}

function getForceColorHex(forceId: number): string {
  switch (forceId) {
    case 1: return '#4fc3f7'
    case 2: return '#ef5350'
    case 3: return '#81c784'
    default: return '#ffffff'
  }
}

// Render scenario models on Cesium
function renderScenarioModels() {
  if (!viewer) return
  scenarioPositionProperties.clear()
  scenarioSampleCounts.clear()
  scenarioLastSampleMs.clear()
  
  for (const model of sceneModels.value) {
    if (model.lng && model.lat) {
      const initialPosition = Cesium.Cartesian3.fromDegrees(model.lng, model.lat, model.alt || 0)
      const sampledPosition = createSmoothedPositionProperty(initialPosition)
      scenarioPositionProperties.set(model.id, sampledPosition)
      viewer!.entities.add({
        id: `scenario_${model.id}`,
        name: model.name,
        position: sampledPosition,
        point: {
          pixelSize: 14,
          color: model.color ? Cesium.Color.fromCssColorString(model.color) : Cesium.Color.YELLOW,
          outlineColor: Cesium.Color.WHITE,
          outlineWidth: 2
        },
        label: {
          text: model.name,
          font: '12px sans-serif',
          fillColor: Cesium.Color.WHITE,
          pixelOffset: new Cesium.Cartesian2(0, -15),
          showBackground: true,
          backgroundColor: new Cesium.Color(0, 0, 0, 0.6)
        },
        description: `
          <table>
            <tr><td>类型:</td><td>${model.type}</td></tr>
            <tr><td>经度:</td><td>${model.lng?.toFixed(6)}</td></tr>
            <tr><td>纬度:</td><td>${model.lat?.toFixed(6)}</td></tr>
            <tr><td>高度:</td><td>${model.alt?.toFixed(1)}m</td></tr>
          </table>
        `
      })
    }
  }
  console.log('[SimulationView] Rendered', sceneModels.value.length, 'scenario models')
  syncScenarioEntityVisibility()
}

// Render area selections on Cesium
function renderAreas() {
  if (!viewer) return
  
  for (const area of areaSelections.value) {
    if (area.points && area.points.length > 0) {
      const positions = area.points.map(p => 
        Cesium.Cartesian3.fromDegrees(p.lng, p.lat, 0)
      )
      // Close the polygon
      positions.push(positions[0])
      
      viewer!.entities.add({
        id: `area_${area.id}`,
        name: area.name,
        polygon: {
          hierarchy: new Cesium.PolygonHierarchy(positions),
          height: 0, // 禁用terrain clamping，避免警告
          material: area.color 
            ? Cesium.Color.fromCssColorString(area.color).withAlpha(0.3)
            : Cesium.Color.BLUE.withAlpha(0.3),
          outline: true,
          outlineColor: area.color 
            ? Cesium.Color.fromCssColorString(area.color)
            : Cesium.Color.BLUE
        }
      })
    } else if (area.west && area.south && area.east && area.north) {
      // Render as rectangle
      viewer!.entities.add({
        id: `area_${area.id}`,
        name: area.name,
        rectangle: {
          coordinates: Cesium.Rectangle.fromDegrees(area.west, area.south, area.east, area.north),
          height: 0, // 禁用terrain clamping，避免警告
          material: area.color 
            ? Cesium.Color.fromCssColorString(area.color).withAlpha(0.3)
            : Cesium.Color.BLUE.withAlpha(0.3),
          outline: true,
          outlineColor: area.color 
            ? Cesium.Color.fromCssColorString(area.color)
            : Cesium.Color.BLUE
        }
      })
    }
  }
  console.log('[SimulationView] Rendered', areaSelections.value.length, 'areas')
  
  // Fly to first model/area location
  if (sceneModels.value.length > 0 && sceneModels.value[0].lng && sceneModels.value[0].lat) {
    viewer!.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(
        sceneModels.value[0].lng, 
        sceneModels.value[0].lat, 
        50000
      )
    })
  } else if (areaSelections.value.length > 0) {
    const area = areaSelections.value[0]
    if (area.west && area.south && area.east && area.north) {
      viewer!.camera.flyTo({
        destination: Cesium.Rectangle.fromDegrees(area.west, area.south, area.east, area.north)
      })
    }
  }
}

function connectWebSocket() {
  // 使用STOMP over SockJS
  const wsUrl = SOCKJS_URL
  console.log('Connecting to STOMP:', wsUrl)
  
  const stompClient = new Client({
    webSocketFactory: () => new SockJS(wsUrl),
    reconnectDelay: 5000,
    heartbeatIncoming: 4000,
    heartbeatOutgoing: 4000,
    onConnect: () => {
      console.log('STOMP connected')
      isConnected.value = true
      
      // 订阅仿真状态主题
      stompClient.subscribe('/topic/simulation/status', (message) => {
        try {
          const safeBody = typeof message.body === 'string' ? message.body.replace(/\u0000/g, '').trim() : ''
          if (!safeBody) return
          const data = JSON.parse(safeBody)
          console.log('Status message:', data)
          handleWsMessage(data)
        } catch (e) {
          console.error('Failed to parse status message:', e)
        }
      })
      
      // 订阅DIS实体主题
      stompClient.subscribe('/topic/dis/entities', (message) => {
        try {
          const safeBody = typeof message.body === 'string' ? message.body.replace(/\u0000/g, '').trim() : ''
          if (!safeBody) return
          const data = JSON.parse(safeBody)
          logDisMessageDebug(data)
          handleDisUpdate(data)
        } catch (e) {
          console.error('Failed to parse entity message:', e)
        }
      })
    },
    onDisconnect: () => {
      console.log('STOMP disconnected')
      isConnected.value = false
    },
    onStompError: (frame) => {
      console.error('STOMP error:', frame.headers['message'])
    }
  })
  
  stompClient.activate()
  ;(window as any).stompClient = stompClient
}

function handleWsMessage(data: any) {
  // Handle both STOMP format and plain format
  const msgType = data.type
  const action = data.action || data.type
  
  // Simulation status updates
  if (msgType === 'simulation_status' || msgType === 'started' || msgType === 'paused' || msgType === 'resumed' || msgType === 'stopped') {
    if (action === 'started') {
      isRunning.value = true
      isPaused.value = false
      if (simulation.value) simulation.value.status = 'RUNNING'
    } else if (action === 'paused') {
      isPaused.value = true
      if (simulation.value) simulation.value.status = 'PAUSED'
    } else if (action === 'resumed') {
      isPaused.value = false
      if (simulation.value) simulation.value.status = 'RUNNING'
    } else if (action === 'stopped') {
      isRunning.value = false
      isPaused.value = false
      progress.value = 0
      if (simulation.value) simulation.value.status = 'STOPPED'
    }
  }
  
  // Progress updates
  if (msgType === 'update') {
    progress.value = data.progress || 0
  }
  
  // Complete
  if (msgType === 'complete') {
    isRunning.value = false
    isPaused.value = false
    progress.value = 100
    if (simulation.value) simulation.value.status = 'FINISHED'
  }
  
  // Entity updates (from /topic/dis/entities)
  if (msgType === 'entities_list' || msgType === 'entity_update') {
    handleDisUpdate(data)
  }
  
  // Error handling
  if (msgType === 'error') {
    console.error('Simulation error:', data.message)
    alert('仿真错误: ' + data.message)
  }
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return null
}

function isSameCoordinatePoint(
  previous: { latitude: number; longitude: number } | undefined,
  latitude: number,
  longitude: number,
): boolean {
  if (!previous) return false
  return Math.abs(previous.latitude - latitude) <= 1e-7
    && Math.abs(previous.longitude - longitude) <= 1e-7
}

function logDisMessageDebug(data: any) {
  const msgType = typeof data?.type === 'string' ? data.type : 'unknown'
  if (msgType === 'entities_list' || msgType === 'entities_snapshot') {
    const list = Array.isArray(data?.data) ? data.data : []
    const first = normalizeDisEntityPayload(list[0], 'list_0')
    if (!first) {
      console.log('[DIS_DEBUG]', {
        type: msgType,
        listCount: list.length,
        entityId: null,
        timestamp: null,
        simTime: null,
        sameAsPrev: false,
      })
      return
    }

    const previous = disDebugLastPointByEntity.get(first.entityId)
    const sameAsPrev = isSameCoordinatePoint(previous, first.latitude, first.longitude)
    disDebugLastPointByEntity.set(first.entityId, {
      latitude: first.latitude,
      longitude: first.longitude,
    })

    console.log('[DIS_DEBUG]', {
      type: msgType,
      listCount: list.length,
      entityId: first.entityId,
      latitude: first.latitude,
      longitude: first.longitude,
      timestamp: first.timestamp,
      simTime: first.simTime ?? null,
      sameAsPrev,
    })
    return
  }

  const single = normalizeDisEntityPayload(data)
  if (!single) {
    console.log('[DIS_DEBUG]', {
      type: msgType,
      listCount: 0,
      entityId: null,
      timestamp: null,
      simTime: null,
      sameAsPrev: false,
    })
    return
  }

  const previous = disDebugLastPointByEntity.get(single.entityId)
  const sameAsPrev = isSameCoordinatePoint(previous, single.latitude, single.longitude)
  disDebugLastPointByEntity.set(single.entityId, {
    latitude: single.latitude,
    longitude: single.longitude,
  })

  console.log('[DIS_DEBUG]', {
    type: msgType,
    listCount: 1,
    entityId: single.entityId,
    latitude: single.latitude,
    longitude: single.longitude,
    timestamp: single.timestamp,
    simTime: single.simTime ?? null,
    sameAsPrev,
  })
}

function toForceId(rawForceId: unknown, rawSide: unknown): number {
  const forceId = toNumber(rawForceId)
  if (forceId !== null) return forceId

  const side = typeof rawSide === 'string' ? rawSide.trim().toLowerCase() : ''
  if (side === 'blue') return 1
  if (side === 'red') return 2
  if (side === 'white') return 3
  return 0
}

type NormalizedRealtimeEntity = DISEntity & {
  platIndex?: number
  name?: string
  simTime?: number
}

function normalizeDisEntityPayload(raw: any, fallbackEntityId?: string): NormalizedRealtimeEntity | null {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const nested = source.data && typeof source.data === 'object' && !Array.isArray(source.data) ? source.data : null
  const merged = nested ? { ...source, ...nested } : source

  const latitudeRaw = toNumber(merged.latitude ?? merged.lat)
  const longitudeRaw = toNumber(merged.longitude ?? merged.lon)
  const xRaw = toNumber(merged.x)
  const yRaw = toNumber(merged.y)
  const zRaw = toNumber(merged.z)

  const hasGeo = latitudeRaw !== null && longitudeRaw !== null
  const hasEcef = xRaw !== null && yRaw !== null && zRaw !== null && (Math.abs(xRaw) + Math.abs(yRaw) + Math.abs(zRaw) > 1000)
  if (!hasGeo && !hasEcef) return null

  let latitude = latitudeRaw ?? 0
  let longitude = longitudeRaw ?? 0
  if (!hasGeo && hasEcef) {
    const cartographic = Cesium.Cartographic.fromCartesian(new Cesium.Cartesian3(xRaw as number, yRaw as number, zRaw as number))
    latitude = Cesium.Math.toDegrees(cartographic.latitude)
    longitude = Cesium.Math.toDegrees(cartographic.longitude)
  }

  const platIndex = toNumber(merged.platIndex)
  const rawEntityId = typeof merged.entityId === 'string' ? merged.entityId.trim() : ''
  const runtimeEntityId = typeof merged.runtimeEntityId === 'string' ? merged.runtimeEntityId.trim() : ''
  const entityId = rawEntityId || runtimeEntityId || (platIndex !== null ? `plat_${platIndex}` : fallbackEntityId || `entity_${Date.now()}`)
  const forceId = toForceId(merged.forceId, merged.side)
  const forceName = typeof merged.forceName === 'string' && merged.forceName.trim()
    ? merged.forceName.trim()
    : (typeof merged.side === 'string' && merged.side.trim() ? merged.side.trim() : 'Unknown')

  return {
    entityId,
    forceId,
    forceName,
    entityType: typeof merged.entityType === 'string' ? merged.entityType : 'DIS',
    latitude,
    longitude,
    altitude: toNumber(merged.altitude ?? merged.alt) ?? 0,
    x: xRaw ?? 0,
    y: yRaw ?? 0,
    z: zRaw ?? 0,
    psi: toNumber(merged.psi ?? merged.heading) ?? 0,
    theta: toNumber(merged.theta) ?? 0,
    phi: toNumber(merged.phi) ?? 0,
    velocityX: toNumber(merged.velocityX) ?? 0,
    velocityY: toNumber(merged.velocityY) ?? 0,
    velocityZ: toNumber(merged.velocityZ) ?? 0,
    entityState: toNumber(merged.entityState) ?? 0,
    timestamp: toNumber(merged.timestamp ?? source.timestamp) ?? Date.now(),
    sourceAddress: typeof merged.sourceAddress === 'string' ? merged.sourceAddress : undefined,
    siteId: toNumber(merged.siteId) ?? undefined,
    applicationId: toNumber(merged.applicationId) ?? undefined,
    entityIdNum: toNumber(merged.entityIdNum) ?? undefined,
    platIndex: platIndex ?? undefined,
    name: typeof merged.name === 'string' ? merged.name : undefined,
    simTime: toNumber(merged.simTime ?? source.simTime) ?? undefined,
  }
}

function updateScenarioModelPosition(entity: NormalizedRealtimeEntity) {
  const byId = sceneModels.value.find((m) => m.id === entity.entityId)
  const byName = entity.name ? sceneModels.value.find((m) => m.name === entity.name) : undefined
  const platIndex = entity.platIndex
  const byPlatIndex = platIndex === undefined
    ? undefined
    : sceneModels.value[platIndex - 1] || sceneModels.value[platIndex]

  const targetModel = byId || byName || byPlatIndex
  if (!targetModel) return

  targetModel.lng = entity.longitude
  targetModel.lat = entity.latitude
  targetModel.alt = entity.altitude

  if (viewer) {
    const scenarioEntity = viewer.entities.getById(`scenario_${targetModel.id}`)
    if (scenarioEntity) {
      const kinematic = getRealtimeKinematic(entity)
      const sampled = scenarioPositionProperties.get(targetModel.id)
      if (sampled) {
        const activeProperty = pushSmoothedSample(
          sampled,
          scenarioLastSampleMs,
          scenarioSampleCounts,
          targetModel.id,
          kinematic.position,
          {
            sourceTimestamp: entity.timestamp,
            sourceSimTime: entity.simTime,
            velocityEcef: kinematic.velocityEcef,
            shortExtrapolationMs: DIS_SHORT_EXTRAPOLATION_MS,
          },
        )
        if (activeProperty !== sampled) {
          scenarioPositionProperties.set(targetModel.id, activeProperty)
          scenarioEntity.position = activeProperty
        }
      } else {
        const initialProperty = createSmoothedPositionProperty(kinematic.position)
        scenarioPositionProperties.set(targetModel.id, initialProperty)
        scenarioEntity.position = initialProperty
      }
    }
  }

  if (selectedEntity.value?.entityId === `scenario_${targetModel.id}`) {
    selectedEntity.value = {
      ...selectedEntity.value,
      longitude: entity.longitude,
      latitude: entity.latitude,
      altitude: entity.altitude,
      timestamp: entity.timestamp,
    }
  }
}

function syncSelectedEntityFromList(nextEntities: DISEntity[]) {
  if (!selectedEntity.value) return
  const updated = nextEntities.find((item) => item.entityId === selectedEntity.value?.entityId)
  if (updated) {
    selectedEntity.value = updated
  }
}

function updateProgressFromRealtime(payload: any, normalizedList: NormalizedRealtimeEntity[] = [], single?: NormalizedRealtimeEntity) {
  const topProgress = toNumber(payload?.progress)
  if (topProgress !== null) {
    progress.value = topProgress
    return
  }

  const topSimTime = toNumber(payload?.simTime)
  if (topSimTime !== null) {
    progress.value = topSimTime
    return
  }

  const candidates = normalizedList
    .map((item) => item.simTime)
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
  if (candidates.length > 0) {
    progress.value = Math.max(...candidates)
    return
  }

  if (single?.simTime !== undefined && Number.isFinite(single.simTime)) {
    progress.value = single.simTime
  }
}

function handleDisUpdate(data: any) {
  if (data.type === 'entities_list' || data.type === 'entities_snapshot') {
    const list = Array.isArray(data.data) ? data.data : []
    const normalizedList: NormalizedRealtimeEntity[] = list
      .map((item: unknown, index: number) => normalizeDisEntityPayload(item, `list_${index}`))
      .filter((item: NormalizedRealtimeEntity | null): item is NormalizedRealtimeEntity => item !== null)

    disEntities.value = normalizedList.map((item): DISEntity => item)
    normalizedList.forEach((item) => {
      queueDisSample(item)
      updateScenarioModelPosition(item)
    })
    syncSelectedEntityFromList(disEntities.value)
    updateProgressFromRealtime(data, normalizedList)
  } else if (data.type === 'entity_update') {
    const normalized = normalizeDisEntityPayload(data)
    if (!normalized) {
      return
    }

    const idx = disEntities.value.findIndex(e => e.entityId === normalized.entityId)
    if (idx >= 0) {
      disEntities.value[idx] = { ...disEntities.value[idx], ...normalized }
      // 如果当前选中的实体被更新，同时更新选中状态
      if (selectedEntity.value?.entityId === normalized.entityId) {
        selectedEntity.value = disEntities.value[idx]
      }
    } else {
      disEntities.value.push(normalized)
    }

    queueDisSample(normalized)
    updateScenarioModelPosition(normalized)
    updateProgressFromRealtime(data, [], normalized)
  }
  syncScenarioEntityVisibility()
  scheduleDisEntityRender()
}

async function startSimulation() {
  const scenarioId = Number(route.params.id)
  if (!scenarioId) return
  try {
    const res = await simulationApi.start(scenarioId)
    if (res.data.success) {
      isRunning.value = true
      isPaused.value = false
      if (simulation.value) simulation.value.status = 'RUNNING'
    }
  } catch (e: any) {
    alert('启动失败: ' + (e.message || e))
  }
}

async function pauseSimulation() {
  try {
    const res = await simulationApi.pause()
    if (res.data.success) {
      isPaused.value = true
      isRunning.value = true
      if (simulation.value) simulation.value.status = 'PAUSED'
    }
  } catch (e: any) {
    alert('暂停失败: ' + (e.message || e))
  }
}

async function resumeSimulation() {
  try {
    const res = await simulationApi.resume()
    if (res.data.success) {
      isPaused.value = false
      isRunning.value = true
      if (simulation.value) simulation.value.status = 'RUNNING'
    }
  } catch (e: any) {
    alert('恢复失败: ' + (e.message || e))
  }
}

async function stopSimulation() {
  try {
    const res = await simulationApi.stop()
    if (res.data.success) {
      isRunning.value = false
      isPaused.value = false
      progress.value = 0
      if (simulation.value) simulation.value.status = 'STOPPED'
    }
  } catch (e: any) {
    alert('停止失败: ' + (e.message || e))
  }
}

function setSpeed() {
  const stompClient = (window as any).stompClient
  if (stompClient && stompClient.connected) {
    const body = JSON.stringify({ speed: speed.value })
    if (typeof stompClient.publish === 'function') {
      stompClient.publish({
        destination: '/app/simulation/speed',
        body,
      })
      return
    }
    if (typeof stompClient.send === 'function') {
      stompClient.send('/app/simulation/speed', {}, body)
    }
  }
}

function selectEntity(ent: DISEntity | any) {
  selectedEntity.value = ent
  
  // 在Cesium中选中实体
  if (viewer) {
    // 尝试通过ID查找实体
    let entityId = ent.entityId
    // 如果是场景模型
    if (ent.entityId && ent.entityId.startsWith('scenario_')) {
      entityId = ent.entityId
    }
    const entity = viewer.entities.getById(entityId)
    if (entity) {
      viewer.selectedEntity = entity
    }
  }
  
  // Fly to entity
  if (viewer && Number.isFinite(ent.latitude) && Number.isFinite(ent.longitude)) {
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(ent.longitude, ent.latitude, 10000)
    })
  }
}

async function deactivateStompClient() {
  const stompClient = (window as any).stompClient
  if (!stompClient) return
  try {
    await stompClient.deactivate()
  } catch (e) {
    console.warn('[SimulationView] stomp deactivate failed:', e)
  }
  ;(window as any).stompClient = null
}

async function goBack() {
  try {
    await simulationApi.stop()
    isRunning.value = false
    isPaused.value = false
    if (simulation.value) {
      simulation.value.status = 'STOPPED'
    }
  } catch (e: any) {
    alert('停止仿真失败: ' + (e?.message || e))
    return
  }

  await deactivateStompClient()
  router.push('/simulation')
}

async function autoStartOnEnter() {
  const scenarioId = Number(route.params.id)
  if (!scenarioId) return
  try {
    const res = await simulationApi.start(scenarioId)
    if (res.data?.success) {
      isRunning.value = true
      isPaused.value = false
      if (simulation.value) simulation.value.status = 'RUNNING'
    }
  } catch (e: any) {
    alert('自动启动失败: ' + (e?.message || e))
  }
}

// Lifecycle
onMounted(async () => {
  await loadData()
  initCesium()
  // Render scenario data after Cesium is initialized
  renderScenarioModels()
  renderAreas()
  renderRoutes()
  connectWebSocket()
  autoStartOnEnter()
})

onUnmounted(() => {
  if (disRenderTimerId !== null) {
    clearInterval(disRenderTimerId)
    disRenderTimerId = null
  }
  entityPositions.clear()
  pendingDisSamples.clear()
  disPositionProperties.clear()
  disSampleCounts.clear()
  disLastSampleMs.clear()
  disOrientationProperties.clear()
  disOrientationSampleCounts.clear()
  disOrientationLastSampleMs.clear()
  disRenderPositionCallbacks.clear()
  disLastQueuedPointByEntity.clear()
  disDebugLastPointByEntity.clear()
  disEntityLastSeenAt.clear()
  disSimTimeAnchors.clear()
  scenarioPositionProperties.clear()
  scenarioSampleCounts.clear()
  scenarioLastSampleMs.clear()
  deactivateStompClient()
  clearRouteEntities()
  viewer?.destroy()
})

watch(() => route.params.id, () => {
  loadData()
})
</script>

<template>
  <div class="simulation-view">
    <!-- Loading -->
    <div v-if="loading" class="loading-state">
      <div class="loading-spinner"></div>
      <p>加载中...</p>
    </div>

    <!-- Error -->
    <div v-else-if="error" class="error-state">
      <div class="error-icon">⚠️</div>
      <p>{{ error }}</p>
      <button class="btn-retry" @click="loadData">重试</button>
    </div>

    <!-- Main Content -->
    <template v-else>
    <div class="sim-header">
      <div class="header-left">
        <button class="btn-back" @click="goBack">← 返回</button>
        <div class="sim-title">
          <h2>{{ simulation?.name || '仿真推演' }}</h2>
          <span class="status-badge" :class="'status-' + simulation?.status?.toLowerCase()">
            {{ statusText }}
          </span>
        </div>
      </div>
      <div class="header-right">
        <span v-if="scenario" class="scenario-info">
          想定: {{ scenario.name }}
        </span>
      </div>
    </div>

    <!-- Main Content -->
    <div class="sim-content">
      <!-- Map -->
      <div class="map-area">
        <div id="cesium-container" class="cesium-container"></div>
      </div>

      <!-- Entity List Sidebar -->
      <div class="entity-sidebar">
        <!-- 上部分：实体列表 -->
        <div class="sidebar-entities">
          <div class="sidebar-header">
            <h3>实体列表</h3>
            <span class="entity-count">{{ allEntities.length }}</span>
          </div>
          <div class="entity-list">
            <!-- 合并后的实体列表（场景模型 + DIS） -->
            <div
              v-for="ent in allEntities"
              :key="ent.entityId"
              class="entity-item"
              :class="{ selected: selectedEntity?.entityId === ent.entityId }"
              @click="selectEntity(ent)"
            >
              <div
                class="entity-icon"
                :style="{ backgroundColor: ent.forceId === 0 ? ((ent as any).color || '#ffeb3b') : getForceColorHex(ent.forceId) }"
              ></div>
              <div class="entity-info">
                <div class="entity-id">{{ getEntityDisplayName(ent) }}</div>
                <div class="entity-force" :class="ent.forceId === 0 ? '' : 'force-' + ent.forceId">
                  {{ ent.forceId === 0 ? (ent.entityType || '场景模型') : ent.forceName }}
                </div>
              </div>
              <div class="entity-coords">
                {{ ent.latitude?.toFixed(2) }}, {{ ent.longitude?.toFixed(2) }}
              </div>
            </div>
            <div v-if="allEntities.length === 0" class="empty-tip">
              暂无实体数据
            </div>
          </div>
        </div>
        
        <!-- 下部分：属性信息 -->
        <div class="sidebar-properties" v-if="selectedEntity">
          <div class="sidebar-header">
            <h3>属性信息</h3>
          </div>
          <div class="property-content">
            <div class="property-item">
              <span class="property-label">实体ID:</span>
              <span class="property-value">{{ selectedEntity.entityId }}</span>
            </div>
            <div class="property-item">
              <span class="property-label">阵营:</span>
              <span class="property-value" :class="'force-' + selectedEntity.forceId">{{ selectedEntity.forceName }}</span>
            </div>
            <div class="property-item">
              <span class="property-label">类型:</span>
              <span class="property-value">{{ selectedEntity.entityType || '未知' }}</span>
            </div>
            <div class="property-item">
              <span class="property-label">经度:</span>
              <span class="property-value">{{ selectedEntity.longitude?.toFixed(6) }}</span>
            </div>
            <div class="property-item">
              <span class="property-label">纬度:</span>
              <span class="property-value">{{ selectedEntity.latitude?.toFixed(6) }}</span>
            </div>
            <div class="property-item">
              <span class="property-label">高度:</span>
              <span class="property-value">{{ selectedEntity.altitude?.toFixed(1) }}m</span>
            </div>
            <div class="property-item" v-if="selectedEntity.x !== undefined">
              <span class="property-label">X:</span>
              <span class="property-value">{{ selectedEntity.x?.toFixed(2) }}</span>
            </div>
            <div class="property-item" v-if="selectedEntity.y !== undefined">
              <span class="property-label">Y:</span>
              <span class="property-value">{{ selectedEntity.y?.toFixed(2) }}</span>
            </div>
            <div class="property-item" v-if="selectedEntity.z !== undefined">
              <span class="property-label">Z:</span>
              <span class="property-value">{{ selectedEntity.z?.toFixed(2) }}</span>
            </div>
            <div class="property-item" v-if="selectedEntity.psi !== undefined">
              <span class="property-label">航向(Psi):</span>
              <span class="property-value">{{ selectedEntity.psi?.toFixed(2) }}°</span>
            </div>
            <div class="property-item" v-if="selectedEntity.theta !== undefined">
              <span class="property-label">俯仰(Theta):</span>
              <span class="property-value">{{ selectedEntity.theta?.toFixed(2) }}°</span>
            </div>
            <div class="property-item" v-if="selectedEntity.phi !== undefined">
              <span class="property-label">横滚(Phi):</span>
              <span class="property-value">{{ selectedEntity.phi?.toFixed(2) }}°</span>
            </div>
            <div class="property-item" v-if="selectedEntity.velocityX !== undefined">
              <span class="property-label">速度X:</span>
              <span class="property-value">{{ selectedEntity.velocityX?.toFixed(2) }}</span>
            </div>
            <div class="property-item" v-if="selectedEntity.velocityY !== undefined">
              <span class="property-label">速度Y:</span>
              <span class="property-value">{{ selectedEntity.velocityY?.toFixed(2) }}</span>
            </div>
            <div class="property-item" v-if="selectedEntity.velocityZ !== undefined">
              <span class="property-label">速度Z:</span>
              <span class="property-value">{{ selectedEntity.velocityZ?.toFixed(2) }}</span>
            </div>
            <div class="property-item" v-if="selectedEntity.timestamp">
              <span class="property-label">时间戳:</span>
              <span class="property-value">{{ new Date(selectedEntity.timestamp).toLocaleString() }}</span>
            </div>
          </div>
        </div>
        <div class="sidebar-properties" v-else>
          <div class="sidebar-header">
            <h3>属性信息</h3>
          </div>
          <div class="empty-tip">请选择实体查看属性</div>
        </div>
      </div>
    </div>

    <!-- Control Bar -->
    <div class="control-bar">
      <div class="control-left">
        <button
          v-if="!isRunning"
          class="btn-control btn-start"
          @click="startSimulation"
        >
          ▶ 开始
        </button>
        <button
          v-else-if="isPaused"
          class="btn-control btn-resume"
          @click="resumeSimulation"
        >
          ▶ 继续
        </button>
        <button
          v-else
          class="btn-control btn-pause"
          @click="pauseSimulation"
        >
          ⏸ 暂停
        </button>
        
        <button
          class="btn-control btn-stop"
          :disabled="!isRunning"
          @click="stopSimulation"
        >
          ⏹ 停止
        </button>
      </div>

      <div class="control-center">
        <div class="progress-wrapper">
          <input
            type="range"
            class="progress-slider"
            min="0"
            :max="100"
            v-model.number="progress"
          />
          <span class="progress-text">{{ progressPercent.toFixed(1) }}%</span>
        </div>
      </div>

      <div class="control-right">
        <span class="speed-label">倍速:</span>
        <select v-model.number="speed" class="speed-select" @change="setSpeed">
          <option :value="1">1x</option>
          <option :value="3">3x</option>
          <option :value="5">5x</option>
          <option :value="10">10x</option>
          <option :value="50">50x</option>
          <option :value="100">100x</option>
          <option :value="1000">X1000</option>
        </select>
      </div>
    </div>
    </template>
  </div>
</template>

<style scoped>
.loading-state, .error-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100vh;
  color: #888;
}

.loading-spinner {
  width: 40px;
  height: 40px;
  border: 3px solid #333;
  border-top-color: #0e639c;
  border-radius: 50%;
  animation: spin 1s linear infinite;
  margin-bottom: 16px;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

.error-state {
  color: #ef5350;
}

.error-icon {
  font-size: 48px;
  margin-bottom: 16px;
}

.btn-retry {
  margin-top: 16px;
  padding: 10px 24px;
  background: #0e639c;
  color: #fff;
  border: none;
  border-radius: 6px;
  cursor: pointer;
}

.simulation-view {
  display: flex;
  flex-direction: column;
  height: calc(100vh - 48px);
  overflow: hidden;
  background: #141420;
  color: #e0e0e0;
}

.sim-header {
  flex-shrink: 0;
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 12px 20px;
  background: #1e1e2e;
  border-bottom: 1px solid #333;
}

.header-left {
  display: flex;
  align-items: center;
  gap: 16px;
}

.btn-back {
  padding: 6px 12px;
  background: #3d3d3d;
  border: none;
  border-radius: 4px;
  color: #ccc;
  cursor: pointer;
  font-size: 13px;
}

.btn-back:hover {
  background: #4d4d4d;
}

.sim-title {
  display: flex;
  align-items: center;
  gap: 12px;
}

.sim-title h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}

.status-badge {
  padding: 4px 10px;
  border-radius: 12px;
  font-size: 11px;
  font-weight: 500;
}

.status-init { background: #444; color: #aaa; }
.status-running { background: #2e7d32; color: #fff; }
.status-paused { background: #f57c00; color: #fff; }
.status-stopped { background: #c62828; color: #fff; }
.status-finished { background: #1565c0; color: #fff; }

.scenario-info {
  font-size: 13px;
  color: #888;
}

.sim-content {
  flex: 1;
  display: flex;
  overflow: hidden;
  min-height: 0;
}

.map-area {
  flex: 1;
  position: relative;
}

.cesium-container {
  width: 100%;
  height: 100%;
}

.entity-sidebar {
  width: 280px;
  background: #1e1e2e;
  border-left: 1px solid #333;
  display: flex;
  flex-direction: column;
}

/* 上部分：实体列表 */
.sidebar-entities {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-bottom: 1px solid #333;
}

/* 下部分：属性信息 */
.sidebar-properties {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}

.property-content {
  flex: 1;
  overflow-y: auto;
  padding: 12px 16px;
}

.property-item {
  display: flex;
  justify-content: space-between;
  padding: 6px 0;
  border-bottom: 1px solid #2a2a2a;
  font-size: 12px;
}

.property-label {
  color: #888;
}

.property-value {
  color: #e0e0e0;
  font-family: monospace;
}

.sidebar-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 12px 16px;
  border-bottom: 1px solid #333;
  flex-shrink: 0;
}

.sidebar-header h3 {
  margin: 0;
  font-size: 14px;
}

.entity-count {
  background: #333;
  padding: 2px 8px;
  border-radius: 10px;
  font-size: 12px;
}

.entity-list {
  flex: 1;
  overflow-y: auto;
}

.entity-item {
  display: flex;
  align-items: center;
  padding: 10px 16px;
  cursor: pointer;
  border-bottom: 1px solid #2a2a2a;
}

.entity-item:hover {
  background: #2a2d2e;
}

.entity-item.selected {
  background: #094771;
}

.entity-icon {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  margin-right: 10px;
}

.entity-info {
  flex: 1;
}

.entity-id {
  font-size: 12px;
  font-family: monospace;
}

.entity-force {
  font-size: 11px;
}

.force-1 { color: #4fc3f7; }
.force-2 { color: #ef5350; }
.force-3 { color: #81c784; }

.entity-coords {
  font-size: 10px;
  color: #666;
}

.empty-tip {
  padding: 40px 20px;
  text-align: center;
  color: #666;
  font-size: 13px;
}

.control-bar {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 20px;
  background: #1e1e2e;
  border-top: 1px solid #333;
  z-index: 100;
}

.control-left {
  display: flex;
  gap: 10px;
}

.btn-control {
  padding: 8px 20px;
  border: none;
  border-radius: 4px;
  cursor: pointer;
  font-size: 13px;
  font-weight: 500;
}

.btn-start, .btn-resume {
  background: #2e7d32;
  color: #fff;
}

.btn-start:hover, .btn-resume:hover {
  background: #3e9d42;
}

.btn-pause {
  background: #f57c00;
  color: #fff;
}

.btn-stop {
  background: #444;
  color: #ccc;
}

.btn-control:disabled {
  background: #333;
  color: #666;
  cursor: not-allowed;
}

.control-center {
  flex: 1;
  display: flex;
  justify-content: center;
  padding: 0 40px;
}

.progress-wrapper {
  display: flex;
  align-items: center;
  gap: 16px;
  width: 100%;
  max-width: 500px;
}

.progress-slider {
  flex: 1;
  cursor: pointer;
}

.progress-text {
  font-size: 13px;
  color: #888;
  min-width: 50px;
  text-align: right;
}

.control-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.speed-label {
  font-size: 13px;
  color: #888;
}

.speed-select {
  padding: 6px 10px;
  background: #333;
  border: 1px solid #444;
  border-radius: 4px;
  color: #e0e0e0;
  font-size: 13px;
}
</style>

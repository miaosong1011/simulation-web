// ==================== 本地前端类型 ====================

export interface ModelItem {
  id: string
  name: string
  type: string
  icon: string
  modelUrl?: string
  targetFolder?: string
  category?: string
  defaultAlt?: number
}

export interface FileNode {
  id: string
  name: string
  type: 'file' | 'folder'
  children?: FileNode[]
  parentId?: string | null
  code?: string
  isExpanded?: boolean
  path?: string
}

export interface RouteWaypoint {
  lat: number
  lon: number
  alt: number
  speed?: number
}

export interface SceneModel {
  id: string
  name: string
  type: string
  lng: number
  lat: number
  alt: number
  color?: string
  speed?: number
  rotation?: { x: number; y: number; z: number }
  scale?: number
  icon?: string
  route?: RouteWaypoint[]
}

export interface CodeBlock {
  id: string
  lineStart: number
  lineEnd: number
  modelName: string
}

export interface AreaSelection {
  id: string
  name: string
  west?: number
  south?: number
  east?: number
  north?: number
  points?: { lng: number; lat: number }[]
  color?: string
}

export type ToolMode = 'none' | 'areaSelect' | 'trackPlan'

// ==================== 远端 API 响应类型 ====================

export type SimulationStatus = 'INIT' | 'RUNNING' | 'PAUSED' | 'STOPPED' | 'FINISHED'

export interface Simulation {
  id: number
  name: string
  scenarioId: number | null
  status: SimulationStatus
  exerciseId: number | null
  siteId: number | null
  applicationId: number | null
  startTime: string | null
  endTime: string | null
  duration: number | null
  createdAt: string
  updatedAt: string
  deleted: number
}

export interface Scenario {
  id: number
  name: string
  description: string
  configJson?: string
  configId?: number
  status: number
  inUse?: boolean
  createdAt: string
  updatedAt?: string
  deleted?: number
}

export type RuntimeState = 'STOPPED' | 'STARTING' | 'RUNNING' | 'PAUSED' | 'ERROR'

export interface SimulationRuntimeHealth {
  enabled: boolean
  state: RuntimeState
  connected: boolean
  managedProcess: boolean
  processAlive: boolean
  lastHeartbeatTs: number | null
  tcpHost: string
  tcpPort: number
}

export interface ScenarioConfig {
  platforms: ScenarioConfigPlatform[]
  settings: Record<string, any>
}

export interface ScenarioConfigPlatform {
  name: string
  type: string
  position: string
  altitude?: number
  side?: string
}

export interface DISEntity {
  entityId: string
  forceId: number
  forceName: string
  entityType: string
  x: number
  y: number
  z: number
  latitude: number
  longitude: number
  altitude: number
  psi: number
  theta: number
  phi: number
  velocityX: number
  velocityY: number
  velocityZ: number
  entityState: number
  timestamp: number
  sourceAddress?: string
  siteId?: number
  applicationId?: number
  entityIdNum?: number
}

export interface EntityRecord {
  id: number
  simulationId: number
  uniqueEntityId: string
  entityId: number
  siteId: number
  applicationId: number
  forceId: number
  entityType: number
  entityTypeDomain: number
  entityTypeCountry: number
  entityTypeCategory: number
  entityTypeSubcategory: number
  entityTypeSpecific: number
  entityTypeExtra: number
  entityState: number
  positionX: number
  positionY: number
  positionZ: number
  velocityX: number
  velocityY: number
  velocityZ: number
  orientationPsi: number
  orientationTheta: number
  orientationPhi: number
  updateTime: string
  createdAt: string
}

export interface EventRecord {
  id: number
  simulationId: number
  eventType: 'FIRE' | 'DETONATION' | 'COLLISION'
  timestamp: number
  emitterId: string
  targetId: string
  locationX: number
  locationY: number
  locationZ: number
  velocityX: number
  velocityY: number
  velocityZ: number
  munitionType: number
  warheadCount: number
  detonationType: number
  damageRadius: number
  createdAt: string
}

// ==================== 模型库类型 ====================

export interface ModelCategory {
  id: number
  name: string
  code: string
  description?: string
  icon?: string
  sortOrder?: number
  status?: number
  createdAt?: string
}

export interface ModelType {
  id: number
  categoryId: number
  name: string
  code: string
  description?: string
  icon?: string
  disCategory?: number
  disSubcategory?: number
  defaultAltitude?: number
  defaultSpeed?: number
  maxSpeed?: number
  maxRange?: number
}

export interface ModelEquipment {
  id: number
  name: string
  code: string
  category?: string
  description?: string
  disCategory?: number
  maxRange?: number
  speed?: number
  damageRadius?: number
}

export interface PlatformModel {
  id: number
  name: string
  type?: string
  categoryId?: number
  typeId?: number
  description?: string
  icon?: string
}

export interface ModelLibrary {
  categories: ModelCategory[]
  types: ModelType[]
  equipment: ModelEquipment[]
  models: PlatformModel[]
}

export interface ModelTemplate {
  id: string | number
  name: string
  type?: string
  icon?: string
  category?: string
  defaultAlt?: number
  targetFolder?: string
}

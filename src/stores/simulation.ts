import { defineStore } from 'pinia'
import { ref, computed, triggerRef } from 'vue'
import type { SceneModel, CodeBlock, FileNode, AreaSelection, ToolMode, DISEntity, SimulationStatus } from '@/types'

export interface FileTab {
  id: string
  name: string
  code: string
  isModified: boolean
  treeNodeId?: string
}

export const useSimulationStore = defineStore('simulation', () => {
  const storeId = `store_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`
  console.log('[Store] Simulation store created:', storeId)
  
  const currentScenarioId = ref<number | null>(null)
  const currentSimulationId = ref<number | null>(null)
  const simulationStatus = ref<SimulationStatus>('INIT')
  const disEntities = ref<DISEntity[]>([])


  const fileTree = ref<FileNode[]>([
    {
      id: 'root',
      name: 'simulation',
      type: 'folder',
      isExpanded: true,
      children: [
        { 
          id: 'main', 
          name: 'main.txt', 
          type: 'file', 
          code: `# AFSIM 仿真系统主入口文件
# 使用 include_once 引入其他配置文件

include_once platform/
include_once areas.txt

# 在此定义场景中的实体
# 格式: platform 名称 类型
#   position LAT LON
#   altitude ALT
#   side blue
#   route
#     position LAT LON altitude ALT speed N
#   end_route
# end_platform
`, 
          parentId: 'root', 
          path: 'main.txt',
          isExpanded: false
        },
        {
          id: 'areas',
          name: 'areas.txt',
          type: 'file',
          code: `# 区域配置文件
# 格式: area 名称 points (经度,纬度) (经度,纬度) ... color 颜色
`,
          parentId: 'root',
          path: 'areas.txt',
          isExpanded: false
        },
        {
          id: 'platform',
          name: 'platform',
          type: 'folder',
          isExpanded: true,
          parentId: 'root',
          path: 'platform',
          children: []
        },
        {
          id: 'equipment',
          name: 'equipment',
          type: 'folder',
          isExpanded: true,
          parentId: 'root',
          path: 'equipment',
          children: [
            { 
              id: 'aircraft', 
              name: 'aircraft.txt', 
              type: 'file', 
              code: `# 飞机装备配置文件
# 格式: 在 platform 文件内使用 add weapon/add sensor
`, 
              parentId: 'equipment', 
              path: 'equipment/aircraft.txt',
              isExpanded: false
            },
            { 
              id: 'vehicle', 
              name: 'vehicle.txt', 
              type: 'file', 
              code: `# 车辆装备配置文件
# 格式: 在 platform 文件内使用 add weapon/add sensor
`, 
              parentId: 'equipment', 
              path: 'equipment/vehicle.txt',
              isExpanded: false
            },
          ]
        },
      ]
    },
  ])

  function cloneFileTree(nodes: FileNode[]): FileNode[] {
    return JSON.parse(JSON.stringify(nodes)) as FileNode[]
  }

  const initialFileTreeSnapshot = cloneFileTree(fileTree.value)

  const selectedTreeNodeId = ref<string | null>('main')

  const sceneModels = ref<SceneModel[]>([])
  
  const files = computed<FileTab[]>(() => {
    const result: FileTab[] = []
    function traverse(nodes: FileNode[]) {
      for (const node of nodes) {
        if (node.type === 'file' && node.code !== undefined) {
          result.push({
            id: node.id,
            name: node.name,
            code: node.code,
            isModified: false,
            treeNodeId: node.id
          })
        }
        if (node.children) {
          traverse(node.children)
        }
      }
    }
    traverse(fileTree.value)
    return result
  })

  const activeFileId = ref('main')
  const selectedModelId = ref<string | null>(null)
  const highlightedCodeBlock = ref<CodeBlock | null>(null)
  const isRunning = ref(false)

  const toolMode = ref<ToolMode>('none')
  const areaSelections = ref<AreaSelection[]>([])
  const simulationTime = ref(0)
  const simulationSpeed = ref(1)
  const isPaused = ref(true)

  function getAllFiles(nodes: FileNode[] = fileTree.value): FileNode[] {
    const result: FileNode[] = []
    for (const node of nodes) {
      if (node.type === 'file') {
        result.push(node)
      }
      if (node.children) {
        result.push(...getAllFiles(node.children))
      }
    }
    return result
  }

  function findNodeById(id: string, nodes: FileNode[] = fileTree.value): FileNode | null {
    for (const node of nodes) {
      if (node.id === id) return node
      if (node.children) {
        const found = findNodeById(id, node.children)
        if (found) return found
      }
    }
    return null
  }

  function findFileByPath(path: string, nodes: FileNode[] = fileTree.value): FileNode | null {
    for (const node of nodes) {
      if (node.path === path) return node
      if (node.children) {
        const found = findFileByPath(path, node.children)
        if (found) return found
      }
    }
    return null
  }

  function findFolderByName(name: string): FileNode | null {
    function search(nodes: FileNode[]): FileNode | null {
      for (const node of nodes) {
        if (node.type === 'folder' && node.name === name) {
          return node
        }
        if (node.children) {
          const found = search(node.children)
          if (found) return found
        }
      }
      return null
    }
    return search(fileTree.value)
  }

  function refreshFileTree() {
    triggerRef(fileTree)
  }

  function toggleFolder(id: string) {
    const node = findNodeById(id)
    if (node && node.type === 'folder') {
      node.isExpanded = !node.isExpanded
    }
  }

  function addFileNode(parentId: string, name: string, type: 'file' | 'folder', code?: string) {
    const parent = findNodeById(parentId)
    if (!parent || parent.type !== 'folder') return

    let nodeId = ''
    do {
      nodeId = `${type}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    } while (findNodeById(nodeId))

    const newNode: FileNode = {
      id: nodeId,
      name,
      type,
      parentId,
      path: parent.path ? `${parent.path}/${name}` : name,
      isExpanded: false
    }

    if (type === 'file') {
      newNode.code = code || `# ${name}\n`
    } else {
      newNode.children = []
    }

    if (!parent.children) parent.children = []
    parent.children.push(newNode)

    if (type === 'file') {
      activeFileId.value = newNode.id
    }
  }

  function deleteFileNode(id: string) {
    function deleteFromNodes(nodes: FileNode[]): boolean {
      for (let i = 0; i < nodes.length; i++) {
        if (nodes[i].id === id) {
          nodes.splice(i, 1)
          return true
        }
        const children = nodes[i].children
        if (children && children.length > 0) {
          if (deleteFromNodes(children)) return true
        }
      }
      return false
    }
    deleteFromNodes(fileTree.value)
    if (activeFileId.value === id) {
      const allFiles = getAllFiles()
      activeFileId.value = allFiles[0]?.id || 'main'
    }
    // 删除文件后同步更新Cesium数据
    syncFromCode()
  }

  function renameFileNode(id: string, newName: string) {
    const node = findNodeById(id)
    if (!node) return

    node.name = newName
    if (node.path && node.parentId) {
      const parent = findNodeById(node.parentId)
      if (parent?.path) {
        node.path = `${parent.path}/${newName}`
      }
    }
  }

  function updateFileNodeCode(nodeId: string, code: string) {
    const node = findNodeById(nodeId)
    if (node && node.type === 'file') {
      node.code = code
    }
  }

  function addImportToMain(importPath: string) {
    const mainNode = findNodeById('main')
    if (!mainNode || !mainNode.code) return

    const importLine = `include_once ${importPath}`
    if (!mainNode.code.includes(importLine)) {
      const lines = mainNode.code.split('\n')
      const insertIndex = lines.findIndex(l => l.trim().startsWith('# 在此定义'))
      if (insertIndex !== -1) {
        lines.splice(insertIndex, 0, importLine)
      } else {
        lines.push(importLine)
      }
      mainNode.code = lines.join('\n')
    }
  }

  function findFolderByPath(path: string): FileNode | null {
    if (!path) return null
    const parts = path.split('/').filter(p => p)
    if (parts.length === 0) return null
    if (parts.length === 1) {
      // Single segment: search entire tree recursively
      function findByName(nodes: FileNode[], name: string): FileNode | null {
        for (const node of nodes) {
          if (node.name === name && node.type === 'folder') return node
          if (node.children) {
            const found = findByName(node.children, name)
            if (found) return found
          }
        }
        return null
      }
      return findByName(fileTree.value, parts[0])
    }
    // Multi-segment: traverse from root
    let current: FileNode | null = fileTree.value[0]
    for (const part of parts) {
      if (!current || !current.children) return null
      current = current.children.find(c => c.name === part && c.type === 'folder') || null
    }
    return current
  }

  function addModelWithFile(
    modelType: string,
    modelName: string,
    targetFolder: string,
    lng: number,
    lat: number,
    alt: number
  ) {
    const dslType = modelType
    const timestamp = Date.now()
    const instanceName = `${modelName}_${timestamp}`
    const fileName = `${instanceName}.txt`

    const altitudeByCategory: Record<string, number> = {
      AIR: 10000, GROUND: 0, SEA: 0, SPACE: 700000, WEAPON: 0, OTHER: 0
    }

    function getCategoryFromPath(path: string): string {
      const parts = path.split('/').filter(p => p)
      return parts[0] || 'AIR'
    }

    const categoryCode = getCategoryFromPath(targetFolder)
    const defaultAlt = altitudeByCategory[categoryCode] ?? 10000
    const displayAlt = alt !== 0 ? alt : defaultAlt

    const latStr = `${lat.toFixed(4)}n`
    const lngStr = `${lng.toFixed(4)}e`

    const dslCode = `platform ${instanceName} ${dslType}
  position ${latStr} ${lngStr}
  altitude ${displayAlt} feet
  side blue
end_platform
`

    const generatedFilePath = `platform/${fileName}`
    const folderNode = findFolderByPath('platform') || findFolderByName('platform')
    if (!folderNode) {
      console.error('[addModelWithFile] PLATFORM FOLDER NOT FOUND')
      return
    }
    console.log('[addModelWithFile] SUCCESS folderNode found:', folderNode.name, folderNode.id, 'children count:', folderNode.children?.length)

    const newFile: FileNode = {
      id: `file_${timestamp}`,
      name: fileName,
      type: 'file',
      parentId: folderNode.id,
      path: generatedFilePath,
      code: dslCode,
      isExpanded: false
    }

    if (!folderNode.children) folderNode.children = []
    folderNode.children.push(newFile)
    folderNode.isExpanded = true
    refreshFileTree()
    console.log('[addModelWithFile] PUSHED file:', newFile.name, '→ children count:', folderNode.children.length, 'isExpanded:', folderNode.isExpanded)

    addImportToMain(generatedFilePath)

    activeFileId.value = newFile.id

    syncFromCode()
  }

  function setSelectedTreeNode(id: string | null) {
    selectedTreeNodeId.value = id
    if (id) {
      const node = findNodeById(id)
      if (node && node.type === 'file') {
        activeFileId.value = node.id
      }
    }
  }

  const activeFile = computed(() => {
    return files.value.find(f => f.id === activeFileId.value)
  })

  const code = computed({
    get: () => {
      const node = findNodeById(activeFileId.value)
      return node?.code || ''
    },
    set: (val: string) => {
      updateFileNodeCode(activeFileId.value, val)
    }
  })

  const allCode = computed(() => {
    const allFiles = getAllFiles()
    return allFiles.map(f => f.code || '').join('\n')
  })

  const selectedModel = computed(() => {
    if (!selectedModelId.value) return null
    return sceneModels.value.find(m => m.id === selectedModelId.value)
  })

  function addFile(name: string) {
    const rootFolder = fileTree.value[0]
    if (rootFolder) {
      addFileNode(rootFolder.id, name, 'file')
    }
  }

  function closeFile(id: string) {
    deleteFileNode(id)
  }

  function setActiveFile(id: string) {
    activeFileId.value = id
  }

  function updateFileCode(id: string, code: string) {
    updateFileNodeCode(id, code)
  }

  function addModel(model: SceneModel) {
    sceneModels.value.push(model)
  }

  function removeModel(id: string) {
    const index = sceneModels.value.findIndex(m => m.id === id)
    if (index !== -1) {
      sceneModels.value.splice(index, 1)
    }
    if (selectedModelId.value === id) {
      selectedModelId.value = null
    }
  }

  function updateModel(id: string, updates: Partial<SceneModel>) {
    const model = sceneModels.value.find(m => m.id === id)
    if (model) {
      Object.assign(model, updates)
    }
  }

  function selectModel(id: string | null) {
    selectedModelId.value = id
  }

  function setHighlightedBlock(block: CodeBlock | null) {
    highlightedCodeBlock.value = block
  }

  function setRunning(running: boolean) {
    isRunning.value = running
  }

  function clearScene() {
    sceneModels.value = []
    selectedModelId.value = null
  }

  function syncFromCode(options?: { preserveExistingOnEmpty?: boolean }) {
    const code = allCode.value
    const models = parseCodeToModels(code)

    if (options?.preserveExistingOnEmpty && sceneModels.value.length > 0 && models.length === 0) {
      const areasNode = findNodeById('areas')
      if (areasNode?.code) {
        const parsedAreas = parseAreasFromCode(areasNode.code)
        areaSelections.value = parsedAreas
      }
      return
    }
    
    const newIds = new Set(models.map(m => m.id))
    
    for (const model of sceneModels.value) {
      if (!newIds.has(model.id)) {
        removeModel(model.id)
      }
    }
    
    for (const model of models) {
      const existing = sceneModels.value.find(m => m.name === model.name)
      if (existing) {
        updateModel(existing.id, model)
      } else {
        addModel(model)
      }
    }

    const areasNode = findNodeById('areas')
    if (areasNode?.code) {
      const parsedAreas = parseAreasFromCode(areasNode.code)
      areaSelections.value = parsedAreas
    }
  }

  function parseCodeToModels(code: string): SceneModel[] {
    const models: SceneModel[] = []
    const modelRefs: Record<string, string> = {}

    const toDirectionalDegrees = (token: string, axis: 'lat' | 'lon'): number | null => {
      const normalized = token.trim().toLowerCase()
      const dirMatch = normalized.match(/^([+-]?\d+(?:\.\d+)?)([nsew])$/i)
      if (dirMatch) {
        const value = parseFloat(dirMatch[1])
        const dir = dirMatch[2].toLowerCase()
        if (Number.isNaN(value)) return null
        if (axis === 'lat' && (dir === 'n' || dir === 's')) return dir === 's' ? -Math.abs(value) : Math.abs(value)
        if (axis === 'lon' && (dir === 'e' || dir === 'w')) return dir === 'w' ? -Math.abs(value) : Math.abs(value)
        return null
      }

      const dmsMatch = normalized.match(/^(\d{1,3}):(\d{1,2}):(\d{1,2}(?:\.\d+)?)([nsew])$/i)
      if (dmsMatch) {
        const deg = parseFloat(dmsMatch[1])
        const min = parseFloat(dmsMatch[2])
        const sec = parseFloat(dmsMatch[3])
        const dir = dmsMatch[4].toLowerCase()
        if ([deg, min, sec].some(v => Number.isNaN(v))) return null
        const value = deg + min / 60 + sec / 3600
        if (axis === 'lat' && (dir === 'n' || dir === 's')) return dir === 's' ? -Math.abs(value) : Math.abs(value)
        if (axis === 'lon' && (dir === 'e' || dir === 'w')) return dir === 'w' ? -Math.abs(value) : Math.abs(value)
        return null
      }

      const signed = parseFloat(normalized)
      return Number.isNaN(signed) ? null : signed
    }

    const parsePosition = (blockBody: string): { lat: number; lon: number } => {
      const positionLine = blockBody.match(/position\s+([^\s]+)\s+([^\s]+)/i)
      if (positionLine) {
        const lat = toDirectionalDegrees(positionLine[1], 'lat')
        const lon = toDirectionalDegrees(positionLine[2], 'lon')
        if (lat !== null && lon !== null) {
          return { lat, lon }
        }
      }

      return { lat: 0, lon: 0 }
    }

    const platformBlocks: { name: string; type: string; lat: number; lon: number; alt: number }[] = []
    const platformRegex = /(^|\n)\s*platform\s+(\S+)\s+(\S+)([\s\S]*?)\n\s*end_platform\b/gi
    let match
    while ((match = platformRegex.exec(code)) !== null) {
      const platformName = match[2]
      const platformType = match[3]
      const blockBody = match[4]

      const { lat, lon } = parsePosition(blockBody)

      const altMatch = blockBody.match(/altitude\s+([+-]?\d+(?:\.\d+)?)/i)
      const alt = altMatch ? parseFloat(altMatch[1]) : 0

      platformBlocks.push({ name: platformName, type: platformType, lat, lon, alt })
    }

    for (const pb of platformBlocks) {
      const id = `afsim_${pb.name}_${models.length}`
      models.push({ id, name: pb.name, type: pb.type, lng: pb.lon, lat: pb.lat, alt: pb.alt })
      modelRefs[pb.name] = id
    }

    const lines = code.split('\n').filter(line => {
      const trimmed = line.trim()
      return trimmed && !trimmed.startsWith('#') && !trimmed.startsWith('include_once')
    })

    for (const line of lines) {
      const tokens = line.trim().split(/\s+/)
      if (tokens.length < 5 || tokens[1] === 'at') continue

      const type = tokens[0]
      const name = tokens[1]
      const atIndex = tokens.indexOf('at')

      if (atIndex !== -1 && atIndex + 2 < tokens.length) {
        const lng = parseFloat(tokens[atIndex + 1])
        const lat = parseFloat(tokens[atIndex + 2])
        const alt = tokens[atIndex + 3] ? parseFloat(tokens[atIndex + 3]) : 0

        if (!isNaN(lng) && !isNaN(lat) && !modelRefs[name]) {
          const id = `${type}_${name}_${models.length}`
          models.push({ id, name, type, lng, lat, alt })
          modelRefs[name] = id
        }
      }
    }

    for (const line of lines) {
      const tokens = line.trim().split(/\s+/)
      if (tokens.length < 2) continue

      const name = tokens[0]
      const action = tokens[1]

      if (action === 'color' && tokens[2]) {
        const model = models.find(m => m.name === name)
        if (model) model.color = tokens[2]
      }
      if (action === 'speed' && tokens[2]) {
        const model = models.find(m => m.name === name)
        if (model) model.speed = parseFloat(tokens[2])
      }
      if (action === 'delete') {
        const index = models.findIndex(m => m.name === name)
        if (index !== -1) models.splice(index, 1)
      }
    }

    return models
  }

  function setToolMode(mode: ToolMode) {
    toolMode.value = mode
  }

  function addAreaSelection(area: AreaSelection) {
    areaSelections.value.push(area)
    syncAreasToCode()
  }

  function syncAreasToCode() {
    const areasNode = findNodeById('areas')
    if (!areasNode) return

    let code = `# 区域配置文件
# 格式: area 名称 points (经度,纬度) (经度,纬度) ... color 颜色

`

    for (const area of areaSelections.value) {
      const pointsStr = area.points?.map(p => `(${p.lng.toFixed(4)},${p.lat.toFixed(4)})`).join(' ') || ''
      const colorStr = area.color ? `color ${area.color}` : ''
      code += `area ${area.name} points ${pointsStr} ${colorStr}\n`
    }

    areasNode.code = code
  }

  function parseAreasFromCode(code: string): AreaSelection[] {
    const areas: AreaSelection[] = []
    const lines = code.split('\n').filter(line => {
      const trimmed = line.trim()
      return trimmed && !trimmed.startsWith('#')
    })

    for (const line of lines) {
      const match = line.match(/area\s+(\S+)\s+points\s+([\d.,\s()]+)(?:\s+color\s+(.+))?/)
      if (match) {
        const name = match[1]
        const pointsStr = match[2]
        const color = match[3] || 'rgba(0, 170, 255, 0.3)'

        const pointMatches = pointsStr.matchAll(/\(([-\d.]+),([-\d.]+)\)/g)
        const points: { lng: number; lat: number }[] = []
        for (const pm of pointMatches) {
          points.push({
            lng: parseFloat(pm[1]),
            lat: parseFloat(pm[2])
          })
        }

        if (points.length >= 3) {
          areas.push({
            id: `area_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
            name,
            points,
            color
          })
        }
      }
    }

    return areas
  }

  function removeAreaSelection(id: string) {
    const index = areaSelections.value.findIndex(a => a.id === id)
    if (index !== -1) {
      areaSelections.value.splice(index, 1)
    }
  }

  function setSimulationTime(time: number) {
    simulationTime.value = time
  }

  function setSimulationSpeed(speed: number) {
    simulationSpeed.value = speed
  }

  function togglePause() {
    isPaused.value = !isPaused.value
  }

  function initFromCode() {
    syncFromCode()
  }

  // DIS 实体数据更新
  function updateDISEntities(entities: DISEntity[]) {
    disEntities.value = entities
  }

  function clearDISEntities() {
    disEntities.value = []
  }

  const currentTrackPoints = ref<{ lng: number; lat: number; alt: number }[]>([])
  const currentTrackModelId = ref<string | null>(null)
  const currentTrackSpeed = ref<number>(300)
  const savedRouteFileId = ref<string | null>(null)

  function resetScenarioEditorState() {
    currentScenarioId.value = null
    fileTree.value = cloneFileTree(initialFileTreeSnapshot)
    selectedTreeNodeId.value = 'main'
    activeFileId.value = 'main'
    sceneModels.value = []
    areaSelections.value = []
    selectedModelId.value = null
    highlightedCodeBlock.value = null
    toolMode.value = 'none'
    currentTrackPoints.value = []
    currentTrackModelId.value = null
    currentTrackSpeed.value = 300
    savedRouteFileId.value = null
  }

  function setCurrentTrackSpeed(speed: number) {
    if (!Number.isFinite(speed)) return
    const normalized = Math.max(1, Math.round(speed))
    currentTrackSpeed.value = normalized
  }

  function addTrackPoint(lng: number, lat: number, alt: number) {
    currentTrackPoints.value.push({ lng, lat, alt })
  }

  function clearTrackPoints() {
    currentTrackPoints.value = []
    currentTrackModelId.value = null
  }

  function finalizeTrack(modelId: string) {
    currentTrackModelId.value = modelId
  }

  function saveTrack(): string | null {
    if (currentTrackPoints.value.length < 2) return null
    const allFiles = getAllFiles()
    const fallbackPlatformFile = allFiles.find(f =>
      f.type === 'file' && f.path &&
      f.path.startsWith('platform/')
    )
    const platformFile = currentTrackModelId.value
      ? allFiles.find(f => f.id === currentTrackModelId.value) || fallbackPlatformFile
      : fallbackPlatformFile
    if (!platformFile) return null

    syncRouteToFile(platformFile.id)

    // Force trigger for same file id on repeated saves
    savedRouteFileId.value = null
    savedRouteFileId.value = platformFile.id
    clearTrackPoints()
    return platformFile.id
  }

  function syncRouteToFile(modelId: string) {
    const node = findNodeById(modelId)
    if (!node || !node.code) return
    const points = currentTrackPoints.value
    if (points.length === 0) return

    let routeBlock = 'route\n'
    const speedValue = Math.max(1, Math.round(currentTrackSpeed.value || 0))
    for (const pt of points) {
      const latDir = pt.lat >= 0 ? 'n' : 's'
      const lngDir = pt.lng >= 0 ? 'e' : 'w'
      const latValue = Math.abs(pt.lat).toFixed(4)
      const lngValue = Math.abs(pt.lng).toFixed(4)
      routeBlock += `  position ${latValue}${latDir} ${lngValue}${lngDir} altitude ${pt.alt} ft\n`
      routeBlock += `    speed ${speedValue} kts\n`
    }
    routeBlock += 'end_route\n'

    const existingCode = node.code
    if (/route\s*[\r\n]+[\s\S]*?end_route/.test(existingCode)) {
      node.code = existingCode.replace(/route\s*[\r\n]+[\s\S]*?end_route\s*/m, routeBlock)
    } else if (existingCode.includes('end_platform')) {
      node.code = existingCode.replace('end_platform', `${routeBlock}end_platform`)
    } else {
      node.code = existingCode + '\n' + routeBlock
    }
  }

  function parseRouteFromCode(code: string): { lng: number; lat: number; alt: number }[] {
    const points: { lng: number; lat: number; alt: number }[] = []
    const routeMatch = code.match(/route\s*\r?\n([\s\S]*?)end_route/i)
    if (!routeMatch) return points

    const toDirectionalDegrees = (token: string, axis: 'lat' | 'lon'): number | null => {
      const normalized = token.trim().toLowerCase()
      const dirMatch = normalized.match(/^([+-]?\d+(?:\.\d+)?)([nsew])$/i)
      if (dirMatch) {
        const value = parseFloat(dirMatch[1])
        const dir = dirMatch[2].toLowerCase()
        if (Number.isNaN(value)) return null
        if (axis === 'lat' && (dir === 'n' || dir === 's')) return dir === 's' ? -Math.abs(value) : Math.abs(value)
        if (axis === 'lon' && (dir === 'e' || dir === 'w')) return dir === 'w' ? -Math.abs(value) : Math.abs(value)
        return null
      }

      const dmsMatch = normalized.match(/^(\d{1,3}):(\d{1,2}):(\d{1,2}(?:\.\d+)?)([nsew])$/i)
      if (dmsMatch) {
        const deg = parseFloat(dmsMatch[1])
        const min = parseFloat(dmsMatch[2])
        const sec = parseFloat(dmsMatch[3])
        const dir = dmsMatch[4].toLowerCase()
        if ([deg, min, sec].some(v => Number.isNaN(v))) return null
        const value = deg + min / 60 + sec / 3600
        if (axis === 'lat' && (dir === 'n' || dir === 's')) return dir === 's' ? -Math.abs(value) : Math.abs(value)
        if (axis === 'lon' && (dir === 'e' || dir === 'w')) return dir === 'w' ? -Math.abs(value) : Math.abs(value)
        return null
      }

      const signed = parseFloat(normalized)
      return Number.isNaN(signed) ? null : signed
    }

    const routeLines = routeMatch[1].split('\n')
    for (const rawLine of routeLines) {
      const line = rawLine.trim()
      if (!line || !line.toLowerCase().startsWith('position')) continue
      const tokens = line.split(/\s+/)
      if (tokens.length < 3) continue

      const lat = toDirectionalDegrees(tokens[1], 'lat')
      const lng = toDirectionalDegrees(tokens[2], 'lon')
      if (lat === null || lng === null) continue

      const altMatch = line.match(/altitude\s+([+-]?\d+(?:\.\d+)?)/i)
      const alt = altMatch ? parseFloat(altMatch[1]) : 0
      points.push({ lng, lat, alt })
    }
    return points
  }

  return {
    storeId,
    currentScenarioId,
    currentSimulationId,
    simulationStatus,
    disEntities,
    sceneModels,
    files,
    fileTree,
    selectedTreeNodeId,
    activeFileId,
    activeFile,
    code,
    allCode,
    selectedModelId,
    highlightedCodeBlock,
    isRunning,
    selectedModel,
    toolMode,
    areaSelections,
    simulationTime,
    simulationSpeed,
    isPaused,
    addFile,
    closeFile,
    setActiveFile,
    updateFileCode,
    addModel,
    removeModel,
    updateModel,
    selectModel,
    setHighlightedBlock,
    setRunning,
    clearScene,
    syncFromCode,
    parseCodeToModels,
    findNodeById,
    findFolderByName,
    findFolderByPath,
    toggleFolder,
    addFileNode,
    deleteFileNode,
    renameFileNode,
    setSelectedTreeNode,
    addModelWithFile,
    getAllFiles,
    setToolMode,
    addAreaSelection,
    removeAreaSelection,
    syncAreasToCode,
    parseAreasFromCode,
    setSimulationTime,
    setSimulationSpeed,
    togglePause,
    initFromCode,
    findFileByPath,
    updateDISEntities,
    clearDISEntities,
    currentTrackPoints,
    currentTrackModelId,
    currentTrackSpeed,
    setCurrentTrackSpeed,
    addTrackPoint,
    clearTrackPoints,
    finalizeTrack,
    syncRouteToFile,
    parseRouteFromCode,
    saveTrack,
    savedRouteFileId,
    resetScenarioEditorState,
  }
})

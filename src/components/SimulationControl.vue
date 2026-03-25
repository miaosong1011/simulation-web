<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { Client } from '@stomp/stompjs'
import { useSimulationStore } from '@/stores/simulation'
import { simulationApi, WS_URL, STOMP_URL, DIS_TOPIC } from '@/api/client'
import type { DISEntity } from '@/types'

const store = useSimulationStore()

const ws = ref<WebSocket | null>(null)
const stompClient = ref<Client | null>(null)
const isConnected = ref(false)
const isStompConnected = ref(false)
const totalDuration = ref(100)
const currentProgress = ref(0)
const entityCount = ref(0)

const speedOptions = [
  { label: '0.5x', value: 0.5 },
  { label: '1x', value: 1 },
  { label: '2x', value: 2 },
  { label: '4x', value: 4 }
]

const statusText = computed(() => {
  const statusMap: Record<string, string> = {
    INIT: '就绪',
    RUNNING: '运行中',
    PAUSED: '已暂停',
    STOPPED: '已停止',
    FINISHED: '已完成'
  }
  return statusMap[store.simulationStatus] || store.simulationStatus
})

const progressPercent = computed(() => {
  if (totalDuration.value === 0) return 0
  return (currentProgress.value / totalDuration.value) * 100
})

const formattedTime = computed(() => {
  const current = Math.floor(currentProgress.value)
  const total = Math.floor(totalDuration.value)
  const formatTime = (t: number) => {
    const mins = Math.floor(t / 60)
    const secs = t % 60
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`
  }
  return `${formatTime(current)} / ${formatTime(total)}`
})

// ==================== WebSocket 仿真控制连接 ====================

function connectSimulationWS() {
  try {
    ws.value = new WebSocket(WS_URL)

    ws.value.onopen = () => {
      isConnected.value = true
      console.log('Simulation WebSocket connected')
    }

    ws.value.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data)
        handleSimulationMessage(data)
      } catch (e) {
        console.error('Failed to parse WebSocket message:', e)
      }
    }

    ws.value.onclose = () => {
      isConnected.value = false
      console.log('Simulation WebSocket disconnected')
    }

    ws.value.onerror = () => {
      isConnected.value = false
    }
  } catch (error) {
    console.error('Failed to connect Simulation WebSocket:', error)
  }
}

function handleSimulationMessage(data: any) {
  switch (data.type) {
    case 'connected':
      console.log('Server confirmed connection:', data.message)
      break
    case 'started':
      store.simulationStatus = 'RUNNING'
      store.setRunning(true)
      currentProgress.value = 0
      break
    case 'paused':
      store.simulationStatus = 'PAUSED'
      break
    case 'resumed':
      store.simulationStatus = 'RUNNING'
      break
    case 'stopped':
      store.simulationStatus = 'STOPPED'
      store.setRunning(false)
      break
    case 'complete':
      store.simulationStatus = 'FINISHED'
      store.setRunning(false)
      currentProgress.value = totalDuration.value
      break
    case 'update':
      if (data.progress !== undefined) {
        currentProgress.value = data.progress
        store.setSimulationTime(data.progress)
      }
      break
    case 'speed':
      if (data.speed !== undefined) {
        store.setSimulationSpeed(data.speed)
      }
      break
  }
}

function disconnectSimulationWS() {
  if (ws.value) {
    ws.value.close()
    ws.value = null
    isConnected.value = false
  }
}

// ==================== STOMP DIS 数据订阅 ====================

function connectSTOMP() {
  stompClient.value = new Client({
    brokerURL: STOMP_URL,
    reconnectDelay: 5000,
    onConnect: () => {
      isStompConnected.value = true
      console.log('STOMP connected')

      stompClient.value?.subscribe(DIS_TOPIC, (message) => {
        try {
          const data = JSON.parse(message.body)
          handleDISMessage(data)
        } catch (e) {
          console.error('Failed to parse STOMP message:', e)
        }
      })
    },
    onDisconnect: () => {
      isStompConnected.value = false
    },
    onStompError: (frame) => {
      console.error('STOMP error:', frame)
    }
  })

  stompClient.value.activate()
}

function handleDISMessage(data: any) {
  if (data.type === 'entity_update') {
    // 单个实体更新
    const entity: DISEntity = data
    const existing = store.disEntities.findIndex(e => e.entityId === entity.entityId)
    if (existing !== -1) {
      store.disEntities[existing] = entity
    } else {
      store.disEntities.push(entity)
    }
    entityCount.value = store.disEntities.length
  } else if (data.type === 'entities_list') {
    // 全量实体列表
    store.updateDISEntities(data.data || [])
    entityCount.value = data.count || 0
  }
}

function disconnectSTOMP() {
  if (stompClient.value) {
    stompClient.value.deactivate()
    stompClient.value = null
    isStompConnected.value = false
  }
}

// ==================== 仿真控制操作 ====================

async function startSimulation() {
  if (!store.currentScenarioId) {
    alert('请先保存想定')
    return
  }

  try {
    if (!isConnected.value) {
      connectSimulationWS()
      await new Promise(r => setTimeout(r, 500))
    }

    if (!isStompConnected.value) {
      connectSTOMP()
    }

    await simulationApi.start(store.currentScenarioId)
    store.simulationStatus = 'RUNNING'
    store.setRunning(true)

  } catch (e: any) {
    console.error('启动仿真失败:', e)
    alert('启动仿真失败: ' + (e.message || e))
  }
}

function handlePlayClick() {
  if (!store.isRunning) {
    startSimulation()
  } else if (store.simulationStatus === 'PAUSED') {
    resumeSimulation()
  } else {
    pauseSimulation()
  }
}

async function pauseSimulation() {
  if (!store.currentSimulationId) return
  try {
    await simulationApi.pause()
    store.simulationStatus = 'PAUSED'
  } catch (e: any) {
    console.error('暂停失败:', e)
  }
}

async function resumeSimulation() {
  if (!store.currentSimulationId) return
  try {
    await simulationApi.resume()
    store.simulationStatus = 'RUNNING'
  } catch (e: any) {
    console.error('恢复失败:', e)
  }
}

async function stopSimulation() {
  if (!store.currentSimulationId) return
  try {
    await simulationApi.stop()
    store.simulationStatus = 'STOPPED'
    store.setRunning(false)
  } catch (e: any) {
    console.error('停止失败:', e)
  }
}

function changeSpeed(speed: number) {
  store.setSimulationSpeed(speed)
  if (ws.value && ws.value.readyState === WebSocket.OPEN) {
    ws.value.send(JSON.stringify({ type: 'speed', speed }))
  }
}

function handleProgressChange(event: Event) {
  const target = event.target as HTMLInputElement
  const value = parseFloat(target.value)
  currentProgress.value = value
  store.setSimulationTime(value)
  if (ws.value && ws.value.readyState === WebSocket.OPEN) {
    ws.value.send(JSON.stringify({ type: 'seek', progress: value }))
  }
}

onMounted(() => {
  connectSimulationWS()
  // 检查是否有正在运行的仿真
  simulationApi.current().then(res => {
    const current = res.data.data
    if (current) {
      store.currentSimulationId = current.id
      store.simulationStatus = current.status
      if (current.status === 'RUNNING') {
        store.setRunning(true)
        connectSTOMP()
      }
    }
  }).catch(() => {})
})

onUnmounted(() => {
  disconnectSimulationWS()
  disconnectSTOMP()
})
</script>

<template>
  <div class="simulation-control">
    <div class="control-left">
      <button
        class="control-btn play-btn"
        @click="handlePlayClick"
      >
        <span v-if="!store.isRunning">▶ 开始仿真</span>
        <span v-else-if="store.simulationStatus === 'PAUSED'">▶ 继续</span>
        <span v-else>⏸ 暂停</span>
      </button>

      <button
        v-if="store.isRunning"
        class="control-btn stop-btn"
        @click="stopSimulation"
      >
        ⏹ 停止
      </button>
    </div>

    <div class="control-center">
      <div class="progress-container">
        <input
          type="range"
          class="progress-slider"
          min="0"
          :max="totalDuration"
          :value="currentProgress"
          @input="handleProgressChange"
        />
        <div class="progress-bar" :style="{ width: progressPercent + '%' }"></div>
      </div>
      <div class="time-display">{{ formattedTime }}</div>
    </div>

    <div class="control-right">
      <div class="speed-control">
        <span class="speed-label">倍速:</span>
        <div class="speed-buttons">
          <button
            v-for="option in speedOptions"
            :key="option.value"
            class="speed-btn"
            :class="{ active: store.simulationSpeed === option.value }"
            @click="changeSpeed(option.value)"
          >
            {{ option.label }}
          </button>
        </div>
      </div>

      <div class="status-info">
        <span class="status-badge" :class="store.simulationStatus.toLowerCase()">
          {{ statusText }}
        </span>
        <span v-if="entityCount > 0" class="entity-count">
          {{ entityCount }} 实体
        </span>
      </div>

      <div class="connection-status">
        <span class="status-dot" :class="{ connected: isConnected }"></span>
        <span class="status-text">{{ isConnected ? 'WS' : '断开' }}</span>
        <span class="status-dot" :class="{ connected: isStompConnected }"></span>
        <span class="status-text">{{ isStompConnected ? 'DIS' : '' }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.simulation-control {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 20px;
  background: #1e1e1e;
  border-top: 1px solid #333;
  gap: 20px;
}

.control-left {
  display: flex;
  gap: 8px;
  flex-shrink: 0;
}

.control-btn {
  padding: 8px 16px;
  border: none;
  border-radius: 4px;
  cursor: pointer;
  font-size: 13px;
  transition: all 0.2s;
}

.play-btn {
  background: #4caf50;
  color: white;
}

.play-btn:hover {
  background: #45a049;
}

.stop-btn {
  background: #f44336;
  color: white;
}

.stop-btn:hover {
  background: #da190b;
}

.control-center {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.progress-container {
  flex: 1;
  position: relative;
  height: 6px;
  background: #3d3d3d;
  border-radius: 3px;
  overflow: hidden;
}

.progress-slider {
  position: absolute;
  width: 100%;
  height: 100%;
  opacity: 0;
  cursor: pointer;
  z-index: 2;
}

.progress-bar {
  position: absolute;
  height: 100%;
  background: linear-gradient(90deg, #4caf50, #8bc34a);
  border-radius: 3px;
  transition: width 0.1s linear;
}

.time-display {
  font-size: 12px;
  color: #969696;
  white-space: nowrap;
  min-width: 90px;
  text-align: center;
}

.control-right {
  display: flex;
  align-items: center;
  gap: 16px;
  flex-shrink: 0;
}

.speed-control {
  display: flex;
  align-items: center;
  gap: 8px;
}

.speed-label {
  font-size: 12px;
  color: #969696;
}

.speed-buttons {
  display: flex;
  gap: 4px;
}

.speed-btn {
  padding: 4px 8px;
  background: #2d2d2d;
  border: 1px solid #3d3d3d;
  border-radius: 3px;
  color: #cccccc;
  font-size: 11px;
  cursor: pointer;
  transition: all 0.2s;
}

.speed-btn:hover {
  background: #3d3d3d;
}

.speed-btn.active {
  background: #0e639c;
  border-color: #1177bb;
  color: white;
}

.status-info {
  display: flex;
  align-items: center;
  gap: 8px;
}

.status-badge {
  font-size: 11px;
  padding: 3px 8px;
  border-radius: 8px;
  border: 1px solid;
}

.status-badge.init { background: #2d2d3d; border-color: #3d3d4d; color: #999; }
.status-badge.running { background: #1b3a1b; border-color: #4caf50; color: #4caf50; }
.status-badge.paused { background: #3a3a1b; border-color: #ff9800; color: #ff9800; }
.status-badge.stopped { background: #3a1b1b; border-color: #f44336; color: #f44336; }
.status-badge.finished { background: #1b2a3a; border-color: #2196f3; color: #2196f3; }

.entity-count {
  font-size: 11px;
  color: #8bc34a;
}

.connection-status {
  display: flex;
  align-items: center;
  gap: 4px;
}

.status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #f44336;
}

.status-dot.connected {
  background: #4caf50;
}

.status-text {
  font-size: 10px;
  color: #969696;
  margin-right: 6px;
}
</style>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { scenarioApi, simulationApi } from '@/api/client'
import type { Scenario } from '@/types'

const router = useRouter()
const scenarios = ref<Scenario[]>([])
const loading = ref(false)
const showCreateDialog = ref(false)
const newScenario = ref({ name: '', description: '' })

async function loadScenarios() {
  loading.value = true
  try {
    const res = await scenarioApi.list()
    scenarios.value = res.data.data || []
  } catch (e: any) {
    console.error('加载想定列表失败:', e)
  } finally {
    loading.value = false
  }
}

async function createScenario() {
  if (!newScenario.value.name.trim()) return
  try {
    const res = await scenarioApi.create({
      name: newScenario.value.name,
      description: newScenario.value.description,
      configJson: JSON.stringify({ platforms: [], settings: {} }),
      status: 1
    })
    showCreateDialog.value = false
    newScenario.value = { name: '', description: '' }
    const created = res.data.data
    if (created?.id) {
      router.push(`/scenario/${created.id}`)
    } else {
      await loadScenarios()
    }
  } catch (e: any) {
    alert('创建失败: ' + (e.message || e))
  }
}

async function deleteScenario(id: number) {
  if (!confirm('确认删除该想定？')) return
  try {
    const currentRes = await simulationApi.current()
    const payload = currentRes.data
    const data = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload.data : null
    const stateRaw = data && typeof data === 'object' && !Array.isArray(data) ? data.state : undefined
    const state = typeof stateRaw === 'string' ? stateRaw.trim() : ''
    const normalizedState = state.toUpperCase()

    if (normalizedState !== 'STOPPED') {
      alert(`当前仿真状态为 ${state || 'UNKNOWN'}，仅 STOPPED 状态允许删除`)
      return
    }

    await scenarioApi.delete(id)
    await loadScenarios()
  } catch (e: any) {
    alert('删除失败: ' + (e.message || e))
  }
}

function openScenario(id: number) {
  router.push(`/scenario/${id}`)
}

function formatDate(dateStr: string) {
  if (!dateStr) return '-'
  return new Date(dateStr).toLocaleString('zh-CN')
}

onMounted(() => {
  loadScenarios()
})
</script>

<template>
  <div class="scenario-page">
    <div class="page-header">
      <h1>想定管理</h1>
      <p class="subtitle">管理仿真想定场景，创建和编辑兵力部署方案</p>
      <button class="btn-primary" @click="showCreateDialog = true">
        + 新建想定
      </button>
    </div>

    <div v-if="loading" class="loading">加载中...</div>

    <div v-else-if="scenarios.length === 0" class="empty-state">
      <div class="empty-icon">📋</div>
      <p>暂无想定数据</p>
      <button class="btn-primary" @click="showCreateDialog = true">创建第一个想定</button>
    </div>

    <div v-else class="scenario-grid">
      <div
        v-for="scenario in scenarios"
        :key="scenario.id"
        class="scenario-card"
        @click="openScenario(scenario.id)"
      >
        <div class="card-header">
          <span class="card-icon">🗺️</span>
          <span class="card-id">#{{ scenario.id }}</span>
        </div>
        <h3 class="card-title">{{ scenario.name }}</h3>
        <p class="card-desc">{{ scenario.description || '暂无描述' }}</p>
        <div class="card-footer">
          <span class="card-time">{{ formatDate(scenario.createdAt) }}</span>
          <div class="card-actions" @click.stop>
            <button class="btn-icon" title="编辑" @click="openScenario(scenario.id)">✏️</button>
            <button class="btn-icon btn-danger" title="删除" @click="deleteScenario(scenario.id)">🗑️</button>
          </div>
        </div>
      </div>
    </div>

    <!-- 创建对话框 -->
    <div v-if="showCreateDialog" class="dialog-overlay" @click.self="showCreateDialog = false">
      <div class="dialog">
        <h2>新建想定</h2>
        <div class="form-group">
          <label>想定名称</label>
          <input
            v-model="newScenario.name"
            type="text"
            placeholder="输入想定名称"
            @keyup.enter="createScenario"
          />
        </div>
        <div class="form-group">
          <label>描述</label>
          <textarea
            v-model="newScenario.description"
            placeholder="输入描述（可选）"
            rows="3"
          ></textarea>
        </div>
        <div class="dialog-actions">
          <button class="btn-secondary" @click="showCreateDialog = false">取消</button>
          <button class="btn-primary" @click="createScenario" :disabled="!newScenario.name.trim()">创建</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.scenario-page {
  height: 100%;
  padding: 32px 48px;
  overflow-y: auto;
  background: #141420;
  color: #e0e0e0;
}

.page-header {
  margin-bottom: 32px;
}

.page-header h1 {
  font-size: 24px;
  font-weight: 700;
  margin-bottom: 8px;
}

.subtitle {
  color: #888;
  font-size: 14px;
  margin-bottom: 20px;
}

.btn-primary {
  padding: 10px 20px;
  background: #0e639c;
  color: #fff;
  border: none;
  border-radius: 6px;
  cursor: pointer;
  font-size: 14px;
  transition: background 0.2s;
}

.btn-primary:hover {
  background: #1177bb;
}

.btn-primary:disabled {
  background: #555;
  cursor: not-allowed;
}

.btn-secondary {
  padding: 10px 20px;
  background: #3d3d3d;
  color: #ccc;
  border: none;
  border-radius: 6px;
  cursor: pointer;
  font-size: 14px;
}

.btn-secondary:hover {
  background: #4d4d4d;
}

.loading {
  text-align: center;
  padding: 60px;
  color: #888;
  font-size: 16px;
}

.empty-state {
  text-align: center;
  padding: 80px 20px;
}

.empty-icon {
  font-size: 48px;
  margin-bottom: 16px;
}

.empty-state p {
  color: #888;
  margin-bottom: 20px;
}

.scenario-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
  gap: 20px;
}

.scenario-card {
  background: #1e1e2e;
  border: 1px solid #2d2d3d;
  border-radius: 12px;
  padding: 20px;
  cursor: pointer;
  transition: all 0.2s;
}

.scenario-card:hover {
  border-color: #0e639c;
  transform: translateY(-2px);
  box-shadow: 0 4px 20px rgba(0, 0, 0, 0.3);
}

.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}

.card-icon {
  font-size: 24px;
}

.card-id {
  font-size: 12px;
  color: #666;
}

.card-title {
  font-size: 16px;
  font-weight: 600;
  margin-bottom: 8px;
  color: #e0e0e0;
}

.card-desc {
  font-size: 13px;
  color: #888;
  margin-bottom: 16px;
  line-height: 1.5;
  overflow: hidden;
  text-overflow: ellipsis;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.card-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-top: 1px solid #2d2d3d;
  padding-top: 12px;
}

.card-time {
  font-size: 12px;
  color: #666;
}

.card-actions {
  display: flex;
  gap: 4px;
}

.btn-icon {
  width: 32px;
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  border: 1px solid #3d3d3d;
  border-radius: 6px;
  cursor: pointer;
  font-size: 14px;
  transition: all 0.2s;
}

.btn-icon:hover {
  background: #2d2d3d;
}

.btn-icon.btn-danger:hover {
  background: #4a2020;
  border-color: #f44336;
}

.dialog-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.6);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
}

.dialog {
  background: #1e1e2e;
  border: 1px solid #3d3d3d;
  border-radius: 12px;
  padding: 28px;
  width: 440px;
  max-width: 90vw;
}

.dialog h2 {
  font-size: 18px;
  margin-bottom: 20px;
  color: #e0e0e0;
}

.form-group {
  margin-bottom: 16px;
}

.form-group label {
  display: block;
  font-size: 13px;
  color: #999;
  margin-bottom: 6px;
}

.form-group input,
.form-group textarea {
  width: 100%;
  padding: 10px 12px;
  background: #2d2d3d;
  border: 1px solid #3d3d4d;
  border-radius: 6px;
  color: #e0e0e0;
  font-size: 14px;
  box-sizing: border-box;
}

.form-group input:focus,
.form-group textarea:focus {
  outline: none;
  border-color: #0e639c;
}

.form-group textarea {
  resize: vertical;
  font-family: inherit;
}

.dialog-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 24px;
}
</style>

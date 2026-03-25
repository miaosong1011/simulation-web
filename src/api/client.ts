import axios from 'axios'

// REST via Vite proxy (same origin in dev/prod)
const client = axios.create({
  baseURL: '',
  timeout: 15000,
  headers: {
    'Content-Type': 'application/json'
  }
})

// 统一响应拦截：提取 data 字段
client.interceptors.response.use(
  (response) => {
    const body = response.data
    if (body && body.success === false) {
      return Promise.reject(new Error(body.message || '请求失败'))
    }
    return response
  },
  (error) => {
    return Promise.reject(error)
  }
)

// ==================== 仿真控制 API ====================
// 文档定义: POST /api/simulation/start?scenarioId=X  POST /api/simulation/stop
export const simulationApi = {
  start: (scenarioId: number) => client.post(`/api/simulation/start?scenarioId=${scenarioId}`),
  stop: () => client.post('/api/simulation/stop'),
  pause: () => client.post('/api/simulation/pause'),
  resume: () => client.post('/api/simulation/resume'),
  current: () => client.get('/api/simulation/current'),
  runtime: () => client.get('/api/simulation/runtime'),
}

// ==================== 想定管理 API ====================
export const scenarioApi = {
  create: (data: { name: string; description?: string; configJson?: string; status?: number }) =>
    client.post('/api/scenario/create', data),
  list: () => client.get('/api/scenario/list'),
  get: (id: number) => client.get(`/api/scenario/get/${id}`),
  update: (data: { id: number; name?: string; description?: string; configJson?: string }) =>
    client.post('/api/scenario/update', data),
  delete: (id: number) => client.post(`/api/scenario/delete/${id}`),
}

// ==================== 模型库 API ====================
export const modelApi = {
  categories: () => client.get('/api/model/categories'),
  types: (categoryId?: number) => 
    client.get('/api/model/types', { params: { categoryId } }),
  type: (id: number) => client.get(`/api/model/types/${id}`),
}

// WebSocket 地址（同源，dev 通过 Vite proxy 转发）
export const WS_URL = `ws://${window.location.host}/simulation`
export const STOMP_URL = `ws://${window.location.host}/simulation`
export const SOCKJS_URL = `${window.location.origin}/simulation`
export const DIS_TOPIC = '/topic/dis/entities'

export { client }

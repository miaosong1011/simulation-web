import { createRouter, createWebHistory } from 'vue-router'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      name: 'scenarios',
      component: () => import('@/views/ScenarioList.vue'),
      meta: { title: '想定管理' }
    },
    {
      path: '/scenario/:id',
      name: 'scenario-editor',
      component: () => import('@/views/ScenarioEditor.vue'),
      meta: { title: '想定编辑' }
    },
    {
      path: '/models',
      name: 'models',
      component: () => import('@/views/ModelLibrary.vue'),
      meta: { title: '模型库' }
    },
    {
      path: '/simulation',
      name: 'simulation-list',
      component: () => import('@/views/SimulationList.vue'),
      meta: { title: '仿真列表' }
    },
    {
      path: '/simulation/:id',
      name: 'simulation-view',
      component: () => import('@/views/SimulationView.vue'),
      meta: { title: '仿真推演' }
    }
  ]
})

export default router

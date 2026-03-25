import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { modelApi } from '@/api/client'
import type { ModelCategory, ModelType } from '@/types'

export const useModelLibraryStore = defineStore('modelLibrary', () => {
  const categories = ref<ModelCategory[]>([])
  const types = ref<ModelType[]>([])
  const loading = ref(false)
  const loaded = ref(false)
  
  const selectedCategoryId = ref<number | null>(null)
  const selectedTypeId = ref<number | null>(null)
  const expandedCategoryIds = ref<Set<number>>(new Set())
  const currentTypeDetail = ref<ModelType | null>(null)

  const models = computed(() => types.value)

  const selectedCategory = computed(() => {
    if (!selectedCategoryId.value) return null
    return categories.value.find(c => c.id === selectedCategoryId.value) || null
  })

  const selectedType = computed(() => {
    if (!selectedTypeId.value) return null
    return types.value.find(t => t.id === selectedTypeId.value) || null
  })

  const typesByCategory = computed(() => {
    const map: Record<number, ModelType[]> = {}
    for (const t of types.value) {
      if (!map[t.categoryId]) map[t.categoryId] = []
      map[t.categoryId].push(t)
    }
    return map
  })

  const getTypesByCategory = (categoryId: number): ModelType[] => {
    return typesByCategory.value[categoryId] || []
  }

  async function loadCategories() {
    loading.value = true
    try {
      const res = await modelApi.categories()
      if (res.data.success) {
        categories.value = res.data.data || []
      }
    } catch (e) {
      console.error('加载分类失败:', e)
    } finally {
      loading.value = false
    }
  }

  async function loadAllTypes() {
    loading.value = true
    try {
      const res = await modelApi.types()
      if (res.data.success) {
        types.value = res.data.data || []
      }
    } catch (e) {
      console.error('加载类型失败:', e)
    } finally {
      loading.value = false
    }
  }

  async function loadTypesByCategory(categoryId: number) {
    loading.value = true
    try {
      const res = await modelApi.types(categoryId)
      if (res.data.success) {
        const categoryTypes = res.data.data || []
        types.value = [...types.value.filter(t => t.categoryId !== categoryId), ...categoryTypes]
      }
    } catch (e) {
      console.error('加载类型失败:', e)
    } finally {
      loading.value = false
    }
  }

  async function loadTypeDetail(typeId: number) {
    loading.value = true
    try {
      const res = await modelApi.type(typeId)
      if (res.data.success && res.data.data) {
        currentTypeDetail.value = res.data.data
      }
    } catch (e) {
      console.error('加载类型详情失败:', e)
    } finally {
      loading.value = false
    }
  }

  function selectCategory(categoryId: number | null) {
    selectedCategoryId.value = categoryId
    selectedTypeId.value = null
    currentTypeDetail.value = null
  }

  function selectType(typeId: number | null) {
    selectedTypeId.value = typeId
    if (typeId) {
      loadTypeDetail(typeId)
    } else {
      currentTypeDetail.value = null
    }
  }

  function toggleCategoryExpanded(categoryId: number) {
    if (expandedCategoryIds.value.has(categoryId)) {
      expandedCategoryIds.value.delete(categoryId)
    } else {
      expandedCategoryIds.value.add(categoryId)
    }
  }

  function isCategoryExpanded(categoryId: number): boolean {
    return expandedCategoryIds.value.has(categoryId)
  }

  async function init() {
    await loadCategories()
    await loadAllTypes()
    loaded.value = true
  }

  async function loadModels() {
    await init()
  }

  return {
    categories,
    types,
    models,
    loading,
    loaded,
    selectedCategoryId,
    selectedTypeId,
    expandedCategoryIds,
    currentTypeDetail,
    selectedCategory,
    selectedType,
    typesByCategory,
    getTypesByCategory,
    loadCategories,
    loadAllTypes,
    loadTypesByCategory,
    loadTypeDetail,
    loadModels,
    selectCategory,
    selectType,
    toggleCategoryExpanded,
    isCategoryExpanded,
    init
  }
})

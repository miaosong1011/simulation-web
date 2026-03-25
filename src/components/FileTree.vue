<script setup lang="ts">
import { useSimulationStore } from '@/stores/simulation'
import type { FileNode } from '@/types'

const store = useSimulationStore()

function handleClick(node: FileNode) {
  if (node.type === 'folder') {
    store.toggleFolder(node.id)
  } else {
    store.setSelectedTreeNode(node.id)
    store.setActiveFile(node.id)
  }
}

function getContextMenuPosition(event: MouseEvent) {
  event.preventDefault()
}
</script>

<template>
  <div class="file-tree">
    <div class="tree-header">
      <span class="header-title">项目文件</span>
      <div class="header-actions">
        <button class="action-btn" @click="store.addFileNode('root', 'new_file.txt', 'file')" title="新建文件">+</button>
      </div>
    </div>
    <div class="tree-content">
      <template v-for="node in store.fileTree" :key="node.id">
        <div class="tree-node-wrapper">
          <div 
            class="tree-node"
            :class="{ 
              'is-folder': node.type === 'folder',
              'is-file': node.type === 'file',
              'is-selected': node.id === store.selectedTreeNodeId,
              'is-expanded': node.isExpanded
            }"
            @click="handleClick(node)"
            @contextmenu="getContextMenuPosition"
          >
            <span class="node-icon">
              <template v-if="node.type === 'folder'">
                {{ node.isExpanded ? '📂' : '📁' }}
              </template>
              <template v-else>
                📄
              </template>
            </span>
            <span class="node-name">{{ node.name }}</span>
          </div>
          
          <div v-if="node.type === 'folder' && node.isExpanded && node.children" class="tree-children">
            <template v-for="child in node.children" :key="child.id">
              <div 
                class="tree-node child-node"
                :class="{ 
                  'is-folder': child.type === 'folder',
                  'is-file': child.type === 'file',
                  'is-selected': child.id === store.selectedTreeNodeId,
                  'is-expanded': child.isExpanded
                }"
                @click="handleClick(child)"
                @contextmenu="getContextMenuPosition"
              >
                <span class="node-icon">
                  <template v-if="child.type === 'folder'">
                    {{ child.isExpanded ? '📂' : '📁' }}
                  </template>
                  <template v-else>
                    📄
                  </template>
                </span>
                <span class="node-name">{{ child.name }}</span>
              </div>
              
              <div v-if="child.type === 'folder' && child.isExpanded && child.children" class="tree-children">
                <template v-for="grandchild in child.children" :key="grandchild.id">
                  <div 
                    class="tree-node grandchild-node"
                    :class="{ 
                      'is-folder': grandchild.type === 'folder',
                      'is-file': grandchild.type === 'file',
                      'is-selected': grandchild.id === store.selectedTreeNodeId
                    }"
                    @click="handleClick(grandchild)"
                    @contextmenu="getContextMenuPosition"
                  >
                    <span class="node-icon">
                      <template v-if="grandchild.type === 'folder'">
                        {{ grandchild.isExpanded ? '📂' : '📁' }}
                      </template>
                      <template v-else>
                        📄
                      </template>
                    </span>
                    <span class="node-name">{{ grandchild.name }}</span>
                  </div>
                </template>
              </div>
            </template>
          </div>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.file-tree {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: #252526;
  border-bottom: 1px solid #333;
}

.tree-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 12px;
  background: #2d2d2d;
  border-bottom: 1px solid #1e1e1e;
}

.header-title {
  font-size: 12px;
  font-weight: 600;
  color: #969696;
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.header-actions {
  display: flex;
  gap: 4px;
}

.action-btn {
  width: 20px;
  height: 20px;
  padding: 0;
  background: transparent;
  border: none;
  color: #969696;
  cursor: pointer;
  font-size: 14px;
  border-radius: 3px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.action-btn:hover {
  background: #3d3d3d;
  color: #fff;
}

.tree-content {
  flex: 1;
  overflow-y: auto;
  padding: 4px 0;
}

.tree-node-wrapper {
  width: 100%;
}

.tree-node {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 12px;
  cursor: pointer;
  transition: background 0.1s;
  user-select: none;
}

.tree-node:hover {
  background: #2a2d2e;
}

.tree-node.is-selected {
  background: #37373d;
}

.tree-node.child-node {
  padding-left: 28px;
}

.tree-node.grandchild-node {
  padding-left: 44px;
}

.node-icon {
  font-size: 14px;
  flex-shrink: 0;
}

.node-name {
  font-size: 13px;
  color: #cccccc;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tree-children {
  width: 100%;
}
</style>

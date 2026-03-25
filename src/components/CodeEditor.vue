<script setup lang="ts">
import { ref, watch, shallowRef } from 'vue'
import { VueMonacoEditor } from '@guolao/vue-monaco-editor'
import { useSimulationStore } from '@/stores/simulation'
import { Button } from '@/components/ui/button'
import FileTree from './FileTree.vue'

const store = useSimulationStore()
const editorRef = shallowRef()
const monacoRef = shallowRef()
const isDrawerOpen = ref(true)

const editorOptions = {
  theme: 'vs-dark',
  fontSize: 14,
  lineNumbers: 'on' as const,
  minimap: { enabled: false },
  scrollBeyondLastLine: false,
  automaticLayout: true,
  tabSize: 2,
  wordWrap: 'on' as const,
  padding: { top: 16 },
  folding: true,
  links: true,
  contextmenu: true
}

function handleMount(editor: any, monaco: any) {
  editorRef.value = editor
  monacoRef.value = monaco

  monaco.languages.register({ id: 'simulation-dsl' })

  const dslKeywords = [
    'include_once', 'platform', 'end_platform', 'platform_type', 'end_platform_type',
    'route', 'end_route', 'position', 'altitude', 'speed', 'heading', 'side', 'label', 'goto',
    'mover', 'end_mover', 'sensor', 'end_sensor', 'processor', 'end_processor',
    'weapon', 'end_weapon', 'dis_interface', 'end_dis_interface', 'xio_interface', 'end_xio_interface',
    'event_output', 'end_event_output', 'event_pipe', 'end_event_pipe', 'execute', 'end_execute',
    'add', 'edit', 'on', 'off', 'clock_rate', 'end_time', 'start_date', 'start_time',
    // legacy simplified DSL still supported
    'plane', 'car', 'building', 'at', 'color', 'fly', 'to', 'delete', 'scale', 'rotate'
  ]
  const dslUnits = ['ft', 'feet', 'm', 'km', 'deg', 'degrees', 'mph', 'km/h', 'knots', 'nm/h', 'kts', 'mach', 'sec', 'min', 's']
  
  monaco.languages.setMonarchTokensProvider('simulation-dsl', {
    keywords: dslKeywords,
    units: dslUnits,
    tokenizer: {
      root: [
        [/include_once/, 'keyword'],
        [/#.*$/, 'comment'],
        [/\b\d{1,3}:\d{1,2}:\d{1,2}(?:\.\d+)?[nsew]\b/i, 'number'],
        [/\b\d+(?:\.\d+)?[nsew]\b/i, 'number'],
        [/\b(km\/h|nm\/h|knots|kts|mph|feet|ft|km|m|deg|degrees|mach|sec|min|s)\b/i, 'type'],
        [/[a-zA-Z_][\w\u4e00-\u9fa5]*/, {
          cases: {
            '@keywords': 'keyword',
            '@units': 'type',
            '@default': 'identifier'
          }
        }],
        [/\d+\.?\d*/, 'number'],
        [/"[^"]*"/, 'string'],
        [/'[^']*'/, 'string'],
        [/[{}()\[\]]/, 'delimiter'],
        [/[=]/, 'operator']
      ]
    }
  })

  function updateImportDecorations() {
    const model = editor.getModel()
    if (!model) return
    
    const text = model.getValue()
    const decorations: any[] = []
    
    const lines = text.split('\n')
    lines.forEach((line: string, index: number) => {
      const match = line.match(/include_once\s+([\w./]+)/)
      if (match) {
        const startCol = match.index! + 1
        const endCol = startCol + match[0].length
        
        decorations.push({
          range: new monaco.Range(index + 1, startCol, index + 1, endCol),
          options: {
            inlineClassName: 'include-link',
            hoverMessage: { value: `跳转到 ${match[1]}` }
          }
        })
      }
    })
    
    decorationIds = editor.deltaDecorations(decorationIds, decorations)
  }

  function isCoordinateToken(token: string, axis: 'lat' | 'lon'): boolean {
    if (!token) return false
    const suffix = axis === 'lat' ? '[ns]' : '[ew]'
    const decimalDirectional = new RegExp(`^[+-]?\\d+(?:\\.\\d+)?${suffix}$`, 'i')
    const dmsDirectional = new RegExp(`^\\d{1,3}:\\d{1,2}:\\d{1,2}(?:\\.\\d+)?${suffix}$`, 'i')
    const signedDecimal = /^[+-]?\d+(?:\.\d+)?$/
    return decimalDirectional.test(token) || dmsDirectional.test(token) || signedDecimal.test(token)
  }

  function validateDslSyntax() {
    const model = editor.getModel()
    if (!model) return
    const markers: any[] = []
    const speedUnits = new Set(['mph', 'km/h', 'knots', 'nm/h', 'kts'])

    const lineCount = model.getLineCount()
    for (let i = 1; i <= lineCount; i++) {
      const raw = model.getLineContent(i)
      const line = raw.trim()
      if (!line || line.startsWith('#')) continue
      const tokens = line.split(/\s+/)

      if (tokens[0] === 'position' && tokens.length >= 3) {
        const latOk = isCoordinateToken(tokens[1], 'lat')
        const lonOk = isCoordinateToken(tokens[2], 'lon')
        if (!latOk || !lonOk) {
          markers.push({
            startLineNumber: i,
            endLineNumber: i,
            startColumn: 1,
            endColumn: raw.length + 1,
            message: 'position 坐标格式应为十进制度+方向后缀、度分秒+方向后缀，或有符号十进制',
            severity: monaco.MarkerSeverity.Warning,
          })
        }
      }

      const altIdx = tokens.indexOf('altitude')
      if (altIdx !== -1 && altIdx + 1 < tokens.length) {
        const altValue = Number(tokens[altIdx + 1])
        const altUnit = tokens[altIdx + 2]?.toLowerCase()
        if (!Number.isFinite(altValue)) {
          markers.push({
            startLineNumber: i,
            endLineNumber: i,
            startColumn: 1,
            endColumn: raw.length + 1,
            message: 'altitude 后应为数字',
            severity: monaco.MarkerSeverity.Warning,
          })
        } else if (altUnit && !['ft', 'feet', 'm', 'km'].includes(altUnit)) {
          markers.push({
            startLineNumber: i,
            endLineNumber: i,
            startColumn: 1,
            endColumn: raw.length + 1,
            message: 'altitude 单位建议使用 ft/feet/m/km',
            severity: monaco.MarkerSeverity.Warning,
          })
        }
      }

      const speedIdx = tokens.indexOf('speed')
      if (speedIdx !== -1 && speedIdx + 1 < tokens.length) {
        if (tokens[speedIdx + 1].toLowerCase() === 'mach') {
          const machValue = Number(tokens[speedIdx + 2])
          if (!Number.isFinite(machValue)) {
            markers.push({
              startLineNumber: i,
              endLineNumber: i,
              startColumn: 1,
              endColumn: raw.length + 1,
              message: 'speed mach 后应为数字，例如 speed mach 0.8',
              severity: monaco.MarkerSeverity.Warning,
            })
          }
        } else {
          const speedValue = Number(tokens[speedIdx + 1])
          const speedUnit = tokens[speedIdx + 2]?.toLowerCase()
          if (!Number.isFinite(speedValue)) {
            markers.push({
              startLineNumber: i,
              endLineNumber: i,
              startColumn: 1,
              endColumn: raw.length + 1,
              message: 'speed 后应为数字或 mach 语法',
              severity: monaco.MarkerSeverity.Warning,
            })
          } else if (speedUnit && !speedUnits.has(speedUnit)) {
            markers.push({
              startLineNumber: i,
              endLineNumber: i,
              startColumn: 1,
              endColumn: raw.length + 1,
              message: 'speed 单位建议使用 mph/km/h/knots/nm/h/kts 或 mach',
              severity: monaco.MarkerSeverity.Warning,
            })
          }
        }
      }

      const headingIdx = tokens.indexOf('heading')
      if (headingIdx !== -1 && headingIdx + 1 < tokens.length) {
        const headingValue = Number(tokens[headingIdx + 1])
        const headingUnit = tokens[headingIdx + 2]?.toLowerCase()
        if (!Number.isFinite(headingValue)) {
          markers.push({
            startLineNumber: i,
            endLineNumber: i,
            startColumn: 1,
            endColumn: raw.length + 1,
            message: 'heading 后应为数字',
            severity: monaco.MarkerSeverity.Warning,
          })
        } else if (headingUnit && !['deg', 'degrees'].includes(headingUnit)) {
          markers.push({
            startLineNumber: i,
            endLineNumber: i,
            startColumn: 1,
            endColumn: raw.length + 1,
            message: 'heading 单位建议使用 deg/degrees',
            severity: monaco.MarkerSeverity.Warning,
          })
        }
      }
    }

    monaco.editor.setModelMarkers(model, 'simulation-dsl', markers)
  }

  let decorationIds: string[] = []

  updateImportDecorations()
  validateDslSyntax()

  editor.onDidChangeModelContent(() => {
    updateImportDecorations()
    validateDslSyntax()
  })

  monaco.languages.registerCompletionItemProvider('simulation-dsl', {
    provideCompletionItems: (model: any, position: any) => {
      const word = model.getWordUntilPosition(position)
      const range = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn
      }

      const suggestions = [
        { label: 'platform block', kind: monaco.languages.CompletionItemKind.Snippet, insertText: 'platform ${1:name} ${2:type}\n  position ${3:30.1692n} ${4:81.6172w}\n  side ${5|blue,red,white|}\n  altitude ${6:30000} ${7|feet,ft,km,m|}\n  heading ${8:90} ${9|deg,degrees|}\n  route\n    position ${10:30.1692n} ${11:81.6172w} altitude ${12:30000} ${13|ft,feet|}\n      speed ${14:500} ${15|kts,mph,km/h,knots,nm/h|}\n  end_route\nend_platform', insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet, range },
        { label: 'route block', kind: monaco.languages.CompletionItemKind.Snippet, insertText: 'route\n  label ${1:Start}\n  position ${2:30.1692n} ${3:81.6172w} altitude ${4:30000} ${5|ft,feet|}\n    speed ${6:500} ${7|kts,mph,km/h,knots,nm/h|}\n  position ${8:30.1700n} ${9:81.6200w} altitude ${10:30000} ${11|ft,feet|}\n    goto ${1:Start}\nend_route', insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet, range },
        { label: 'position decimal', kind: monaco.languages.CompletionItemKind.Snippet, insertText: 'position ${1:30.1692n} ${2:81.6172w}', insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet, range },
        { label: 'position dms', kind: monaco.languages.CompletionItemKind.Snippet, insertText: 'position ${1:30:10:08.999n} ${2:81:37:02.078w}', insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet, range },
        { label: 'speed line', kind: monaco.languages.CompletionItemKind.Snippet, insertText: 'speed ${1:500} ${2|kts,mph,km/h,knots,nm/h|}', insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet, range },
        { label: 'speed mach', kind: monaco.languages.CompletionItemKind.Snippet, insertText: 'speed mach ${1:0.8}', insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet, range },
        { label: 'altitude line', kind: monaco.languages.CompletionItemKind.Snippet, insertText: 'altitude ${1:30000} ${2|feet,ft,km,m|}', insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet, range },
        { label: 'heading line', kind: monaco.languages.CompletionItemKind.Snippet, insertText: 'heading ${1:90} ${2|deg,degrees|}', insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet, range },
        { label: 'plane', kind: monaco.languages.CompletionItemKind.Keyword, insertText: 'plane ${1:name} at ${2:lng} ${3:lat} ${4:alt}', insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet, range },
        { label: 'car', kind: monaco.languages.CompletionItemKind.Keyword, insertText: 'car ${1:name} at ${2:lng} ${3:lat} ${4:alt}', insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet, range },
        { label: 'building', kind: monaco.languages.CompletionItemKind.Keyword, insertText: 'building ${1:name} at ${2:lng} ${3:lat} ${4:alt}', insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet, range },
        { label: 'include_once', kind: monaco.languages.CompletionItemKind.Keyword, insertText: 'include_once ${1:filename}.txt', insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet, range },
        { label: 'color', kind: monaco.languages.CompletionItemKind.Function, insertText: 'color ${1:red}', insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet, range },
        { label: 'speed', kind: monaco.languages.CompletionItemKind.Function, insertText: 'speed ${1:100}', insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet, range },
        { label: 'delete', kind: monaco.languages.CompletionItemKind.Function, insertText: 'delete ${1:name}', insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet, range }
      ]

      return { suggestions }
    }
  })

  editor.onMouseDown((e: any) => {
    if (e.target.position) {
      const model = editor.getModel()
      if (model) {
        const lineContent = model.getLineContent(e.target.position.lineNumber)
        const importMatch = lineContent.match(/include_once\s+([\w./]+)/)
        if (importMatch) {
          const importPath = importMatch[1]
          const allFiles = store.getAllFiles()
          const targetFile = allFiles.find(f => f.path === importPath || f.name === importPath)
          if (targetFile) {
            store.setActiveFile(targetFile.id)
          }
        }
      }
    }
  })
}

function handleChange(value: string | undefined) {
  if (value !== undefined) {
    console.log('[CodeEditor] handleChange called, file:', store.activeFileId, 'value length:', value?.length)
    store.updateFileCode(store.activeFileId, value)
    console.log('[CodeEditor] calling syncFromCode')
    store.syncFromCode()
  }
}

function handleAddFile() {
  const name = prompt('请输入文件名:', 'new.txt')
  if (name) {
    store.addFile(name)
  }
}

function toggleDrawer() {
  isDrawerOpen.value = !isDrawerOpen.value
}

watch(() => store.highlightedCodeBlock, (block) => {
  if (block && editorRef.value) {
    editorRef.value.revealLineInCenter(block.lineStart)
    editorRef.value.setSelection({
      startLineNumber: block.lineStart,
      startColumn: 1,
      endLineNumber: block.lineEnd,
      endColumn: 1000
    })
  }
})
</script>

<template>
  <div class="editor-drawer" :class="{ collapsed: !isDrawerOpen }">
    <div class="drawer-toggle" @click="toggleDrawer">
      <span class="toggle-icon">{{ isDrawerOpen ? '›' : '‹' }}</span>
    </div>
    
    <div class="drawer-content" v-show="isDrawerOpen">
        <div class="left-panel">
          <div class="header">
            <h3>代码编辑器</h3>
          </div>
        
        <div class="tabs">
          <div 
            v-for="file in store.files" 
            :key="file.id"
            class="tab"
            :class="{ active: file.id === store.activeFileId }"
            @click="store.setActiveFile(file.id)"
          >
            <span class="tab-name">{{ file.name }}</span>
            <span v-if="file.isModified" class="tab-dot">●</span>
            <span 
              v-if="store.files.length > 1" 
              class="tab-close"
              @click.stop="store.closeFile(file.id)"
            >×</span>
          </div>
          <Button variant="ghost" size="icon" class="tab-add" @click="handleAddFile">+</Button>
        </div>
        
        <div class="editor">
          <VueMonacoEditor
            :value="store.code"
            language="simulation-dsl"
            :options="editorOptions"
            @mount="handleMount"
            @change="handleChange"
          />
        </div>
      </div>
      
      <div class="right-panel">
        <FileTree />
      </div>
    </div>
  </div>
</template>

<style scoped>
.editor-drawer {
  height: 100%;
  display: flex;
  position: relative;
  background: hsl(var(--card));
}

.drawer-toggle {
  position: absolute;
  left: -24px;
  top: 50%;
  transform: translateY(-50%);
  width: 24px;
  height: 60px;
  background: hsl(var(--secondary));
  border-radius: 4px 0 0 4px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 10;
  transition: background 0.2s;
}

.drawer-toggle:hover {
  background: hsl(var(--muted));
}

.toggle-icon {
  color: hsl(var(--muted-foreground));
  font-size: 16px;
}

.drawer-content {
  flex: 1;
  display: flex;
  overflow: hidden;
}

.left-panel {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  min-width: 300px;
}

.right-panel {
  width: 220px;
  min-width: 180px;
  border-left: 1px solid hsl(var(--border));
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 16px;
  border-bottom: 1px solid hsl(var(--border));
  flex-shrink: 0;
}

.header h3 {
  font-size: 14px;
  font-weight: 600;
  color: hsl(var(--foreground));
}

.actions {
  display: flex;
  gap: 8px;
}

.btn {
  padding: 6px 12px;
  background: #4caf50;
  color: white;
  border: none;
  border-radius: 4px;
  cursor: pointer;
  font-size: 12px;
  transition: background 0.2s;
}

.btn:hover {
  background: #45a049;
}

.tabs {
  display: flex;
  align-items: center;
  background: hsl(var(--secondary));
  border-bottom: 1px solid hsl(var(--border));
  overflow-x: auto;
  flex-shrink: 0;
}

.tab {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 12px;
  background: hsl(var(--muted));
  color: hsl(var(--muted-foreground));
  cursor: pointer;
  border-right: 1px solid hsl(var(--border));
  white-space: nowrap;
  transition: background 0.2s;
}

.tab:hover {
  background: hsl(var(--accent));
}

.tab.active {
  background: hsl(var(--card));
  color: hsl(var(--foreground));
  border-bottom: 2px solid hsl(var(--primary));
}

.tab-name {
  font-size: 12px;
}

.tab-dot {
  color: hsl(var(--primary));
  font-size: 8px;
}

.tab-close {
  margin-left: 4px;
  padding: 0 4px;
  border-radius: 2px;
  font-size: 14px;
  line-height: 1;
}

.tab-close:hover {
  background: hsl(var(--accent));
}

.tab-add {
  margin-left: 4px;
}

.editor {
  flex: 1;
  overflow: hidden;
}

:deep(.include-link) {
  text-decoration: underline;
  text-decoration-style: dotted;
  text-underline-offset: 3px;
  cursor: pointer !important;
}

:deep(.include-link:hover) {
  text-decoration-style: solid;
  color: #4fc3f7;
}
</style>

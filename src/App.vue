<script setup lang="ts">
import NavBar from './components/NavBar.vue'
</script>

<template>
  <div class="app-root">
    <NavBar />
    <div class="app-content">
      <router-view />
    </div>
  </div>
</template>

<style scoped>
.app-root {
  display: flex;
  flex-direction: column;
  width: 100vw;
  height: 100vh;
  overflow: hidden;
}

.app-content {
  flex: 1;
  overflow: hidden;
}
</style>

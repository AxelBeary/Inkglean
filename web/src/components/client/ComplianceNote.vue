<template>
  <!-- 合规夹注（裁决书 §4.2 U7）：纸上一道折痕，不是一张卡片。
       12px --ink3 + 左 2px --line；无底色/无圆角/无阴影；禁用 --zs 朱砂、
       禁用 el-card / el-alert —— 任何容器化都会让它重新变成「免责声明墙」。
       客户端路由没有画师主题属性，token 不存在时按裁决给定值兜底（#6A6455 / #DCD0B4）。 -->
  <div class="compliance-note">
    <slot />
  </div>
</template>

<style scoped>
.compliance-note {
  font-size: 12px;
  line-height: 1.7;
  color: var(--ink3, #6A6455);
  border-left: 2px solid var(--line, #DCD0B4);
  padding-left: 10px;
  background: none;
  border-radius: 0;
  box-shadow: none;
  margin: 8px 0 0;
}
</style>

<template>
  <span class="client-brand-stamp" role="img" aria-label="拾绘">
    <span class="client-brand-stamp__seal" aria-hidden="true">绘</span>
    <span class="client-brand-stamp__name" aria-hidden="true">拾绘</span>
  </span>
</template>

<style scoped>
.client-brand-stamp {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--pal-text, var(--text-primary, #2b2622));
  white-space: nowrap;
}

.client-brand-stamp__seal {
  display: inline-grid;
  width: 24px;
  height: 24px;
  place-items: center;
  border-radius: 0;
  background: #bc3a2b;
  color: #fbf7ec;
  font-size: 14px;
  font-weight: 700;
  line-height: 1;
}

.client-brand-stamp__name {
  font-size: 14px;
  font-weight: 700;
  letter-spacing: .04em;
}
</style>

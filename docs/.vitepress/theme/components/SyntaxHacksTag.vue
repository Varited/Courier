<template>
  <div class="sh-badge" role="note" aria-label="Made for SyntaxHacks 2026">
    <div class="sh-mark" aria-hidden="true">
      <span class="sh-brace">{</span><span class="sh-s">S</span><span class="sh-brace">}</span>
    </div>
    <div class="sh-copy">
      <span class="sh-kicker">MADE FOR</span>
      <span class="sh-title">SyntaxHacks 2026</span>
    </div>
  </div>
</template>

<style scoped>
.sh-badge {
  position: fixed;
  right: 20px;
  bottom: 20px;
  z-index: 40;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 9px 14px;
  background: #142a0e;
  color: #f3f7ef;
  border: 1px solid rgba(184, 242, 39, 0.45);
  border-radius: 10px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
  user-select: none;
  line-height: 1.1;
}

.sh-mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-family: var(--vp-font-family-base);
  font-weight: 800;
  font-size: 20px;
  letter-spacing: -0.04em;
  line-height: 1;
}

.sh-brace {
  color: #b8f227;
}

.sh-s {
  color: #ffffff;
  margin: 0 1px;
}

.sh-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.sh-kicker {
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: #b8f227;
}

.sh-title {
  font-size: 13px;
  font-weight: 700;
  color: #ffffff;
  white-space: nowrap;
}

@media (max-width: 640px) {
  .sh-badge {
    right: 12px;
    bottom: 12px;
    padding: 7px 11px;
    gap: 8px;
  }
  .sh-mark {
    font-size: 17px;
  }
  .sh-title {
    font-size: 12px;
  }
}
</style>

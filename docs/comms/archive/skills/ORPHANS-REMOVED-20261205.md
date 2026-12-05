# archive/skills 孤儿参考件清理清单（2026-12-05）

> 本目录是 2026-09-20 整体归档的历史技能库（现役技能住在宿主技能目录，不在仓库）。
> 清理批只删「**零引用**」的参考/模板/脚本件：既不被所属 SKILL.md 提及，也不被全仓任何受跟踪文件
> 按文件名或相对路径提及。共 **102 件 / 422,692 字节**（占仓库字节 9.4%）。

## 判定口径（三重）

1. **零引用（双口径）**：① 所属 SKILL.md 全文不含其文件名或 `references/…` 路径；② 全仓任一受跟踪文件都不出现该文件名。
2. **已被取代**：技能库整体归档后指针只有 `docs/soul/skills-ARCHIVED.md` 一行，这批件在仓库内已无读者。
3. **可恢复**：内容无生成物属性，全部可从 git 历史取回。

## 恢复命令

```bash
# 找到本次删除提交
git log --oneline -- docs/comms/archive/skills | head -3
# 恢复单件（或整批）
git checkout <删除提交>~1 -- <路径>
```

## 清单（按技能分组，共 102 件）

### commission-platform-architecture（1 件）

- `docs/comms/archive/skills/software-development/commission-platform-architecture/references/v014-ui-patterns.md`

### multi-role-backend-workflow（3 件）

- `docs/comms/archive/skills/software-development/multi-role-backend-workflow/references/backend-route-test-pitfalls.md`
- `docs/comms/archive/skills/software-development/multi-role-backend-workflow/references/font-subsetting.md`
- `docs/comms/archive/skills/software-development/multi-role-backend-workflow/references/simple-icons-slug-verification.md`

### multi-role-bugfix-batch-workflow（13 件）

- `docs/comms/archive/skills/software-development/multi-role-bugfix-batch-workflow/references/container-script-verify-0805.md`
- `docs/comms/archive/skills/software-development/multi-role-bugfix-batch-workflow/references/doc-sync-totp-20260805.md`
- `docs/comms/archive/skills/software-development/multi-role-bugfix-batch-workflow/references/docs-only-sync-batch-20260805.md`
- `docs/comms/archive/skills/software-development/multi-role-bugfix-batch-workflow/references/ep-cssvars-orderform-probe-20260806.md`
- `docs/comms/archive/skills/software-development/multi-role-bugfix-batch-workflow/references/f5-guestbook-filter-20260805.md`
- `docs/comms/archive/skills/software-development/multi-role-bugfix-batch-workflow/references/f5-guestbook-filter-approve-scripts-20260805.md`
- `docs/comms/archive/skills/software-development/multi-role-bugfix-batch-workflow/references/frontend-perf-patterns.md`
- `docs/comms/archive/skills/software-development/multi-role-bugfix-batch-workflow/references/measured-fixbatches-and-async-sentinel-20260806.md`
- `docs/comms/archive/skills/software-development/multi-role-bugfix-batch-workflow/references/payment-dialog-trio-20260804.md`
- `docs/comms/archive/skills/software-development/multi-role-bugfix-batch-workflow/references/sticky-cta-sentinel-20260806.md`
- `docs/comms/archive/skills/software-development/multi-role-bugfix-batch-workflow/references/ui-polish-batch-20260805.md`
- `docs/comms/archive/skills/software-development/multi-role-bugfix-batch-workflow/references/worktree-browser-verify-env-0804.md`
- `docs/comms/archive/skills/software-development/multi-role-bugfix-batch-workflow/templates/ad-hoc-verify.mjs`

### multi-role-client-frontend-workflow（28 件）

- `docs/comms/archive/skills/software-development/multi-role-client-frontend-workflow/references/addons-cleanup-and-feature-batch-patterns.md`
- `docs/comms/archive/skills/software-development/multi-role-client-frontend-workflow/references/artist-commission-frontend-patterns.md`
- `docs/comms/archive/skills/software-development/multi-role-client-frontend-workflow/references/backend-contract-pitfalls.md`
- `docs/comms/archive/skills/software-development/multi-role-client-frontend-workflow/references/browser-selftest-environment.md`
- `docs/comms/archive/skills/software-development/multi-role-client-frontend-workflow/references/browser-selftest-extra-pitfalls.md`
- `docs/comms/archive/skills/software-development/multi-role-client-frontend-workflow/references/component-test-ep-patterns.md`
- `docs/comms/archive/skills/software-development/multi-role-client-frontend-workflow/references/element-plus-css-override.md`
- `docs/comms/archive/skills/software-development/multi-role-client-frontend-workflow/references/element-plus-overlay-pitfalls.md`
- `docs/comms/archive/skills/software-development/multi-role-client-frontend-workflow/references/element-plus-vitest-patterns.md`
- `docs/comms/archive/skills/software-development/multi-role-client-frontend-workflow/references/ep-datepicker-e2e-pitfalls.md`
- `docs/comms/archive/skills/software-development/multi-role-client-frontend-workflow/references/frontend-techniques-and-verification.md`
- `docs/comms/archive/skills/software-development/multi-role-client-frontend-workflow/references/git-integrity-check.md`
- `docs/comms/archive/skills/software-development/multi-role-client-frontend-workflow/references/pitfalls-and-patterns.md`
- `docs/comms/archive/skills/software-development/multi-role-client-frontend-workflow/references/pitfalls-log.md`
- `docs/comms/archive/skills/software-development/multi-role-client-frontend-workflow/references/regression-livetest-patterns.md`
- `docs/comms/archive/skills/software-development/multi-role-client-frontend-workflow/references/research-evaluation-tasks.md`
- `docs/comms/archive/skills/software-development/multi-role-client-frontend-workflow/references/session-learnings-v025.md`
- `docs/comms/archive/skills/software-development/multi-role-client-frontend-workflow/references/session-learnings-v029-v030.md`
- `docs/comms/archive/skills/software-development/multi-role-client-frontend-workflow/references/social-links-and-publish-artwork.md`
- `docs/comms/archive/skills/software-development/multi-role-client-frontend-workflow/references/stale-dispatch-recon.md`
- `docs/comms/archive/skills/software-development/multi-role-client-frontend-workflow/references/timeline-drag-and-worktree-quirks.md`
- `docs/comms/archive/skills/software-development/multi-role-client-frontend-workflow/references/totp-auth-and-port-isolation.md`
- `docs/comms/archive/skills/software-development/multi-role-client-frontend-workflow/references/v031-frontend-lessons.md`
- `docs/comms/archive/skills/software-development/multi-role-client-frontend-workflow/references/v038-screenshot-harness.md`
- `docs/comms/archive/skills/software-development/multi-role-client-frontend-workflow/references/vue-component-testing-element-plus.md`
- `docs/comms/archive/skills/software-development/multi-role-client-frontend-workflow/references/vue-sfc-and-contract-pitfalls.md`
- `docs/comms/archive/skills/software-development/multi-role-client-frontend-workflow/references/wave-dispatch-patterns.md`
- `docs/comms/archive/skills/software-development/multi-role-client-frontend-workflow/references/worktree-npm-verification-pitfalls.md`

### multi-role-lead-review-workflow（24 件）

- `docs/comms/archive/skills/software-development/multi-role-lead-review-workflow/references/container-rebuild-backup-protocol.md`
- `docs/comms/archive/skills/software-development/multi-role-lead-review-workflow/references/cross-worktree-contamination-and-stuck-sessions.md`
- `docs/comms/archive/skills/software-development/multi-role-lead-review-workflow/references/dispatch-triage-pitfalls.md`
- `docs/comms/archive/skills/software-development/multi-role-lead-review-workflow/references/dispatch-visibility-and-liveness.md`
- `docs/comms/archive/skills/software-development/multi-role-lead-review-workflow/references/filter-query-feature-review.md`
- `docs/comms/archive/skills/software-development/multi-role-lead-review-workflow/references/merge-and-cleanup-pitfalls.md`
- `docs/comms/archive/skills/software-development/multi-role-lead-review-workflow/references/merge-gating-breaking-api.md`
- `docs/comms/archive/skills/software-development/multi-role-lead-review-workflow/references/migration-drop-and-schema-constants.md`
- `docs/comms/archive/skills/software-development/multi-role-lead-review-workflow/references/parallel-merge-safety.md`
- `docs/comms/archive/skills/software-development/multi-role-lead-review-workflow/references/parallel-role-session-coordination.md`
- `docs/comms/archive/skills/software-development/multi-role-lead-review-workflow/references/review-uniformity-and-dead-feature.md`
- `docs/comms/archive/skills/software-development/multi-role-lead-review-workflow/references/role-relay-hygiene.md`
- `docs/comms/archive/skills/software-development/multi-role-lead-review-workflow/references/script-verify.md`
- `docs/comms/archive/skills/software-development/multi-role-lead-review-workflow/references/session-start-state-reconciliation.md`
- `docs/comms/archive/skills/software-development/multi-role-lead-review-workflow/references/subagent-dispatch-monitoring.md`
- `docs/comms/archive/skills/software-development/multi-role-lead-review-workflow/references/subagent-relay-and-left-roles.md`
- `docs/comms/archive/skills/software-development/multi-role-lead-review-workflow/references/subagent-relay-and-worktree-hygiene.md`
- `docs/comms/archive/skills/software-development/multi-role-lead-review-workflow/references/technology-maturity-assessment.md`
- `docs/comms/archive/skills/software-development/multi-role-lead-review-workflow/references/v036-lessons-relay-staging-transition.md`
- `docs/comms/archive/skills/software-development/multi-role-lead-review-workflow/references/visual-batch-review.md`
- `docs/comms/archive/skills/software-development/multi-role-lead-review-workflow/references/visual-complaint-triage.md`
- `docs/comms/archive/skills/software-development/multi-role-lead-review-workflow/references/visual-ui-batch-review.md`
- `docs/comms/archive/skills/software-development/multi-role-lead-review-workflow/references/worktree-discipline-violations.md`
- `docs/comms/archive/skills/software-development/multi-role-lead-review-workflow/templates/design-book-outline.md`

### multi-role-requirements-workflow（33 件）

- `docs/comms/archive/skills/software-development/multi-role-requirements-workflow/references/batch-decision-grilling.md`
- `docs/comms/archive/skills/software-development/multi-role-requirements-workflow/references/batch-feedback-parallel-verification.md`
- `docs/comms/archive/skills/software-development/multi-role-requirements-workflow/references/batch-feedback-patterns.md`
- `docs/comms/archive/skills/software-development/multi-role-requirements-workflow/references/batch-req-writing-0802.md`
- `docs/comms/archive/skills/software-development/multi-role-requirements-workflow/references/changelog-backfill-and-manual-drift.md`
- `docs/comms/archive/skills/software-development/multi-role-requirements-workflow/references/decision-pivot-and-superseded-req.md`
- `docs/comms/archive/skills/software-development/multi-role-requirements-workflow/references/deep-dive-and-ux-audit-patterns.md`
- `docs/comms/archive/skills/software-development/multi-role-requirements-workflow/references/deep-talk-batch-workflow.md`
- `docs/comms/archive/skills/software-development/multi-role-requirements-workflow/references/deep-talk-batch.md`
- `docs/comms/archive/skills/software-development/multi-role-requirements-workflow/references/deferred-improvement-req-template.md`
- `docs/comms/archive/skills/software-development/multi-role-requirements-workflow/references/doc-maintenance-pitfalls.md`
- `docs/comms/archive/skills/software-development/multi-role-requirements-workflow/references/eval-triage-and-external-feedback.md`
- `docs/comms/archive/skills/software-development/multi-role-requirements-workflow/references/extended-workflows-2026-08.md`
- `docs/comms/archive/skills/software-development/multi-role-requirements-workflow/references/feedback-batch-playbook.md`
- `docs/comms/archive/skills/software-development/multi-role-requirements-workflow/references/grilling-external-facts-and-counterquestions.md`
- `docs/comms/archive/skills/software-development/multi-role-requirements-workflow/references/grilling-user-proposes-mid-session.md`
- `docs/comms/archive/skills/software-development/multi-role-requirements-workflow/references/implementation-breakdown-and-acceptance-checklist.md`
- `docs/comms/archive/skills/software-development/multi-role-requirements-workflow/references/messaging-gateway-requirements-notes.md`
- `docs/comms/archive/skills/software-development/multi-role-requirements-workflow/references/migration-impact-checklist.md`
- `docs/comms/archive/skills/software-development/multi-role-requirements-workflow/references/non-programmer-communication.md`
- `docs/comms/archive/skills/software-development/multi-role-requirements-workflow/references/parallel-code-verification.md`
- `docs/comms/archive/skills/software-development/multi-role-requirements-workflow/references/parallel-session-conflicts-and-stale-state.md`
- `docs/comms/archive/skills/software-development/multi-role-requirements-workflow/references/parallel-sessions-and-external-proposals.md`
- `docs/comms/archive/skills/software-development/multi-role-requirements-workflow/references/proactive-audit-and-qa-patterns.md`
- `docs/comms/archive/skills/software-development/multi-role-requirements-workflow/references/product-model-discussion-patterns.md`
- `docs/comms/archive/skills/software-development/multi-role-requirements-workflow/references/req-patch-vs-active-dispatch.md`
- `docs/comms/archive/skills/software-development/multi-role-requirements-workflow/references/req-rule-writeback-and-phase-draft.md`
- `docs/comms/archive/skills/software-development/multi-role-requirements-workflow/references/session-20260802-learnings.md`
- `docs/comms/archive/skills/software-development/multi-role-requirements-workflow/references/session-patterns-0801.md`
- `docs/comms/archive/skills/software-development/multi-role-requirements-workflow/references/third-party-service-grilling.md`
- `docs/comms/archive/skills/software-development/multi-role-requirements-workflow/references/user-alignment-techniques.md`
- `docs/comms/archive/skills/software-development/multi-role-requirements-workflow/references/ux-interaction-audit-method.md`
- `docs/comms/archive/skills/software-development/multi-role-requirements-workflow/templates/requirement-doc.md`

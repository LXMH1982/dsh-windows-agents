# Changelog

本项目的主要变更记录在此文件。版本号遵循语义化版本；每个版本对应仓库里一个同名 tag 与 GitHub Release。

## 1.2.1 — 2026-12-01

文档更正，功能与 1.2.0 相同。

### Changed

- README 与 CHANGELOG 的历史说明改为：`v0.2.x`（个性化插件）的 tag 与 Release 已迁到 `dsh-personalization`，本仓库不再保留。

## 1.2.0 — 2026-12-01

首次在 GitHub 发布（仓库 `dsh-windows-agents`）。

### Added

- 六个具名子代理角色（agent preset）：`code-reviewer`、`debugger`、`frontend-developer`、`llm-architect`、`research-analyst`、`security-auditor`，各自带 persona 前缀与独立工具集。
- Host 级委派工具 `agent`（`@deepseek-ai/dsh-tool-subagent`）：`agent_preset` 收窄为 6 个 id 的枚举，`maxDepth: 1`。
- 调试工程师专属的 `agent` 行（`maxDepth: 2`），允许它再拆一层任务。
- 结构化委派工具 `agent_json`（本 bundle `index.js` 实现）：透传 `outputSchema`，返回校验过的 `data` 而不是散文。
- 中英双语卡片词条（`locale/en.json`、`locale/zh.json`）。
- `LICENSE` 保留 [VoltAgent/awesome-claude-code-subagents](https://github.com/VoltAgent/awesome-claude-code-subagents) 的 MIT 归属。

### Notes

- 本仓库此前放过另一个插件（「个性化」用户全局 `AGENTS.md` 编辑器）。它的 `v0.2.0` / `v0.2.1` 两个 tag 与 Release 已迁到独立仓库 [`dsh-personalization`](https://github.com/LXMH1982/dsh-personalization)，本仓库不再保留。
- 本 bundle 无运行时依赖，安装不需要 `node_modules`，也不发 npm（`private: true`），分发走 GitHub Release 的 tgz。

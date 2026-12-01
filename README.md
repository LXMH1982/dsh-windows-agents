# dsh-agent-roster

> 给 DeepSeek Harness 装一套**具名子代理角色**：代码审查者、调试工程师、前端工程师、LLM 架构师、研究分析师、安全审计员，外加两个受白名单约束的委派工具。

- 中文界面里叫 **子代理角色组**，英文界面里叫 **Subagent roster**。
- 它是一个 DSH bundle：`cordis.patch.yml` 插入 6 条 agent preset 行 + 2 条工具行，`index.js` 只贡献结构化委派工具 `agent_json`。
- 不注入提示词、不改 harness 行为；角色边界来自 preset 的 persona 前缀与工具白名单。
- Persona 文本改编自 [VoltAgent/awesome-claude-code-subagents](https://github.com/VoltAgent/awesome-claude-code-subagents)（MIT），Claude Code 专有的协议、JSON 进度负载、跨代理引用都已去掉，工具名按 DSH 改写。

---

## 这个插件解决什么问题

`@deepseek-ai/dsh-tool-subagent` 默认只有「开个子代理」这一件事：子代理**继承父级预设**，没有角色边界，也没有工具收窄。于是「让一个审查者只看不写」「让一个研究者只许检索」这类要求，只能靠每次在 prompt 里叮嘱，模型一疏忽就破。

这个 bundle 把角色做成**数据**：

- 6 条 preset 行，各自带 persona 前缀和只属于自己的工具集；
- 委派工具的 `agent_preset` 参数被收成枚举（白名单 6 个 id），传别的值直接报错；
- 委派深度写死在配置里，子代理不能再无限套娃（调试工程师是唯一例外，见下）。

结果：你说「用安全审计员看这段代码」，拿到的一定是只读工具集 + 审计 persona，而不是一个拿着 shell 的通用子代理。

## 六个角色

| id | 名称 | order | 工具集 | 一句话 |
|---|---|---|---|---|
| `code-reviewer` | 代码审查者 | 20 | fs、fs-search、pwsh、jobs | 只读审查，可执行 lint/测试来证实问题；输出三档问题清单。 |
| `debugger` | 调试工程师 | 21 | fs、fs-search、pwsh、jobs、web，**plus 自己的 `agent`（深度 2）** | 复现缺陷、定位根因、最小改动修复并验证。 |
| `frontend-developer` | 前端工程师 | 22 | fs、fs-search、pwsh、jobs、web | React/Vue/Angular 界面实现，含类型、无障碍与测试。 |
| `llm-architect` | LLM 架构师 | 23 | fs、fs-search、web | 生产级 LLM 系统设计——服务、RAG、微调、路由、成本与安全。 |
| `research-analyst` | 研究分析师 | 24 | fs、fs-search、web | 多源检索、来源评估与结论综合，标注证据强度。 |
| `security-auditor` | 安全审计员 | 25 | fs、fs-search、pwsh、web | 只读审计 + 只读扫描，按可利用性排序输出漏洞与修复建议。 |

「工具集」指该 preset 行自己 `insert` 的工具插件：`@deepseek-ai/dsh-tool-fs`、`dsh-tool-fs-search`、`dsh-tool-pwsh`、`dsh-tool-jobs`、`dsh-tool-web`，persona 走 `@deepseek-ai/dsh-persona`。**没有列出来的工具，该角色就没有**——比如 `llm-architect` 与 `research-analyst` 没有 shell。

### 只有调试工程师能继续拆任务

`debugger` 的 preset 里多插了一条 `agent` 行（`id: tool-subagent-debugger`，`maxDepth: 2`）。它遮蔽了 Host 级那个 `agent`，只对调试工程师可见。于是：根代理 → 调试工程师（深度 1）→ 孙代理（深度 2），其余角色到深度 1 就停。

## 两个委派工具

### `agent` —— 文本委派

来自官方的 `@deepseek-ai/dsh-tool-subagent`，本 bundle 只是把它的参数收窄：

```yaml
- id: agent-delegation
  name: '@deepseek-ai/dsh-tool-subagent'
  config:
    provider: spawn
    toolName: agent
    allowedAgentPresets: [code-reviewer, debugger, frontend-developer, llm-architect, research-analyst, security-auditor]
    maxDepth: 1
```

子代理干完活，把结论作为**文本**交回来。

### `agent_json` —— 结构化委派

本 bundle 的 `index.js` 实现。同样走进程内 spawn，但会把 `outputSchema` 透传给 `startActivation`，等子代理落定后返回**校验过的结构化值**：

```json
{
  "description": "审查这两个文件的越权风险",
  "prompt": "…完整、自包含的任务描述…",
  "output_schema": {
    "type": "object",
    "additionalProperties": false,
    "required": ["findings"],
    "properties": { "findings": { "type": "array", "items": { "type": "string" } } }
  },
  "agent_preset": "security-auditor"
}
```

返回 `{ "name": …, "stopReason": …, "data": … }`，`data` 就是符合 `output_schema` 的对象——可以直接 `forEach` 的东西，而不是一段要再解析的散文。

支持的 schema 关键字只有这几个：`type`、`oneOf`、`properties`、`required`、`additionalProperties`、`items`、`enum`、`const`；根节点必须是 `"type": "object"`。子代理正常结束但没交出符合 schema 的值时，调用会失败并提示重跑，不会给你一个空对象。

> 深度已经到上限的子代理看得到 `agent_json`，但用不了——它只对根代理（以及还没到上限的调用者）有效。

## 安装

插件是 DSH bundle：`dsh.bundle.patch` 指向 `cordis.patch.yml`，安装时往 profile 的插件列表插入上面那些行。**没有运行时依赖**，不需要 `node_modules`。

### 方式 A：从本地目录安装（改代码时用这个）

```bash
git clone https://github.com/LXMH1982/dsh-windows-agents.git
cd dsh-windows-agents
```

然后在 DSH 里：

1. 打开 **Plugins** 页面。
2. 点 **Add plugin**，选中仓库目录（**含 `package.json` 的那一层**）。
3. 回到 **Plugins** 列表，确认 `@local/dsh-agent-roster` 这一行是启用状态。
4. 新建一个会话，工具列表里应出现 `agent`（带 `agent_preset` 枚举）与 `agent_json`。

### 方式 B：打包成 tgz

```bash
npm pack     # 得到 dsh-agent-roster-1.2.0.tgz
```

把这个 tgz 作为插件包安装。适合分发给别人，或者不想让 profile 指向一个 git 工作区。

### 方式 C：直接用 Release 里的 tgz（不 clone、不打包）

1. 打开 [Releases](https://github.com/LXMH1982/dsh-windows-agents/releases/latest)，下载 `dsh-agent-roster-1.2.0.tgz`。
2. **Plugins** → **Add plugin** → 选中这个 tgz。
3. 重启 DSH，让新的 JavaScript 模块代次生效。

## 配置项

三条行的 `config` 都在 `cordis.patch.yml` 里，改完重新加载插件即可：

| 位置 | 字段 | 默认 | 说明 |
|---|---|---|---|
| `agent-delegation` / `agent-json` | `provider` | `spawn` | 子代理后端，`spawn` 或 `fork` |
| 同上 | `toolName` | `agent` / `agent_json` | 工具名 |
| 同上 | `allowedAgentPresets` | 6 个角色 | 白名单；`agent_json` 里留空数组或重复 id 会在加载时直接抛错 |
| 同上 | `maxDepth` | `1` | 委派深度上限，需要后端有 `depthLimit` 能力 |
| 每条 preset 行 | `id` / `name` / `description` / `order` | 见上表 | preset 的注册元数据 |
| 每条 preset 行 | `plugins` | 见上表 | 该角色能用的工具与 persona 前缀 |

## 依赖与兼容性

- 面向 DSH 的 **Web** 客户端（`dsh.client.platform: "web"` 未声明——本 bundle 只有 Host 半）。
- Host 侧依赖：`@deepseek-ai/dsh-agent-preset-registry` 已挂载、`subagents` 服务可用、进程内 `spawn` provider 存在。缺任意一个，preset 行与工具行会**静默等待**而不是报错。
- `tool-pwsh` 只在 Windows 上可用；非 Windows 主机把这几行换成 `@deepseek-ai/dsh-tool-bash`。
- `tool-fs-search` 的 `sampleOverCapGlobResults` 是必填项（没有默认值），删掉它会让该行加载失败。
- 开发与验证环境：DeepSeek Harness 桌面运行时 `0.2.2-rc.3`。

## 行为注意

- **不传 `agent_preset` 就等于没有角色**：子代理继承父级预设，上面所有边界都被绕过。要角色就显式传。
- `maxDepth` 写数字时，后端必须支持 `depthLimit`；ACP 类外部 provider 不支持。
- 六个角色都带 `persona` 前缀，指令区会因此变长——它对每个被委派的子代理都生效一次。

## 目录结构

```
index.js            Host 半：只注册 agent_json 工具（结构化委派）
cordis.patch.yml    6 条 preset 行 + agent 委派行 + agent_json 行（persona 正文都在这里）
locale/en.json      插件卡片标题与描述（英文）
locale/zh.json      插件卡片标题与描述（中文）
LICENSE             MIT，含 VoltAgent/awesome-claude-code-subagents 的归属声明
CHANGELOG.md        版本变更记录
```

## 更新日志

见 [CHANGELOG.md](CHANGELOG.md)。版本号、tag、Release 三者同名：

| 版本 | 日期 | 说明 |
|---|---|---|
| [1.2.0](https://github.com/LXMH1982/dsh-windows-agents/releases/tag/v1.2.0) | 2026-12-01 | 首次在 GitHub 发布：6 个角色 + `agent` / `agent_json` |

> 本仓库此前放过另一个插件（「个性化」用户全局 `AGENTS.md` 编辑器）。它的 `v0.2.0` / `v0.2.1` 两个 tag 与 Release 已经迁到独立仓库 [dsh-personalization](https://github.com/LXMH1982/dsh-personalization)，本仓库里不再保留。

## License

[MIT](LICENSE) © 2026 LXMH1982

Persona 文本改编自 [VoltAgent/awesome-claude-code-subagents](https://github.com/VoltAgent/awesome-claude-code-subagents)（MIT），原始版权与许可声明保留在 `LICENSE` 与上方链接中。

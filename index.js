/**
 * `agent_json` — structured-output delegation.
 *
 * The official `@deepseek-ai/dsh-tool-subagent` returns prose. This wrapper
 * starts the same in-process spawn activation but passes an `outputSchema`
 * through to `startActivation`, waits for the child to settle, and returns the
 * validated `structured` value so the caller can consume data instead of text.
 *
 * Every row lives in cordis.patch.yml; this module only contributes the tool.
 */

export const name = 'agent-json'

export const inject = ['tools', 'subagents']

/** Supported keywords of DSH's JSON Schema subset, for the model-facing hint. */
const SUPPORTED_KEYWORDS = 'type, oneOf, properties, required, additionalProperties, items, enum, const'

/** Apply: register `agent_json` when a calling agent and spawn provider exist. */
export function apply(ctx, config = {}) {
  const provider = config.provider ?? 'spawn'

  if (config.allowedAgentPresets !== undefined) {
    if (!Array.isArray(config.allowedAgentPresets) || config.allowedAgentPresets.length === 0) {
      throw new Error('agent-json: allowedAgentPresets must be a non-empty array of preset ids')
    }
    const unique = new Set(config.allowedAgentPresets)
    if (unique.size !== config.allowedAgentPresets.length) {
      throw new Error('agent-json: allowedAgentPresets contains duplicate ids')
    }
  }
  const allowlist = config.allowedAgentPresets

  const presetParameter = allowlist === undefined
    ? {}
    : {
        agent_preset: {
          type: 'string',
          enum: allowlist,
          description: 'Role preset for the child. Omit to inherit the parent preset.',
        },
      }

  /** Fail with a message the model can act on, before touching the subagent service. */
  function assertUsable(args) {
    if (typeof args.description !== 'string' || args.description.trim() === '') {
      throw new Error('agent_json requires a non-empty `description`')
    }
    if (typeof args.prompt !== 'string' || args.prompt.trim() === '') {
      throw new Error('agent_json requires a non-empty `prompt`')
    }
    if (args.output_schema === null || typeof args.output_schema !== 'object' || Array.isArray(args.output_schema)) {
      throw new Error('agent_json requires `output_schema` to be a JSON Schema object')
    }
    if (args.output_schema.type !== 'object') {
      throw new Error('agent_json requires an object-rooted `output_schema` (its top-level "type" must be "object")')
    }
    if (args.agent_preset !== undefined) {
      if (allowlist === undefined) {
        throw new Error('agent_preset selection is disabled for agent_json; omit the parameter')
      }
      if (!allowlist.includes(args.agent_preset)) {
        throw new Error(`agent_preset must be one of: ${allowlist.join(', ')}`)
      }
    }
  }

  const definition = {
    name: config.toolName ?? 'agent_json',
    description:
      'Delegate one self-contained task to a subagent and return a STRUCTURED result instead of prose. '
      + 'You supply `output_schema` (an object-rooted JSON Schema); the child must produce a value that '
      + 'validates against it, and you receive that value as `data`. Use this when you need to consume the '
      + 'answer programmatically — lists of findings, verdicts, extracted fields — rather than read a report. '
      + 'The call blocks until the child finishes, and several agent_json calls in one message run in parallel. '
      + 'A child that ends without valid structured output fails the call. '
      + `Supported schema keywords: ${SUPPORTED_KEYWORDS}. `
      + 'Only the root agent can call this tool: a subagent that already sits at the delegation depth limit sees it but cannot use it.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['description', 'prompt', 'output_schema'],
      properties: {
        description: {
          type: 'string',
          description: "A short (3-5 word) description of the delegated task, for display. Use the user's language.",
        },
        prompt: {
          type: 'string',
          description: 'The complete, self-contained task for the subagent. It does not share your conversation context.',
        },
        output_schema: {
          type: 'object',
          additionalProperties: true,
          description:
            'Object-rooted JSON Schema the child result must satisfy, for example '
            + '{"type":"object","additionalProperties":false,"required":["findings"],'
            + '"properties":{"findings":{"type":"array","items":{"type":"string"}}}}. '
            + `Only these keywords are supported: ${SUPPORTED_KEYWORDS}. Keep it small and closed.`,
        },
        ...presetParameter,
        cwd: {
          type: 'string',
          description: 'Initial child working directory. Relative paths use your current directory; omitted inherits it.',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'stopReason', 'data'],
        properties: {
          name: { type: 'string' },
          stopReason: { type: 'string' },
          data: { type: 'object', additionalProperties: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value.data, null, 2) }],
    },
    // Each call waits for its own child; independent calls must not serialize.
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const parent = exec.agent
      if (parent === undefined) throw new Error('agent_json requires a calling agent')
      assertUsable(args)
      exec.signal.throwIfAborted()

      const maxDepth = ctx.subagents.resolveMaxDepth(config.maxDepth)

      const activation = await ctx.subagents.startActivation({
        provider,
        label: args.description,
        prompt: [{ type: 'text', text: args.prompt }],
        parent,
        signal: exec.signal,
        delivery: 'caller',
        outputSchema: args.output_schema,
        ...args.cwd === undefined ? {} : { cwd: args.cwd },
        ...args.agent_preset === undefined ? {} : { agentPreset: args.agent_preset },
        ...maxDepth === undefined ? {} : { maxDepth },
      })

      // `exec.signal` only covers startup; stop the child when the caller is cancelled.
      const onAbort = () => { void activation.dispose().catch(() => {}) }
      exec.signal.addEventListener('abort', onAbort, { once: true })

      let result
      try {
        result = await activation.result
      } finally {
        exec.signal.removeEventListener('abort', onAbort)
      }

      exec.signal.throwIfAborted()

      if (result.stopReason !== 'completed') {
        const detail = result.diagnostic === undefined || result.diagnostic === ''
          ? result.stopReason === 'error'
            ? ' — the child ended without submitting a value for output_schema; it must return the object it was asked for'
            : ''
          : `: ${result.diagnostic}`
        throw new Error(`subagent ${activation.name} ended with "${result.stopReason}"${detail}`)
      }
      if (result.structured === undefined) {
        throw new Error(
          `subagent ${activation.name} completed without producing a value for output_schema; `
          + 're-run it and ask for the object explicitly',
        )
      }

      return { name: activation.name, stopReason: result.stopReason, data: result.structured }
    },
  }

  ctx.effect(() => ctx.tools.register(definition))
}

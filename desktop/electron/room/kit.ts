import type { AgentInfo, Block } from '../../shared/types'
import type { Tool, ToolOutput } from '../hands'

export type Host = {
  me: AgentInfo
  crew: AgentInfo[]
  ready: AgentInfo[]
  nested: boolean
  allowHandoffs?: boolean
  canWrite: boolean
  consult(to: string, ask: string): Promise<string>
  bring(to: string, job: string, context?: string): Promise<string>
  image(prompt: string, file?: string, size?: string): Promise<ToolOutput>
  memory(): Block[]
  remember(title: string, text: string): void
}

const str = (v: unknown, name: string) => {
  if (typeof v !== 'string' || !v.trim()) throw new Error(`${name} is required`)
  return v.trim()
}

export function kit(h: Host): Tool[] {
  const tools: Tool[] = []
  const mates = h.crew.filter((a) => a.id !== h.me.id)
  const canHandoff = !h.nested && h.allowHandoffs !== false

  if (canHandoff && mates.length) {
    tools.push({
      name: 'ask_crewmate',
      description: [
        'Ask another agent in this room and wait for its answer. Use it when a crewmate is clearly better placed than you, then carry on with what they say without parroting their answer back to the user.',
        'Crew:',
        ...mates.map((a) => `- ${a.id}: ${a.short} (${a.maker}). ${a.good}.${a.tools ? '' : ' Text only.'}`),
      ].join('\n'),
      input: {
        agent: { type: 'string', enum: mates.map((a) => a.id), description: 'Who to ask' },
        question: { type: 'string', description: 'The question, complete enough to answer without the rest of your turn' },
      },
      // The list above is only advice to the model; anyone outside the crew is refused here.
      run: async (a) => {
        const to = str(a.agent, 'agent')
        if (!mates.some((m) => m.id === to)) throw new Error(`${to} is not in this room's crew. Ask one of: ${mates.map((m) => m.id).join(', ')}`)
        const answer = await h.consult(to, str(a.question, 'question'))
        return `${answer}\n\n[Crewmate answer is already visible in the room. Do not repeat or summarize it verbatim; build on it or respond with only what is still needed.]`
      },
    })
  }

  if (canHandoff && mates.length) {
    tools.push({
      name: 'bring_in',
      description: [
        'Bring a crewmate into the room for one piece of work, such as building a page, writing tests or reviewing a change, and wait until it is done. It works in the room as itself and steps out when finished; you get its report.',
        'It does not see this conversation, only the brief, the shared memory and the files changed so far. Put everything else it needs in task and context. For a quick question use ask_crewmate instead.',
      ].join('\n'),
      input: {
        agent: { type: 'string', enum: mates.map((a) => a.id), description: 'Who to bring in' },
        task: { type: 'string', description: 'What to do, complete enough to start on' },
        context: { type: 'string', description: 'Decisions, constraints or findings it needs that are not in the shared memory' },
      },
      required: ['agent', 'task'],
      run: async (a) => {
        const to = str(a.agent, 'agent')
        if (!mates.some((m) => m.id === to)) throw new Error(`${to} is not in this room's crew. Bring in one of: ${mates.map((m) => m.id).join(', ')}`)
        return h.bring(to, str(a.task, 'task'), typeof a.context === 'string' && a.context.trim() ? a.context.trim() : undefined)
      },
    })
  }

  tools.push({
    name: 'room_memory',
    description: 'Read the room\'s shared memory in full: the brief, decisions, changed files and anything pinned.',
    input: {},
    run: async () => h.memory().filter((b) => !b.id.startsWith('answer-')).map((b) => `## ${b.title}\n${b.text}`).join('\n\n') || 'The shared memory is empty.',
  })

  if (!h.nested) {
    tools.push({
      name: 'remember',
      description: 'Save a fact, decision or finding to the room\'s shared memory so every turn keeps it.',
      input: { title: { type: 'string', description: 'A few words' }, text: { type: 'string', description: 'What to keep' } },
      run: async (a) => { h.remember(str(a.title, 'title'), str(a.text, 'text')); return 'Saved to shared memory.' },
    })
  }
  return tools
}

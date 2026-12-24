import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

type MockCall = { agent: string; system: string; prompt: string; body: Record<string, unknown> }
type MockReply =
  | { text: string; toolCalls?: { id: string; name: string; args: Record<string, unknown> }[] }
  | { status: number; error: string }
  | { streamCut: { delta: string; error: string } }

async function startMockProvider(handler: (call: MockCall, step: number) => Promise<MockReply> | MockReply) {
  const calls: MockCall[] = []
  let step = 0
  const server = createServer(async (req, res) => {
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ data: [{ id: 'mock-model' }] }))
      return
    }
    if (req.url === '/v1/chat/completions' && req.method === 'POST') {
      let raw = ''
      for await (const chunk of req) raw += chunk
      const body = JSON.parse(raw) as { model?: string; messages?: { role: string; content: string }[] }
      const auth = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '')
      const msgs = body.messages ?? []
      const system = msgs.find((m) => m.role === 'system')?.content ?? ''
      const prompt = msgs.map((m) => m.content).join('\n\n')
      const call: MockCall = { agent: auth || body.model || 'mock', system, prompt, body: body as Record<string, unknown> }
      calls.push(call)
      const reply = await handler(call, step++)

      if ('status' in reply) {
        res.writeHead(reply.status, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message: reply.error } }))
        return
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      if ('streamCut' in reply) {
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: reply.streamCut.delta } }] })}\n\n`)
        res.write(`data: ${JSON.stringify({ error: { message: reply.streamCut.error } })}\n\n`)
        res.end()
        return
      }
      if (reply.toolCalls?.length) {
        res.write(`data: ${JSON.stringify({
          choices: [{
            delta: {
              content: reply.text || null,
              tool_calls: reply.toolCalls.map((tc, i) => ({
                index: i,
                id: tc.id,
                type: 'function',
                function: { name: tc.name, arguments: JSON.stringify(tc.args) },
              })),
            },
          }],
        })}\n\n`)
      } else {
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: reply.text } }] })}\n\n`)
      }
      res.write(`data: ${JSON.stringify({ usage: { prompt_tokens: 100, completion_tokens: 40 } })}\n\n`)
      res.write('data: [DONE]\n\n')
      res.end()
      return
    }
    res.writeHead(404)
    res.end()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as { port: number }).port
  return {
    base: `http://127.0.0.1:${port}/v1`,
    calls,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

function makeConnectors(base: string, ids: string[]) {
  return ids.map((id) => ({
    id,
    name: id.charAt(0).toUpperCase() + id.slice(1),
    kind: 'openai' as const,
    base,
    model: 'mock-model',
    mark: id,
  }))
}

test('room: handover, handoff, and proof', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'hysails-engine-'))
  const mock = await startMockProvider((call) => {
    if (call.agent === 'codex') return { status: 429, error: 'Rate limit reached, resets in 2h' }
    if (call.agent === 'claude' && (call.prompt.includes('[Tool output · ask_crewmate]') || call.prompt.includes('212 posts'))) {
      return { text: '- [x] Research\n- [x] Verify\n\nChecked X: 212 posts.\n\nRan `npm test` — all tests pass.' }
    }
    if (call.agent === 'claude') {
      return { text: '', toolCalls: [{ id: 'tc1', name: 'ask_crewmate', args: { agent: 'grok', question: 'What are people saying on X?' } }] }
    }
    return { text: '212 posts say limits are tight.' }
  })
  t.after(() => mock.close())

  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const { useConnectors } = await import('../electron/agents')
  const store = new Store(join(root, 'data'), { seal: (v: string) => v, open: (v: string) => v })
  store.saveSettings({ route: 'order', connectors: makeConnectors(mock.base, ['codex', 'claude', 'grok']) })
  useConnectors(store.settings.connectors)
  for (const id of ['codex', 'claude', 'grok']) store.setKey(`conn:${id}`, id)

  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] })
  const agents = await engine.refresh()
  assert.ok(['claude', 'codex', 'grok'].every((id) => agents.find((a) => a.id === id)?.ready))

  const room = engine.create({ crew: ['codex', 'claude', 'grok'], workspace: root })
  engine.send(room.id, 'Find out what people think of agent limits', 'workspace')
  await engine.idle(room.id)

  const events = store.events(room.id)
  const kinds = events.map((e) => e.kind)
  assert.deepEqual(kinds, ['you', 'wall', 'hands', 'say', 'decide'])

  const wall = events[1] as Extract<typeof events[number], { kind: 'wall' }>
  assert.equal(wall.from, 'codex')
  assert.equal(wall.to, 'claude')
  assert.ok(store.spent.codex.until > Date.now() + 3600e3)

  const hands = events[2] as Extract<typeof events[number], { kind: 'hands' }>
  assert.equal(hands.to, 'grok')
  assert.match(hands.answer, /212 posts/)

  const last = events[3] as Extract<typeof events[number], { kind: 'say' }>
  assert.equal(last.proof?.[0].ok, false)

  const meta = store.room(room.id)!
  assert.equal(meta.name, 'Find out what people think of agent limits')
  assert.ok(meta.blocks.some((b) => b.id === 'brief'))
  // Crewmate handoff answers live in the event log rather than permanent shared memory blocks.
  assert.ok(!meta.blocks.some((b) => b.id.startsWith('answer-')))
  assert.equal(engine.search('212 posts')[0]?.room, room.id)
  const fork = engine.fork(room.id, events[2].id)!
  assert.equal(store.events(fork.id).length, 3)
  assert.ok(engine.skill(room.id)?.steps.some((s) => /Grok|Research/i.test(s)))
  store.flush()
})

test('room: natural codename routing and multi-target no-handoff', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'hysails-route-'))
  const mock = await startMockProvider((call) => ({ text: `${call.agent} answered.` }))
  t.after(() => mock.close())

  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const { useConnectors } = await import('../electron/agents')
  const store = new Store(join(root, 'data'), { seal: (v: string) => v, open: (v: string) => v })
  store.saveSettings({ route: 'order', connectors: makeConnectors(mock.base, ['claude', 'grok']) })
  useConnectors(store.settings.connectors)
  for (const id of ['claude', 'grok']) store.setKey(`conn:${id}`, id)

  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] })
  await engine.refresh()
  const room = engine.create({ crew: ['claude', 'grok'], workspace: root })
  engine.send(room.id, 'Hey Claude and Grok, compare this.', 'plan')
  await engine.idle(room.id)

  const said = store.events(room.id).filter((e) => e.kind === 'say').map((e) => (e as { who: string }).who)
  assert.deepEqual(said, ['claude', 'grok'])
  store.flush()
})

test('room: checkpoints, rewind and project memory', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'hysails-snap-'))
  const work = join(root, 'work')
  mkdirSync(work)
  writeFileSync(join(work, 'page.html'), '<h1>v1</h1>')

  const mock = await startMockProvider(() => ({ text: 'Updated heading.' }))
  t.after(() => mock.close())

  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const { Snapshots } = await import('../electron/snap')
  const { useConnectors } = await import('../electron/agents')
  const store = new Store(join(root, 'data'), { seal: (v: string) => v, open: (v: string) => v })
  store.saveSettings({ connectors: makeConnectors(mock.base, ['claude']) })
  useConnectors(store.settings.connectors)
  store.setKey('conn:claude', 'claude')

  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] }, undefined, new Snapshots(join(root, 'snaps')))
  await engine.refresh()
  const room = engine.create({ crew: ['claude'], workspace: work })

  engine.send(room.id, 'Make the heading say hello', 'workspace', { files: [join(work, 'page.html')] })
  await engine.idle(room.id)
  const first = store.events(room.id)[0] as Extract<ReturnType<typeof store.events>[number], { kind: 'you' }>
  assert.deepEqual(first.files, [join(work, 'page.html')])
  assert.equal(store.room(room.id)!.checkpoints?.[0].event, first.id)

  writeFileSync(join(work, 'page.html'), '<h1>hello</h1>')
  writeFileSync(join(work, 'extra.css'), 'h1{}')
  assert.deepEqual((await engine.changedSince(room.id, first.id)).sort(), ['extra.css', 'page.html'])
  const diff = await engine.changesFor(room.id, first.id)
  const page = diff.find((f) => f.path === 'page.html')!
  assert.equal(page.status, 'modified')
  assert.deepEqual([page.added, page.removed], [1, 1])
  assert.match(page.patch, /^-<h1>v1<\/h1>$/m)
  assert.match(page.patch, /^\+<h1>hello<\/h1>$/m)
  assert.equal(diff.find((f) => f.path === 'extra.css')?.status, 'added')

  const r = await engine.rewind(room.id, { event: first.id })
  assert.equal(readFileSync(join(work, 'page.html'), 'utf8'), '<h1>v1</h1>')
  assert.ok(!existsSync(join(work, 'extra.css')))
  assert.equal(r.removed, 1)
  await engine.rewind(room.id, { ref: r.undo })
  assert.equal(readFileSync(join(work, 'page.html'), 'utf8'), '<h1>hello</h1>')
  assert.ok(existsSync(join(work, 'extra.css')))

  assert.deepEqual(engine.setProject(room.id, true), ['AGENTS.md'])
  assert.match(readFileSync(join(work, 'AGENTS.md'), 'utf8'), /Make the heading say hello/)
  engine.setProject(room.id, false)
  assert.equal(existsSync(join(work, 'AGENTS.md')), false)
  store.flush()
})

test('room: a failed side by side slot stays empty', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'hysails-arena-'))
  const mock = await startMockProvider((call) => {
    if (call.agent === 'codex') return { status: 429, error: 'Rate limit reached' }
    return { text: `${call.agent} ok` }
  })
  t.after(() => mock.close())

  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const { useConnectors } = await import('../electron/agents')
  const store = new Store(join(root, 'data'), { seal: (v: string) => v, open: (v: string) => v })
  store.saveSettings({ connectors: makeConnectors(mock.base, ['codex', 'claude', 'grok']) })
  useConnectors(store.settings.connectors)
  for (const id of ['codex', 'claude', 'grok']) store.setKey(`conn:${id}`, id)

  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] })
  await engine.refresh()
  const room = engine.create({ crew: ['codex', 'claude', 'grok'], workspace: root })
  engine.send(room.id, 'testing', 'workspace', { arena: true })
  await engine.idle(room.id)

  const events = store.events(room.id)
  const said = events.filter((e) => e.kind === 'say').map((e) => (e as { who: string }).who).sort()
  assert.deepEqual(said, ['claude', 'grok'])
  const wall = events.find((e) => e.kind === 'wall') as Extract<typeof events[number], { kind: 'wall' }>
  assert.equal(wall.from, 'codex')
  assert.equal(wall.to, '')
  assert.ok(wall.arena)
  store.flush()
})

test('room: a message sent mid-turn is not lost', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'hysails-heard-'))
  let firstStarted!: () => void
  const waitFirst = new Promise<void>((r) => { firstStarted = r })
  const mock = await startMockProvider(async (_call, idx) => {
    if (idx === 0) {
      firstStarted()
      await new Promise((r) => setTimeout(r, 40))
    }
    return { text: `Done ${idx}` }
  })
  t.after(() => mock.close())

  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const { useConnectors } = await import('../electron/agents')
  const store = new Store(join(root, 'data'), { seal: (v: string) => v, open: (v: string) => v })
  store.saveSettings({ connectors: makeConnectors(mock.base, ['claude']) })
  useConnectors(store.settings.connectors)
  store.setKey('conn:claude', 'claude')

  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] })
  await engine.refresh()
  const room = engine.create({ crew: ['claude'], workspace: root })
  engine.send(room.id, 'Fix the login bug', 'workspace')
  await waitFirst
  engine.send(room.id, 'Also update the README', 'workspace')
  await engine.idle(room.id)

  assert.equal(mock.calls.length, 2)
  assert.ok(!mock.calls[0].prompt.includes('Also update the README'))
  assert.ok(mock.calls[1].prompt.includes('Also update the README'))
  store.flush()
})

test('checkpoints: skip heavy files and refuse to rewind on a failed stage', { skip: process.platform === 'win32' }, async () => {
  const { execFileSync } = await import('node:child_process')
  const { readdirSync } = await import('node:fs')
  const root = mkdtempSync(join(tmpdir(), 'hysails-snapcap-'))
  const work = join(root, 'work')
  mkdirSync(join(work, 'dist'), { recursive: true })
  writeFileSync(join(work, 'app.js'), 'one')
  writeFileSync(join(work, 'dist', 'app.min.js'), 'built')
  writeFileSync(join(work, 'clip.mov'), '')
  truncateSync(join(work, 'clip.mov'), 26 << 20)
  const { Snapshots } = await import('../electron/snap')
  const snaps = new Snapshots(join(root, 'snaps'))
  const first = await snaps.take(work, 'first')
  assert.ok(first)
  const [repo] = readdirSync(join(root, 'snaps'))
  const git = (...args: string[]) => execFileSync('git', args, { env: { ...process.env, GIT_DIR: join(root, 'snaps', repo), GIT_WORK_TREE: work }, cwd: work }).toString()
  assert.deepEqual(git('ls-tree', '-r', '--name-only', first!.ref).trim().split('\n'), ['app.js'])

  writeFileSync(join(work, 'app.js'), 'two')
  writeFileSync(join(root, 'snaps', repo, 'index.lock'), '')
  assert.equal(await snaps.take(work, 'locked'), null, 'a stage that fails is not committed')
  await assert.rejects(snaps.restore(work, first!.ref), /nothing was changed/)
  assert.equal(readFileSync(join(work, 'app.js'), 'utf8'), 'two')
})

test('room: a reply cut off by a limit is carried on', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'hysails-cut-'))
  const mock = await startMockProvider((call) => {
    if (call.agent === 'codex') return { streamCut: { delta: 'Next I will deploy the', error: 'Rate limit reached, resets in 2h' } }
    return { text: 'Finished deploying.' }
  })
  t.after(() => mock.close())

  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const { useConnectors } = await import('../electron/agents')
  const store = new Store(join(root, 'data'), { seal: (v: string) => v, open: (v: string) => v })
  store.saveSettings({ route: 'order', connectors: makeConnectors(mock.base, ['codex', 'claude']) })
  useConnectors(store.settings.connectors)
  for (const id of ['codex', 'claude']) store.setKey(`conn:${id}`, id)

  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] })
  await engine.refresh()
  const room = engine.create({ crew: ['codex', 'claude'], workspace: root })
  engine.send(room.id, 'Build and deploy the site', 'workspace')
  await engine.idle(room.id)

  const events = store.events(room.id)
  assert.deepEqual(events.map((e) => e.kind), ['you', 'wall', 'say'])
  const wall = events[1] as Extract<typeof events[number], { kind: 'wall' }>
  assert.equal(wall.from, 'codex')
  assert.equal(wall.to, 'claude')
  const reply = events[2] as Extract<typeof events[number], { kind: 'say' }>
  assert.equal(reply.who, 'claude')
  assert.equal(reply.text, 'Finished deploying.')
  assert.equal(mock.calls[1].agent, 'claude')
  store.flush()
})

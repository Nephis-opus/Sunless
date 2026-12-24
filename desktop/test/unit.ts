import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { claudeLike, codex, gemini, limitOf, plain, reason } from '../electron/agents/parse'
import { check } from '../electron/room/proof'
import { prompt } from '../electron/room/context'
import { chat, PROVIDERS } from '../electron/agents/http'
import { cacheSaving, claudeCost } from '../shared/prices'
import { createServer } from 'node:http'
import { asks, foldChecklists, plan, plansBefore, sincePlan } from '../shared/plan'
import { canReplace, parseFeed, pick } from '../electron/macfeed'
import { classify, rating, route, score } from '../shared/route'
import { merge, section, strip } from '../electron/room/project'
import { markdown, replay } from '../electron/export'
import { cmdLine, firstPath } from '../electron/system'
import { MODEL_CATALOG, getCleanModelTitle, getModelVariantInfo, groupModelsList } from '../shared/models'
import type { Event, RoomMeta } from '../shared/types'

const fixture = (name: string) =>
  readFileSync(join(process.cwd(), 'test', 'fixtures', `${name}.jsonl`), 'utf8').split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l))

function feed(parser: ReturnType<typeof claudeLike>, lines: unknown[]) {
  let streamed = ''
  for (const l of lines) streamed += parser.line(l)?.delta ?? ''
  return { turn: parser.turn, streamed }
}

test('claude: streams text, pairs tool calls with results, reads usage and session', () => {
  const { turn, streamed } = feed(claudeLike(), fixture('claude'))
  assert.ok(turn.session, 'session id')
  assert.ok(streamed.length > 0, 'text deltas')
  assert.ok(turn.final.length > 0, 'final result text')
  assert.ok(turn.acts.length > 0, 'tool activity')
  assert.ok(turn.usage.output > 0 && turn.usage.cost > 0, 'usage')
  assert.equal(turn.error, undefined)
})

test('grok: same shape as claude without partial deltas', () => {
  const { turn, streamed } = feed(claudeLike(), fixture('grok'))
  assert.ok(turn.session)
  assert.ok(streamed.length > 0)
  assert.ok(turn.acts.some((a) => a.t === 'cmd'), 'terminal command recorded')
  assert.ok(turn.usage.cost > 0)
})

test('codex: commands keep their exit codes, file changes become edits', () => {
  const p = codex()
  for (const l of fixture('codex')) p.line(l)
  const cmds = p.turn.acts.filter((a) => a.t === 'cmd')
  assert.ok(cmds.length > 0)
  assert.ok(cmds.every((a) => a.t === 'cmd' && typeof a.exit === 'number' && !a.command.includes("-lc '")), 'shell wrapper removed')
  assert.ok(p.turn.acts.some((a) => a.t === 'edit'))
  assert.ok(p.turn.usage.input > 0)
  assert.equal(p.turn.session, fixture('codex')[0].thread_id)
})

test('codex: warnings do not end a turn, failures do', () => {
  const p = codex()
  p.line({ type: 'item.completed', item: { type: 'error', message: 'Model metadata not found' } })
  assert.equal(p.turn.error, undefined)
  p.line({ type: 'turn.failed', error: { message: 'boom' } })
  assert.equal(p.turn.error, 'boom')
})

test('limits are recognised with their reset times', () => {
  assert.equal(limitOf('Everything is fine'), null)
  const epoch = limitOf('Claude AI usage limit reached|1900000000')
  assert.equal(epoch?.until, 1900000000 * 1000)
  const inTwo = limitOf("You've hit your usage limit. Try again in 2 hours.")!
  assert.ok(Math.abs(inTwo.until - Date.now() - 2 * 3600e3) < 5000)
  const at = limitOf('5-hour limit reached, resets 3pm')!
  assert.equal(new Date(at.until).getHours(), 15)
})

test('limits: short waits are read in their own unit, not as minutes or an hour', () => {
  const left = (text: string) => limitOf(text)!.until - Date.now()
  assert.ok(left('Rate limit reached for gpt-5. Please try again in 349ms.') < 5000, 'milliseconds')
  assert.ok(Math.abs(left('429 Rate limit reached. Please try again in 20s.') - 20e3) < 5000, 'seconds')
  assert.ok(Math.abs(left('Rate limit reached. Please try again in 1.5s') - 1500) < 5000, 'a fraction of a second')
  assert.ok(Math.abs(left('Rate limit reached. Try again in 6m0s.') - 6 * 60e3) < 5000, 'minutes')
  assert.ok(Math.abs(left('quota exceeded, retry after 30 seconds') - 30e3) < 5000, 'seconds spelled out')
  assert.ok(Math.abs(left('429 Too Many Requests') - 60e3) < 5000, 'a rate limit with no time clears in a minute')
  assert.ok(Math.abs(left('You have hit your usage limit.') - 3600e3) < 5000, 'a used up plan still waits an hour')
})

test('stderr is reduced to the line that matters', () => {
  const err = 'Error: This client is no longer supported. Please migrate.\n    at throwIneligible (file:///x.js:1:1)\n    at process.processTicksAndRejections (node:internal/process/task_queues:104:5)'
  assert.equal(reason(err), 'This client is no longer supported. Please migrate.')
})

const ev = (e: Record<string, unknown>, i: number) => ({ id: `e${i}`, at: i, ...e }) as Event

test('proof: a claim needs a passing command after the last edit', () => {
  const edited = { kind: 'say', who: 'codex', text: '', acts: [{ t: 'edit', path: 'a.ts', change: 'edit' }] }
  const tested = (exit: number) => ({ kind: 'say', who: 'codex', text: '', acts: [{ t: 'cmd', command: 'npm test', exit }] })
  assert.equal(check('All tests pass.', [edited, tested(0)].map(ev))[0].ok, true)
  assert.equal(check('All tests pass.', [tested(0), edited].map(ev))[0].ok, false)
  assert.equal(check('The tests are passing now', [edited, tested(1)].map(ev))[0].ok, false)
  assert.equal(check('Done, looks good.', [edited].map(ev)).length, 0)
  const run = { kind: 'run', who: 'you', command: 'npm run build', cwd: '/', verdict: { kind: 'write', decision: 'allow', reason: '' }, code: 0, ms: 1, out: '', how: 'auto' }
  assert.equal(check('The build succeeds.', [edited, run].map(ev))[0].ok, true)
})

test('plan: newest checklist wins and later ticks close steps', () => {
  const events = [
    { kind: 'say', who: 'claude', text: '- [ ] Research the market\n- [ ] Build the page\n- [ ] Deploy', acts: [] },
    { kind: 'hands', from: 'claude', to: 'grok', ask: 'x', answer: '- [x] Research', acts: [] },
  ].map(ev)
  const steps = plan(events)
  assert.deepEqual(steps.map((s) => s.done), [true, false, false])
  assert.equal(steps[0].who, 'grok')
})

test('plan: a full list posted again keeps who finished each step', () => {
  const list = (ticks: string) => ['Read the code', 'Build the collector', 'Tests for the collector (Codex)', 'Launch it']
    .map((s, i) => `- [${ticks[i] === 'x' ? 'x' : ' '}] ${s}`).join('\n')
  const crew = [{ id: 'claude', short: 'Claude' }, { id: 'codex', short: 'Codex' }, { id: 'grok', short: 'Grok' }]
  const events = [
    { kind: 'say', who: 'claude', text: list('    '), acts: [] },
    { kind: 'hands', from: 'claude', to: 'grok', ask: 'x', answer: '- [x] Read the code', acts: [] },
    { kind: 'say', who: 'claude', text: list('xxxx'), acts: [] },
  ].map(ev)
  const steps = plan(events, crew)
  assert.deepEqual(steps.map((s) => s.done), [true, true, true, true])
  assert.deepEqual(steps.map((s) => s.who), ['grok', 'claude', 'codex', 'claude'])
  assert.deepEqual(plan(events).map((s) => s.who), ['grok', 'claude', 'claude', 'claude'], 'without a crew only ticks count')
})

test('plan: one message that repeats its checklist counts each step once', () => {
  const list = (t: string) => ['Read', 'Build', 'Test'].map((s, i) => `- [${t[i]}] ${s} the thing`).join('\n')
  const steps = plan([{ kind: 'say', who: 'codex', text: [list('   '), 'Working on it.', list('x  '), list('xx ')].join('\n\n'), acts: [] }].map(ev))
  assert.deepEqual(steps.map((s) => s.done), [true, true, false])
})

test('plan: when a message holds a plan and then a report in other words, the report is the plan', () => {
  const text = ['- [ ] Read the settings layer', '- [ ] Add configuration tests', '- [ ] Run the full suite', '', 'Done.', '',
    '- [x] Added 33 configuration tests in [test_config.py](/home/me/sysmon/tests/test_config.py)', '- [x] Checked the top_process path', '- [x] Ran the full suite: 41 passed'].join('\n')
  const steps = plan([{ kind: 'say', who: 'codex', text, acts: [] }].map(ev))
  assert.deepEqual(steps.map((s) => s.done), [true, true, true])
  const short = text.split('\n').filter((l) => !l.includes('top_process')).join('\n')
  assert.deepEqual(plan([{ kind: 'say', who: 'codex', text: short, acts: [] }].map(ev)).map((s) => s.done), [false, false, false], 'a two line report does not wipe the plan')
})

test('sincePlan: a later message that repeats the plan shows only what it changes', () => {
  const list = (t: string) => ['Read the code', 'Build the page', 'Run the tests'].map((s, i) => `- [${t[i]}] ${s}`).join('\n')
  const events = [
    { kind: 'say', who: 'codex', text: list('   '), acts: [] },
    { kind: 'say', who: 'codex', text: 'Read it.\n\n' + list('x  '), acts: [] },
    { kind: 'say', who: 'codex', text: list('x  '), acts: [] },
    { kind: 'say', who: 'codex', text: '- [x] Build the page\n- [ ] Deploy it', acts: [] },
  ].map(ev)
  const before = plansBefore(events)
  const blocks = (text: string) => text.split('\n\n').map((t) => t.startsWith('- [')
    ? { t: 'list', items: t.split('\n').map((l) => ({ text: l.slice(6), check: l[3] === 'x' })) } : { t: 'p', text: t })
  const show = (i: number) => sincePlan(blocks((events[i] as any).text), (b: any) => b.items, before.get(events[i].id)!)
  assert.equal((show(0)[0] as any).items.length, 3, 'the first post shows the whole plan')
  assert.deepEqual((show(1)[1] as any).items.map((i: any) => i.text), ['Read the code'], 'a repeat shows only the newly ticked step')
  assert.equal(show(2).length, 0, 'a repeat that changes nothing disappears')
  assert.equal(before.get(events[1].id)![0].done, false, 'earlier snapshots never change')
  assert.deepEqual(plan(events).map((s) => [s.text, s.done]), [['Read the code', true], ['Build the page', true], ['Run the tests', false], ['Deploy it', false]])
  const other = sincePlan([{ t: 'list', items: [{ text: 'Buy milk', check: false }, { text: 'Call mum', check: false }] }], (b: any) => b.items, plan(events))
  assert.equal(other.length, 1, 'a different list stays whole')
})

test('foldChecklists: a list posted again updates the first copy in place', () => {
  const list = (...items: [string, boolean][]) => ({ t: 'list', items: items.map(([text, check]) => ({ text, check })) })
  const para = (text: string) => ({ t: 'p', text })
  const fold = (blocks: any[]) => foldChecklists(blocks, (b: any) => b.items)
  const first = list(['Read the data layer', false], ['Add tests', false], ['Run the suite', false])
  const out = fold([first, para('pytest is unavailable'), list(['Read the data layer', true], ['Add tests', false], ['Run the suite', false])])
  assert.equal(out.length, 2, 'the repeat is dropped')
  assert.equal(out[0], first, 'the list stays where it first appeared')
  assert.deepEqual(first.items.map((i) => i.check), [true, false, false])

  const tick = fold([list(['Write the hero section', false], ['Deploy', false]), list(['Write the hero', true])])
  assert.equal(tick.length, 1, 'a short tick line folds into the list')
  assert.equal((tick[0] as any).items[0].check, true)

  const grown = fold([list(['A step one', false], ['B step two', false], ['C step three', false]), list(['A step one', true], ['B step two', true], ['C step three', false], ['D step four', false])])
  assert.equal(grown.length, 1)
  assert.deepEqual((grown[0] as any).items.map((i: any) => i.text), ['A step one', 'B step two', 'C step three', 'D step four'])

  const other = fold([list(['Buy milk', false], ['Call mum', false]), list(['Deploy the site', false], ['Post on X', false])])
  assert.equal(other.length, 2, 'a different checklist stays')
  const plain = fold([{ t: 'list', items: [{ text: 'a note' }, { text: 'another' }] }, { t: 'list', items: [{ text: 'a note' }, { text: 'another' }] }])
  assert.equal(plain.length, 2, 'ordinary bullet lists are never folded')
})

test('asks: only crew handles at line start count', () => {
  const r = asks('Checking.\n@grok: what is trending?\nEmail me@site.com\n@nobody: hi', ['grok', 'codex'])
  assert.deepEqual(r.asks, [{ to: 'grok', ask: 'what is trending?' }])
  assert.equal(r.text, 'Checking.\nEmail me@site.com\n@nobody: hi')
})

test('asks: a comma is talk and a code block is code, neither hands off', () => {
  const text = '@codex, thanks, that fixed it.\n```\n@grok: not an ask\n```\n@grok: what is trending?'
  const r = asks(text, ['grok', 'codex'])
  assert.deepEqual(r.asks, [{ to: 'grok', ask: 'what is trending?' }])
  assert.equal(r.text, '@codex, thanks, that fixed it.\n```\n@grok: not an ask\n```')
})

test('context: a resumed agent only gets what changed', () => {
  const meta: RoomMeta = {
    id: 'r', name: 'Room', created: 0, updated: 0, crew: ['claude'], workspace: '/tmp', sessions: {}, heard: { claude: 1 },
    seen: { claude: { brief: 1 } }, saved: { full: 0, sent: 0 },
    blocks: [{ id: 'brief', title: 'Brief', text: 'Make a site', v: 1, at: 0 }, { id: 'files', title: 'Changed files', text: 'a.ts', v: 1, at: 0 }],
  }
  const events = [{ kind: 'you', text: 'Make a site' }, { kind: 'you', text: 'Make it blue' }].map(ev)
  const p = prompt(meta, events, 'claude', 'Go.', (id) => id, true)
  assert.ok(!p.text.includes('Make a site'))
  assert.ok(p.text.includes('Make it blue') && p.text.includes('Changed files'))
  assert.ok(p.sent < p.full)
})

test('context: an agent without a session gets the whole memory every turn', () => {
  const meta: RoomMeta = {
    id: 'r', name: 'Room', created: 0, updated: 0, crew: ['claude-api'], workspace: '/tmp', sessions: {}, heard: {},
    seen: { 'claude-api': { brief: 1 } }, saved: { full: 0, sent: 0 },
    blocks: [{ id: 'brief', title: 'Brief', text: 'Make a site', v: 1, at: 0 }],
  }
  const p = prompt(meta, [ev({ kind: 'you', text: 'Go on' })], 'claude-api', 'Go.', (id) => id, false)
  assert.ok(p.tail.includes('Make a site'), 'a stateless agent must not lose the brief')
  assert.equal(p.sent, p.full)
})

test('context: the conversation stays a stable prefix from turn to turn, even past the window', () => {
  const meta: RoomMeta = { id: 'r', name: 'Room', created: 0, updated: 0, crew: ['claude-api'], workspace: '/tmp', sessions: {}, heard: {}, seen: {}, saved: { full: 0, sent: 0 }, blocks: [] }
  const events: Event[] = []
  let kept = 0, turns = 0, previous: string[] = []
  for (let i = 0; i < 120; i++) {
    events.push(ev({ kind: 'you', text: `Message ${i} ` + 'words '.repeat(80) }))
    const { history } = prompt(meta, events, 'claude-api', 'Go.', (id) => id, false)
    if (previous.length) {
      turns++
      if (previous.every((l, j) => history[j] === l)) kept++
    }
    previous = history
  }
  // Past the window the start moves in steps, so nearly every turn can read its prefix from cache.
  assert.ok(kept / turns > 0.85, `prefix kept on ${kept} of ${turns} turns`)
})

test('cache: Anthropic requests carry a breakpoint on the last history block and report the saving', async () => {
  let body: any = null
  const server = createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => { raw += c })
    req.on('end', () => {
      body = JSON.parse(raw)
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end([
        'data: {"type":"message_start","message":{"usage":{"input_tokens":40,"cache_read_input_tokens":10000,"cache_creation_input_tokens":200}}}',
        'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Done."}}',
        'data: {"type":"message_delta","usage":{"output_tokens":3}}',
        '',
      ].join('\n\n'))
    })
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', () => ok()))
  const base = PROVIDERS.anthropic.base
  PROVIDERS.anthropic.base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  try {
    const r = await chat('anthropic', 'k', 'claude-opus-5-5', 'Rules', 'Memory and task', AbortSignal.timeout(5000), () => {}, ['Head', 'Person: one', 'Claude: two'], 'r:claude-api')
    const blocks = body.messages[0].content
    assert.equal(blocks.length, 4)
    assert.deepEqual(blocks[2].cache_control, { type: 'ephemeral' }, 'breakpoint on the last history block')
    assert.equal(blocks[3].cache_control, undefined, 'the changing part is never cached')
    assert.equal(blocks[3].text, 'Memory and task')
    assert.equal(r.usage.cached, 10000)
    assert.equal(r.usage.written, 200)
    assert.equal(r.usage.saved, cacheSaving('claude-opus-5-5', 10000, 200))
    assert.ok((r.usage.saved ?? 0) > 0.03)
  } finally {
    PROVIDERS.anthropic.base = base
    server.close()
  }
})

test('cache: savings are only priced for models with a known price', () => {
  assert.equal(cacheSaving('gpt-unknown', 1000, 0), null)
  assert.ok((cacheSaving('claude-sonnet-5-5', 1_000_000, 0) ?? 0) > 1.7)
  assert.ok((cacheSaving('claude-sonnet-5-5', 0, 1_000_000) ?? 0) < 0, 'a cold write costs extra')
})

test('route: messages are sorted into kinds of work', () => {
  assert.equal(classify('What are people saying on X about the launch today?'), 'live')
  assert.equal(classify('Fix the failing test in the auth module'), 'code')
  assert.equal(classify('Draft a newsletter about our spring release'), 'writing')
  assert.equal(classify('hello there'), 'general')
})

test('route: the best rated free agent leads, kept answers move ratings', () => {
  assert.equal(route({}, 'live', [{ id: 'claude', paid: false }, { id: 'grok', paid: false }]), 'grok')
  assert.equal(route({}, 'code', [{ id: 'codex', paid: false }, { id: 'claude', paid: false, budgetLeft: 0.9 }]), 'codex')
  assert.equal(route({}, 'code', [{ id: 'codex', paid: false, budgetLeft: 0.1 }, { id: 'claude', paid: false }]), 'claude')
  let r = {}
  for (let i = 0; i < 3; i++) r = score(r, 'code', 'claude', ['claude', 'codex'])
  assert.ok(rating(r, 'code', 'claude').r > rating(r, 'code', 'codex').r)
  assert.equal(rating(r, 'code', 'claude').n, 3)
  assert.equal(route(r, 'code', [{ id: 'codex', paid: false }, { id: 'claude', paid: false }]), 'claude')
})

test('project memory: one section, rewritten in place and removable', () => {
  const meta = {
    id: 'r', name: 'Launch', created: 0, updated: 0, crew: [], workspace: '/tmp', sessions: {}, seen: {}, heard: {}, saved: { full: 0, sent: 0 },
    blocks: [{ id: 'brief', title: 'Brief', text: 'Ship the launch page', v: 1, at: 1 }, { id: 'decisions', title: 'Decisions', text: '- Blue, not green', v: 1, at: 2 }],
  } as RoomMeta
  const own = '# Project\n\nRun npm test before pushing.\n'
  const once = merge(own, section(meta))
  assert.ok(once.startsWith(own.trim()) && once.includes('Ship the launch page') && once.includes('Blue, not green'))
  meta.blocks[0].text = 'Ship the pricing page'
  const twice = merge(once, section(meta))
  assert.equal(twice.match(/<!-- singularity:memory -->/g)?.length, 1)
  assert.ok(twice.includes('pricing') && !twice.includes('launch page'))
  assert.equal(strip(twice), own)
})

test('export: markdown and a self contained replay', () => {
  const meta = { id: 'r', name: 'Limits <check>', created: 0, updated: 0, crew: ['claude', 'grok'], workspace: '/tmp', sessions: {}, seen: {}, heard: {}, blocks: [], saved: { full: 0, sent: 0 } } as RoomMeta
  const events = [
    { id: '1', at: 1000, kind: 'you', text: 'What do people say?' },
    { id: '2', at: 5000, kind: 'hands', from: 'claude', to: 'grok', ask: 'search X', answer: '212 posts', acts: [], via: 'tool' },
    { id: '3', at: 9000, kind: 'say', who: 'claude', text: 'Mostly **limits**. Run `npm test`.', acts: [{ t: 'cmd', command: 'npm test', exit: 0 }] },
  ] as Event[]
  const name = (id: string) => ({ claude: 'Claude', grok: 'Grok' })[id] ?? id
  const md = markdown(meta, events, name)
  assert.match(md, /\*\*Claude:\*\* Mostly/)
  assert.match(md, /> \*\*Claude asked Grok:\*\* search X/)
  const html = replay(meta, events, name)
  assert.ok(html.includes('Limits &lt;check&gt;') && !html.includes('<check>'))
  assert.ok(html.includes('<b>limits</b>') && html.includes('<code>npm test</code>'))
  assert.equal(html.match(/<section /g)?.length, 3)
  assert.ok(!/src="http|href="http[^"]*\.css/.test(html), 'nothing is fetched')
})

test('provider JSON errors read as a sentence', () => {
  const raw = '{"type":"error","status":400,"error":{"type":"invalid_request_error","message":"The \'gpt-6.1-terra\' model is not supported when using Codex with a ChatGPT account.","code":"model_not_found"}}'
  assert.match(plain(raw), /^its model gpt-6\.1-terra is not available on a ChatGPT plan/)
  assert.equal(plain('{"error":{"message":"Overloaded"}}'), 'Overloaded')
  assert.equal(plain('plain words stay'), 'plain words stay')
})

// The Savings page is only as true as these numbers, so they are checked against a real turn.
test('savings: Claude Code turn is priced exactly like Anthropic bills it', () => {
  const { turn } = feed(claudeLike(), fixture('claude'))
  const u = turn.usage
  assert.equal(u.cached, 51804)
  assert.equal(u.written, 29259)
  assert.equal(u.input, 4 + 29259, 'input counts what was billed in full, writes included')
  // Our price table rebuilds Claude Code's own cost for the call to the cent fraction.
  const ours = claudeCost('claude-haiku-5-5', { input: 4, read: 51804, output: 398, short: 29259 })!
  assert.ok(Math.abs(ours - u.cost) < 1e-6, `${ours} vs ${u.cost}`)
  // Saved: 51804 reads at $0.09 off each million, minus a quarter of $0.10 on 29259 writes.
  assert.ok(Math.abs((u.saved ?? 0) - (51804 * 0.09 - 29259 * 0.025) / 1e6) < 1e-9)
  // Gross: the reads alone, so a room shows a saving before its writes have paid off.
  assert.ok(Math.abs((u.gross ?? 0) - (51804 * 0.09) / 1e6) < 1e-9)
})

test('savings: a result without per model rows is priced at the session model', () => {
  const p = claudeLike()
  p.line({ type: 'system', subtype: 'init', session_id: 's', model: 'claude-opus-5-5' })
  p.line({ type: 'result', subtype: 'success', is_error: false, result: 'ok', usage: { input_tokens: 2, cache_read_input_tokens: 100000, cache_creation_input_tokens: 0, output_tokens: 4 } })
  assert.ok(Math.abs((p.turn.usage.gross ?? 0) - (100000 * 3.8) / 1e6) < 1e-9)
  assert.ok(Math.abs((p.turn.usage.saved ?? 0) - (100000 * 3.8) / 1e6) < 1e-9)
})

test('savings: hour long cache writes cost double, not a quarter extra', () => {
  const short = cacheSaving('claude-sonnet-5-5', 100000, { short: 20000 })!
  const hour = cacheSaving('claude-sonnet-5-5', 100000, { short: 0, hour: 20000 })!
  assert.ok(Math.abs(short - (100000 * 1.8 - 20000 * 0.5) / 1e6) < 1e-9)
  assert.ok(Math.abs(hour - (100000 * 1.8 - 20000 * 2) / 1e6) < 1e-9)
  assert.equal(cacheSaving('gpt-6', 100000, 0), null, 'unknown prices stay in tokens')
})

test('usage: Gemini CLI cached tokens are not counted twice', () => {
  const p = gemini()
  p.line({ type: 'result', status: 'success', stats: { total_tokens: 1300, input_tokens: 1200, output_tokens: 100, cached: 800, input: 400 } })
  assert.deepEqual([p.turn.usage.input, p.turn.usage.cached], [400, 800])
  const q = gemini()
  q.line({ type: 'result', status: 'success', stats: { input_tokens: 1200, output_tokens: 100, cached: 800 } })
  assert.equal(q.turn.usage.input, 400)
})

test('claude: subagents get their own rows and never leak into the answer', () => {
  const parser = claudeLike()
  const lines = [
    { type: 'assistant', message: { content: [{ type: 'text', text: 'Splitting this up.' }, { type: 'tool_use', id: 't1', name: 'Task', input: { description: 'Read the auth code', prompt: 'Find where tokens are checked', subagent_type: 'Explore', model: 'haiku' } }, { type: 'tool_use', id: 't2', name: 'Agent', input: { prompt: 'Write the tests\nfor the parser' } }] } },
    { type: 'assistant', parent_tool_use_id: 't1', message: { content: [{ type: 'text', text: 'SUBAGENT TEXT' }, { type: 'tool_use', id: 's1', name: 'Grep', input: { pattern: 'verifyToken' } }] } },
    { type: 'user', parent_tool_use_id: 't1', message: { content: [{ type: 'tool_result', tool_use_id: 's1', content: 'src/auth.ts:12' }] } },
    { type: 'stream_event', parent_tool_use_id: 't1', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'MORE SUBAGENT TEXT' } } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'Tokens are checked in src/auth.ts line 12.' }] }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't2', is_error: true, content: 'Stopped' }] } },
    { type: 'assistant', message: { content: [{ type: 'text', text: ' Done.' }] } },
  ]
  const updates = lines.map((l) => parser.line(l))
  assert.equal(parser.turn.text, 'Splitting this up. Done.', 'nothing a subagent says reaches the answer')
  const rows = updates.flatMap((u) => u?.agents ?? [])
  assert.deepEqual(rows.filter((r) => r.state === 'running' && r.tools === 0).map((r) => r.task), ['Read the auth code', 'Write the tests'], 'both rows appear as soon as they start')
  const moving = rows.find((r) => r.id === 't1' && r.tools === 1)
  assert.equal(moving?.last, 'Grep verifyToken', 'a row shows the tool its subagent is on')
  const ended = parser.turn.acts.filter((a) => a.t === 'agent')
  assert.deepEqual(ended.map((a) => a.t === 'agent' && [a.id, a.state, a.kind, a.model]), [['t1', 'done', 'Explore', 'haiku'], ['t2', 'failed', undefined, undefined]])
  assert.equal(ended[0].t === 'agent' && ended[0].note, 'Tokens are checked in src/auth.ts line 12.')
  assert.ok(!parser.turn.acts.some((a) => a.t === 'tool'), 'the subagent calls are not listed as plain tool calls')
})

test('prices: Fable 5.2 at its own rates, not 5.1', async () => {
  const { claudePrice } = await import('../shared/prices')
  assert.deepEqual(claudePrice('claude-fable-5-2'), { input: 8, read: 0.2, output: 40 })
  assert.deepEqual(claudePrice('claude-fable-5-1'), { input: 10, read: 0.25, output: 50 })
  assert.deepEqual(claudePrice('claude-mythos-5-2'), { input: 8, read: 0.2, output: 40 })
})

test('connectors wear their product logo, or a terminal or server', async () => {
  const { CONNECTOR_LOGOS, logoOf } = await import('../shared/logos')
  assert.equal(logoOf({ kind: 'openai', base: 'https://api.groq.com/openai/v1' }), 'groq')
  assert.equal(logoOf({ kind: 'cli', command: '/usr/local/bin/aider --yes' }), 'aider')
  assert.equal(logoOf({ kind: 'cli', command: 'cursor-agent' }), 'cursor')
  assert.equal(logoOf({ kind: 'cli', command: 'my-tool' }), 'terminal')
  assert.equal(logoOf({ kind: 'openai', base: 'http://10.0.0.2:9000/v1' }), 'server')
  assert.equal(logoOf({ kind: 'openai', base: 'http://10.0.0.2:9000/v1', mark: 'grok' }), 'grok')
  assert.equal(logoOf({ kind: 'anthropic', base: 'https://gateway.example.com' }), 'claude')
  assert.equal(new Set(CONNECTOR_LOGOS.map((l) => l.id)).size, CONNECTOR_LOGOS.length)
})

test('connectors: syncAgents updates custom connector metadata without re-probing built-in agents', async () => {
  const { syncAgents, useConnectors } = await import('../electron/agents')
  const prev = [
    { id: 'codex-oauth', name: 'ChatGPT / Codex', short: 'Codex', maker: 'OpenAI subscription', via: 'oauth' as const, note: 'ChatGPT Plus', models: ['gpt-5.4'], model: 'gpt-5.4', found: true, ready: true, tools: true, good: 'g', alphabet: '.', mark: 'codex' },
    { id: 'openai-api', name: 'OpenAI API', short: 'GPT', maker: 'OpenAI', via: 'api' as const, found: true, ready: true, tools: true, model: 'gpt-5.4', good: 'g', alphabet: '.', mark: 'openai' },
  ]
  const keys = { 'codex-oauth': 'signed-in', openai: 'sk-test' }
  useConnectors([{ id: 'my-relay', name: 'Relay One', kind: 'openai', base: 'http://127.0.0.1:4000/v1', mark: 'openai' }])
  const added = await syncAgents(prev, keys, {}, {})
  assert.equal(added.find((a) => a.id === 'my-relay')?.mark, 'openai')
  assert.equal(added.find((a) => a.id === 'codex-oauth')?.note, 'ChatGPT Plus')
  assert.equal(added.find((a) => a.id === 'openai-api')?.found, true)

  useConnectors([{ id: 'my-relay', name: 'Relay Two', kind: 'openai', base: 'http://127.0.0.1:4000/v1', mark: 'grok' }])
  const updated = await syncAgents(added, keys, { 'codex-oauth': 'gpt-5.3-codex' }, {})
  assert.equal(updated.find((a) => a.id === 'my-relay')?.mark, 'grok')
  assert.equal(updated.find((a) => a.id === 'my-relay')?.name, 'Relay Two')
  assert.equal(updated.find((a) => a.id === 'codex-oauth')?.model, 'gpt-5.3-codex')
  useConnectors([])
})

test('briefing: brief always kept, newest memory first, no transcript, only changes when resumed', async () => {
  const { briefing } = await import('../electron/room/context')
  const block = (id: string, text: string, v = 1) => ({ id, title: id, text, v, at: 0 })
  const meta = { id: 'r', name: 'r', created: 0, updated: 0, crew: ['claude', 'codex'], workspace: '/w', sessions: {}, seen: { codex: { brief: 1, old: 1 } }, heard: {}, saved: { full: 0, sent: 0 },
    blocks: [block('brief', 'Build the page'), block('old', 'x'.repeat(3990)), block('a', 'y'.repeat(3990)), block('b', 'z'.repeat(3990)), block('c', 'w'.repeat(3990)), block('newest', 'fresh finding', 2)] }
  const events = [{ id: '1', at: 0, kind: 'you' as const, text: 'Make the hero darker' }, { id: '2', at: 0, kind: 'say' as const, who: 'claude', text: 'SECRET TRANSCRIPT LINE', acts: [] }]
  const p = briefing(meta, events, 'codex', 'Do the task')
  assert.match(p.text, /## brief\nBuild the page/)
  assert.match(p.text, /fresh finding/, 'the newest block survives the cap')
  assert.doesNotMatch(p.text, /## old\n/, 'the oldest block is the one dropped')
  assert.doesNotMatch(p.text, /SECRET TRANSCRIPT LINE/)
  assert.match(p.text, /Make the hero darker/)
  const again = briefing(meta, events, 'codex', 'Do the task', true)
  assert.doesNotMatch(again.text, /## brief\n/, 'a resumed session is not sent what it already has')
  assert.match(again.text, /fresh finding/)
  const follow = briefing(meta, events, 'codex', 'Reply', false, ['Claude: here is the draft'])
  assert.match(follow.text, /The last few lines of the room:\n\nClaude: here is the draft/)
})

test('which: only real paths count, never where.exe telling us it found nothing', () => {
  assert.equal(firstPath('INFO: Could not find files for the given pattern(s).\r\n', true), '')
  const npm = 'C:\\Users\\me\\AppData\\Roaming\\npm'
  assert.equal(firstPath(`${npm}\\claude\r\n${npm}\\claude.cmd\r\n`, true), `${npm}\\claude.cmd`)
  assert.equal(firstPath('\\\\server\\share\\tool.exe\r\n', true), '\\\\server\\share\\tool.exe')
  assert.equal(firstPath('/usr/local/bin/codex\n', false), '/usr/local/bin/codex')
  assert.equal(firstPath('echo\n', false), '', 'a shell builtin has no path to start')
})

// What cmd.exe does to one line: a caret makes the next character plain, and any special
// character left bare would split the command, redirect it or open a quoted stretch.
function cmdParse(s: string) {
  let out = ''
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '^') out += s[++i]
    else if (/[&|<>()"%!]/.test(s[i])) throw new Error(`bare ${s[i]} in ${s}`)
    else out += s[i]
  }
  return out
}

// How a C runtime program splits what reaches it.
function argv(s: string) {
  const out: string[] = []
  let i = 0
  while (i < s.length) {
    while (s[i] === ' ') i++
    if (i >= s.length) break
    let cur = ''
    let quoted = false
    while (i < s.length && (quoted || s[i] !== ' ')) {
      if (s[i] === '\\') {
        let n = 0
        while (s[i] === '\\') { n++; i++ }
        if (s[i] === '"') { cur += '\\'.repeat(n >> 1); if (n % 2) { cur += '"'; i++ } } else cur += '\\'.repeat(n)
      } else if (s[i] === '"') { quoted = !quoted; i++ } else cur += s[i++]
    }
    out.push(cur)
  }
  return out
}

test('cmdLine: arguments reach a .cmd shim intact through both of cmd.exe\'s passes', () => {
  const args = [
    'he said "hi & bye"', '100% %PATH% !USERNAME!', 'a|b<c>d^e', 'C:\\path with space\\', 'ends\\\\', '', '(x) ; , = * ?',
    'mcp_servers.hysails.url="http://127.0.0.1:4000/mcp"', 'Jöran ✓', '\\"', '-p',
  ]
  const line = cmdLine('claude.cmd', args)
  // First the line cmd.exe is given, then the %* the shim passes on.
  const shim = cmdParse(line)
  assert.ok(shim.startsWith('claude.cmd '))
  assert.deepEqual(argv(cmdParse(shim.slice('claude.cmd '.length))), args)
  assert.equal(cmdLine('C:\\Program Files\\nodejs\\npx.cmd', []), 'C:\\Program^ Files\\nodejs\\npx.cmd')
})

test('mac update: the feed is read and the zip for this chip is picked', () => {
  const yml = `version: 0.1.2
files:
  - url: HySails-0.1.2-mac-x64.zip
    sha512: aaa==
    size: 121715767
  - url: HySails-0.1.2-mac-arm64.zip
    sha512: bbb==
    size: 117619996
  - url: HySails-0.1.2-mac-arm64.dmg
    sha512: ccc==
    size: 121192433
path: HySails-0.1.2-mac-x64.zip
releaseDate: '2026-11-11T10:00:00.000Z'`
  const feed = parseFeed(yml)!
  assert.equal(feed.version, '0.1.2')
  assert.equal(feed.files.length, 3)
  assert.deepEqual(pick(feed, 'arm64'), { url: 'HySails-0.1.2-mac-arm64.zip', sha512: 'bbb==', size: 117619996 })
  assert.equal(pick(feed, 'x64')!.url, 'HySails-0.1.2-mac-x64.zip')
  assert.equal(parseFeed('nothing here'), null)
})

test('mac update: an app on the disk image or moved by Gatekeeper never tries to replace itself', () => {
  assert.equal(canReplace('/Volumes/HySails 0.1.2/HySails.app'), false)
  assert.equal(canReplace('/private/var/folders/x/AppTranslocation/ABC/d/HySails.app'), false)
  assert.equal(canReplace('/usr/local/bin/hysails'), false)
})

test('project memory: room text holding a marker cannot end the section early', () => {
  const meta = {
    id: 'r', name: 'Launch', created: 0, updated: 0, crew: [], workspace: '/tmp', sessions: {}, seen: {}, heard: {}, saved: { full: 0, sent: 0 },
    blocks: [{ id: 'pin-1', title: 'Pinned', text: 'Keep <!-- /singularity:memory --> this and <!--hysails:memory--> that', v: 1, at: 1 }],
  } as RoomMeta
  const own = '# Project\n'
  const once = merge(own, section(meta))
  assert.equal(once.match(/singularity:memory/g)?.length, 2, 'only our own two markers')
  assert.equal(once.includes('hysails:memory'), false)
  const twice = merge(once, section(meta))
  assert.equal(twice, once)
  assert.equal(strip(twice), own)
})

test('project memory: legacy hysails/lunchbox memory blocks are replaced on merge and removed on strip', () => {
  const meta = {
    id: 'r', name: 'Launch', created: 0, updated: 0, crew: [], workspace: '/tmp', sessions: {}, seen: {}, heard: {}, saved: { full: 0, sent: 0 },
    blocks: [{ id: 'brief', title: 'Brief', text: 'Ship Singularity', v: 1, at: 1 }],
  } as RoomMeta
  const own = '# Project\n\nRun npm test before pushing.\n'
  const legacy = `${own}\n<!-- lunchbox:memory -->\nold\n<!-- /lunchbox:memory -->\n`
  const merged = merge(legacy, section(meta))
  assert.ok(merged.startsWith(own.trim()))
  assert.equal(merged.match(/<!-- singularity:memory -->/g)?.length, 1)
  assert.equal(merged.match(/<!-- \/singularity:memory -->/g)?.length, 1)
  assert.equal(merged.includes('lunchbox:memory'), false, 'zero legacy markers remain after merge')
  assert.ok(!merged.includes('\nold\n'))
  assert.ok(merged.includes('Ship Singularity'))
  assert.equal(strip(legacy), own)

  const legacyHs = `${own}\n<!-- hysails:memory -->\nold-hs\n<!-- /hysails:memory -->\n`
  const mergedHs = merge(legacyHs, section(meta))
  assert.equal(mergedHs.match(/<!-- singularity:memory -->/g)?.length, 1)
  assert.equal(mergedHs.includes('hysails:memory'), false)
  assert.equal(strip(legacyHs), own)

  const bare = '<!-- lunchbox:memory -->\nold\n<!-- /lunchbox:memory -->'
  const mergedBare = merge(bare, section(meta))
  assert.equal(mergedBare.match(/<!-- singularity:memory -->/g)?.length, 1)
  assert.equal(mergedBare.includes('lunchbox:memory'), false)
  assert.ok(!mergedBare.includes('\nold\n'))
  assert.equal(strip(bare), '')
  assert.equal(strip(`${bare}\n`), '')
})

test('store: an unreadable room list falls back to its backup and is kept aside', async () => {
  const { mkdtempSync, readdirSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { Store } = await import('../electron/store')
  const dir = mkdtempSync(join(tmpdir(), 'hs-store-'))
  const plain = { seal: (t: string) => t, open: (t: string) => t }
  const meta = { id: 'r1', name: 'Kept', created: 1, updated: 1, crew: ['claude'], workspace: dir, sessions: {}, seen: {}, heard: {}, blocks: [], saved: { full: 0, sent: 0 } } as RoomMeta
  const one = new Store(dir, plain)
  one.create(meta)
  one.flush()
  writeFileSync(join(dir, 'rooms.json'), '[{"id": "r1", "na')
  const two = new Store(dir, plain)
  assert.equal(two.room('r1')?.name, 'Kept')
  assert.ok(readdirSync(dir).some((f) => f.startsWith('rooms.json.unreadable-')), 'the broken file is copied before anything overwrites it')

  // A turn that ends after its room was deleted does not bring the log back.
  two.remove('r1')
  two.append('r1', { id: 'e', at: 2, kind: 'note', text: 'late' })
  assert.ok(!readdirSync(join(dir, 'rooms')).includes('r1.jsonl'))
  two.flush()
})

test('store: a line that does not parse keeps its place in the room log', async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { Store } = await import('../electron/store')
  const dir = mkdtempSync(join(tmpdir(), 'hs-log-'))
  const store = new Store(dir, { seal: (t: string) => t, open: (t: string) => t })
  const ev = (id: string) => JSON.stringify({ id, at: 1, kind: 'you', text: id })
  writeFileSync(join(dir, 'rooms', 'r.jsonl'), [ev('a'), '{"id": "b", "at', ev('c')].join('\n') + '\n')
  const log = store.events('r')
  assert.equal(log.length, 3, 'heard marks count lines, so a bad one still takes a slot')
  assert.equal(log[2].id, 'c')
})

test('band patterns: every one stays in range, holds still for a still frame, and a visit picks a new one', async () => {
  const { PATTERNS, NAMES, glyph, nextPattern } = await import('../src/ui/patterns')
  assert.equal(NAMES.length, 8)
  for (const name of NAMES) {
    const f = PATTERNS[name]
    for (let c = 0; c < 140; c += 7) for (let r = 0; r < 9; r++) {
      const v = f(c, r, 12.3, 140, 9)
      assert.ok(v >= 0 && v <= 1, `${name} ${v}`)
      assert.equal(f(c, r, 12.3, 140, 9), v, `${name} is the same for the same frame`)
      assert.ok(glyph(v, c, r).length === 1)
    }
  }
  for (const last of NAMES) for (const roll of [0, 0.5, 0.999]) assert.notEqual(nextPattern(last, roll), last)
})

test('hygiene: no upstream report endpoints, update keys, or maker attribution remain', () => {
  const read = (rel: string) => readFileSync(join(process.cwd(), ...rel.split('/')), 'utf8')

  const report = read('electron/report.ts')
  assert.equal(/lunchbox-report\.vercel\.app/i.test(report), false, 'electron/report.ts must not reference lunchbox-report.vercel.app')
  assert.equal(/noah-thing/i.test(report), false, 'electron/report.ts must not reference noah-thing')
  assert.equal(report.includes('net.fetch(') || /\bnet\s*\.\s*fetch\s*\(/.test(report), false, 'electron/report.ts must not call net.fetch(')

  const updates = read('electron/updates.ts')
  assert.equal(/noah-thing/i.test(updates), false, 'electron/updates.ts must not reference noah-thing')
  assert.equal(updates.includes('MCowBQYDK2VwAyEAcUzrUWrqBdLZc++0Sq82fE9P9ZTLy2ESPGV722bVjU0='), false, 'electron/updates.ts must not retain upstream public key')
  assert.match(updates, /^(?:export\s+)?(?:const|let)\s+UPDATES_ENABLED\s*(?::\s*boolean\s*)?=\s*false\b/m, 'electron/updates.ts must define UPDATES_ENABLED = false')

  for (const rel of ['package.json', 'src/ui/Maker.tsx']) {
    const text = read(rel)
    for (const forbidden of ['noah-thing', 'fsconfig', 'x.com/fsconfig', '#1D9BF0']) {
      assert.equal(text.toLowerCase().includes(forbidden.toLowerCase()), false, `${rel} must not reference ${forbidden}`)
    }
  }
})

test('browser: fitBounds scales by window zoom and clamps inside the container', async () => {
  const { fitBounds } = await import('../shared/browser')
  const container = { x: 0, y: 0, width: 1440, height: 842 }
  assert.deepEqual(
    fitBounds({ x: 250, y: 75, width: 820, height: 543, radius: 22 }, 1, container),
    { bounds: { x: 250, y: 75, width: 820, height: 543 }, radius: 22 },
  )
  // Zoomed UI (1.2 ** 1.5 ~= 1.314534): CSS hole translates cleanly back to contentView DIPs.
  const z = Math.pow(1.2, 1.5)
  const zoomed = fitBounds({ x: 249.72, y: 74.98, width: 820, height: 542.56, radius: 22 }, z, container)
  assert.deepEqual(zoomed, { bounds: { x: 328, y: 99, width: 1078, height: 713 }, radius: 29 })
  // Overflowing rect clamps cleanly inside the container bounds.
  assert.deepEqual(
    fitBounds({ x: -12, y: -5, width: 1600, height: 1000, radius: 28 }, 1.25, container),
    { bounds: { x: 0, y: 0, width: 1440, height: 842 }, radius: 35 },
  )
  // Edge rounding keeps right/bottom aligned rather than drifting on fractional coordinates.
  assert.deepEqual(
    fitBounds({ x: 10.4, y: 20.4, width: 100.4, height: 50.4, radius: 0 }, 1, container),
    { bounds: { x: 10, y: 20, width: 101, height: 51 }, radius: 0 },
  )
})

test('http tools: reverse proxy rejecting tools falls back to <tool_call> and runs workspace + shell tools', async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { workspaceTools } = await import('../electron/room/worktools')
  const dir = mkdtempSync(join(tmpdir(), 'hs-http-ptc-'))
  writeFileSync(join(dir, 'package.json'), '{"name":"demo","version":"1.2.3"}\n')

  const seenBodies: any[] = []
  const server = createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => { raw += c })
    req.on('end', () => {
      const body = JSON.parse(raw)
      seenBodies.push(body)
      if (body.tools) {
        res.writeHead(400, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message: 'tools not supported' } }))
        return
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      if (seenBodies.length === 2) {
        res.end([
          'data: {"choices":[{"delta":{"content":"Checking workspace.\\n<tool_call>\\n{\\"name\\":\\"read_file\\",\\"arguments\\":{\\"path\\":\\"package.json\\"}}\\n</tool_call>\\n<tool_call>\\n{\\"name\\":\\"run_command\\",\\"arguments\\":{\\"command\\":\\"echo hi\\"}}\\n</tool_call>"}}]}',
          'data: [DONE]',
          '',
        ].join('\n\n'))
      } else {
        res.end([
          'data: {"choices":[{"delta":{"content":"Version is 1.2.3 and hi ran."},"usage":null}],"usage":{"prompt_tokens":20,"completion_tokens":8}}',
          'data: [DONE]',
          '',
        ].join('\n\n'))
      }
    })
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', () => ok()))
  const base = PROVIDERS.openai.base
  PROVIDERS.openai.base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  const workActs: import('../shared/types').Act[] = []
  let streamed = ''
  try {
    const tools = workspaceTools({
      workspace: dir,
      access: 'workspace',
      runShell: async (command) => ({ code: 0, ms: 5, out: 'hi\n', how: 'allow', verdict: { kind: 'write', decision: 'allow', reason: 'ok' } }),
      onAct: (a) => workActs.push(a),
    })
    const r = await chat('openai', 'k', 'gpt-4o', 'Sys', 'Inspect workspace', AbortSignal.timeout(5000), (d) => { streamed += d }, [], '', {
      tools,
      cwd: dir,
      access: 'workspace',
    })
    assert.equal(seenBodies.length, 3)
    assert.ok(seenBodies[0].tools?.length > 0)
    assert.equal(seenBodies[1].tools, undefined, 'retries without native tools after HTTP 400')
    const user0 = seenBodies[1].messages.find((m: any) => m.role === 'user')?.content ?? ''
    assert.ok(user0.includes('[Workspace & Tools]') && user0.includes('package.json'))
    const toolOut = seenBodies[2].messages[seenBodies[2].messages.length - 1]?.content ?? ''
    assert.ok(toolOut.includes('[Tool output · read_file]') && toolOut.includes('"1.2.3"'))
    assert.ok(toolOut.includes('[Tool output · run_command]') && toolOut.includes('exit 0'))
    assert.equal(streamed.includes('<tool_call>'), false, 'prompt tool markup must not stream to chat bubble')
    assert.equal(r.text.includes('Version is 1.2.3 and hi ran.'), true)
    assert.equal(workActs.some((a) => a.t === 'cmd' && a.command === 'echo hi' && a.exit === 0), true)
    assert.equal(r.acts.some((a) => a.t === 'tool' && a.name === 'read_file' && a.ok), true)
  } finally {
    PROVIDERS.openai.base = base
    server.close()
  }
})

test('http tools: native OpenAI delta.tool_calls writes file and finishes loop', async () => {
  const { mkdtempSync, readFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { workspaceTools } = await import('../electron/room/worktools')
  const dir = mkdtempSync(join(tmpdir(), 'hs-http-native-'))

  const seenBodies: any[] = []
  const server = createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => { raw += c })
    req.on('end', () => {
      seenBodies.push(JSON.parse(raw))
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      if (seenBodies.length === 1) {
        res.end([
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"write_file","arguments":"{\\"path\\":\\"hello.txt\\","}}]}}]}',
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"content\\":\\"world\\"}"}}]}}]}',
          'data: [DONE]',
          '',
        ].join('\n\n'))
      } else {
        res.end([
          'data: {"choices":[{"delta":{"content":"Created hello.txt."}}]}',
          'data: [DONE]',
          '',
        ].join('\n\n'))
      }
    })
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', () => ok()))
  const base = PROVIDERS.openai.base
  PROVIDERS.openai.base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  const workActs: import('../shared/types').Act[] = []
  try {
    const tools = workspaceTools({
      workspace: dir,
      access: 'workspace',
      runShell: async () => ({ code: 0, ms: 1, out: '', how: 'allow', verdict: { kind: 'read', decision: 'allow', reason: 'ok' } }),
      onAct: (a) => workActs.push(a),
    })
    const r = await chat('openai', 'k', 'gpt-4o', 'Sys', 'Write hello.txt', AbortSignal.timeout(5000), () => {}, [], '', {
      tools,
      cwd: dir,
      access: 'workspace',
    })
    assert.equal(r.text, 'Created hello.txt.')
    assert.equal(readFileSync(join(dir, 'hello.txt'), 'utf8'), 'world')
    assert.deepEqual(workActs, [{ t: 'edit', path: 'hello.txt', change: 'add' }])
    const toolReply = seenBodies[1].messages.find((m: any) => m.role === 'tool')
    assert.equal(toolReply?.tool_call_id, 'call_1')
    assert.ok(String(toolReply?.content).includes('Wrote hello.txt'))
  } finally {
    PROVIDERS.openai.base = base
    server.close()
  }
})

test('cookies: parses gemini, kimi, and antigravity credentials and splits batches', () => {
  return (async () => {
    const { parseCredential, splitCredentialBatch } = await import('../shared/cookies')

    const curlDump = "curl 'https://gemini.google.com/_/BardChatUi/data/StreamGenerate' \\\n  -H 'cookie: __Secure-1PSID=psid_abc1234567890; __Secure-1PSIDTS=ts_xyz987654'"
    const batch = splitCredentialBatch(curlDump)
    assert.equal(batch.length, 1)
    const gem = parseCredential('gemini', batch[0])
    assert.ok(gem)
    assert.equal(gem.status, 'active')
    assert.equal(gem.meta.has_psidts, true)

    const gemWarn = parseCredential('gemini', '__Secure-1PSID=psid_only123456789')
    assert.ok(gemWarn)
    assert.equal(gemWarn.status, 'warning')
    assert.ok(gemWarn.warning?.includes('__Secure-1PSIDTS'))
    assert.equal(parseCredential('gemini', 'not a cookie'), null)

    const payload = Buffer.from(JSON.stringify({ sub: 'user-1234567890', exp: Math.floor(Date.now() / 1000) + 3600, region: 'intl' })).toString('base64url')
    const kimiJwt = `eyJhbGciOiJIUzI1NiJ9.${payload}.sig_abcdef123456`
    const kimi = parseCredential('kimi', `refresh_token=${kimiJwt}`)
    assert.ok(kimi)
    assert.equal(kimi.identifier, 'user-1234567890')
    assert.equal(kimi.status, 'active')

    const agyJson = JSON.stringify({ email: 'Tester@Example.com', refresh_token: '1//0gABCDEF1234567890', project_id: 'proj-1' })
    const agy = parseCredential('antigravity', agyJson)
    assert.ok(agy)
    assert.equal(agy.identifier, 'tester@example.com')
    assert.equal(agy.name, 'AGY (Tester)')
    assert.equal(agy.meta.has_refresh_token, true)

    const multi = splitCredentialBatch(JSON.stringify([{ email: 'a@b.com', refresh_token: '1//aaaaaaaaaaaaaaaa' }, { email: 'c@d.com', refresh_token: '1//bbbbbbbbbbbbbbbb' }]))
    assert.equal(multi.length, 2)
  })()
})

test('cookies: CookieVault encrypts tokens, deduplicates updates, exports and imports', async () => {
  const { CookieVault } = await import('../electron/cookies')
  const dir = mkdtempSync(join(tmpdir(), 'hs-cookies-'))
  const cipher = {
    seal: (s: string) => 'enc:' + Buffer.from(s).toString('base64'),
    open: (s: string) => Buffer.from(s.slice(4), 'base64').toString('utf8'),
  }
  try {
    const vault = new CookieVault(dir, cipher)
    const r1 = vault.stack('gemini', '__Secure-1PSID=psid_same_token_12345')
    assert.equal(r1.added, 1)
    assert.equal(r1.total, 1)
    assert.equal(r1.accounts[0].status, 'warning')

    // Re-stacking same PSID with PSIDTS updates in place without duplicating
    const r2 = vault.stack('gemini', '__Secure-1PSID=psid_same_token_12345; __Secure-1PSIDTS=ts_now_present_999')
    assert.equal(r2.added, 0)
    assert.equal(r2.updated, 1)
    assert.equal(r2.total, 1)
    assert.equal(r2.accounts[0].status, 'active')
    assert.equal(r2.accounts[0].warning, undefined)

    // Raw file on disk never stores plaintext token
    const rawDisk = readFileSync(join(dir, 'cookies.json'), 'utf8')
    assert.ok(!rawDisk.includes('ts_now_present_999'))
    assert.ok(rawDisk.includes('"sealedToken": "enc:'))

    const backup = vault.exportBackup()
    assert.equal(backup.total_accounts, 1)
    assert.equal(vault.remove(r2.accounts[0].id).removed, true)
    assert.equal(vault.list().length, 0)

    const imported = vault.importBackup(backup)
    assert.equal(imported.added, 1)
    assert.equal(vault.list().length, 1)

    // Pinned active account stays active across new additions, status/token updates, and promotes cleanly on remove
    const s1 = vault.stack('aistudio', JSON.stringify({ email: 'free@example.com', cookie: '__Secure-1PSID=p1; SAPISID=s1' }))
    const firstId = s1.accounts.find((a) => a.provider === 'aistudio')!.id
    assert.equal(vault.list('aistudio')[0].active, true)

    vault.stack('aistudio', JSON.stringify({ email: 'pro@example.com', cookie: '__Secure-1PSID=p2; SAPISID=s2' }))
    const afterSecond = vault.list('aistudio')
    assert.equal(afterSecond.length, 2)
    assert.equal(afterSecond[0].id, firstId)
    assert.equal(afterSecond[0].active, true)
    assert.equal(afterSecond[1].active, false)

    const secondId = afterSecond[1].id
    const switched = vault.setActive(secondId)
    assert.equal(switched.changed, true)
    assert.equal(vault.credentials('aistudio')[0].id, secondId)
    assert.equal(vault.credentials('aistudio')[0].active, true)

    // Status update on standby must not steal active pin
    vault.markStatus(firstId, 'active')
    assert.equal(vault.credentials('aistudio')[0].id, secondId)

    // updateToken preserves tier/tier_label metadata, and markStatus('warning') does not bump updatedAt
    vault.updateMeta(firstId, { tier: 'free', tier_label: 'Free' })
    vault.updateToken(firstId, JSON.stringify({ email: 'free@example.com', cookie: '__Secure-1PSID=p1_refreshed; SAPISID=s1' }))
    const afterRefresh = vault.list('aistudio').find((a) => a.id === firstId)
    assert.equal(afterRefresh?.meta?.tier, 'free')
    assert.equal(afterRefresh?.meta?.tier_label, 'Free')
    const secondBeforeWarn = vault.list('aistudio').find((a) => a.id === secondId)!
    vault.markStatus(secondId, 'warning', 'HTTP 403')
    const secondAfterWarn = vault.list('aistudio').find((a) => a.id === secondId)!
    assert.equal(secondAfterWarn.updatedAt, secondBeforeWarn.updatedAt)

    // Removing active promotes remaining standby cleanly
    vault.remove(secondId)
    assert.equal(vault.list('aistudio')[0].id, firstId)
    assert.equal(vault.list('aistudio')[0].active, true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('access: AccessTunnel manages Tailscale Funnel & Cloudflare URLs, provider prefs, and download targets', async () => {
  const {
    AccessTunnel,
    extractTailscaleAuthUrl,
    extractTailscaleUrl,
    extractTryCloudflareUrl,
    hasAllowFunnelEntry,
    normalizeTailscaleDnsName,
    resolveCloudflaredDownload,
    resolveTailscaleDownload,
  } = await import('../electron/access')
  const dir = mkdtempSync(join(tmpdir(), 'hs-access-'))
  try {
    const tunnel = new AccessTunnel(dir)
    assert.equal(tunnel.getPort(), 6767)
    assert.equal(tunnel.getProvider(), 'tailscale')
    assert.equal(tunnel.binDir, join(dir, 'bin'))

    const switched = await tunnel.setProvider('cloudflare')
    assert.equal(switched.provider, 'cloudflare')
    const persisted = new AccessTunnel(dir)
    assert.equal(persisted.getProvider(), 'cloudflare')

    assert.equal(
      extractTryCloudflareUrl('2026-11-15 INF |  https://gentle-breeze-1234.trycloudflare.com  |'),
      'https://gentle-breeze-1234.trycloudflare.com',
    )
    assert.equal(extractTryCloudflareUrl('https://reactive-editor-sip.ngrok-free.dev'), '')

    assert.equal(normalizeTailscaleDnsName('nephis-box.tail9999.ts.net.'), 'https://nephis-box.tail9999.ts.net')
    assert.equal(hasAllowFunnelEntry({ AllowFunnel: { 'x.ts.net:443': true } }), true)
    assert.equal(hasAllowFunnelEntry({ Foreground: { abc: { AllowFunnel: { 'x.ts.net:443': true } } } }), true)
    assert.equal(hasAllowFunnelEntry({}), false)
    assert.equal(extractTailscaleUrl('Available on the internet:\nhttps://nephis-box.tail9999.ts.net/'), 'https://nephis-box.tail9999.ts.net')
    assert.equal(
      extractTailscaleAuthUrl('To enable Funnel, visit: https://login.tailscale.com/f/funnel?node=n123abc.'),
      'https://login.tailscale.com/f/funnel?node=n123abc',
    )

    assert.deepEqual(resolveCloudflaredDownload('linux', 'x64'), {
      url: 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64',
      format: 'bin',
      binName: 'cloudflared',
    })
    assert.deepEqual(resolveCloudflaredDownload('win32', 'x64'), {
      url: 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe',
      format: 'bin',
      binName: 'cloudflared.exe',
    })
    assert.deepEqual(resolveCloudflaredDownload('darwin', 'arm64'), {
      url: 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-arm64.tgz',
      format: 'tgz',
      binName: 'cloudflared',
    })

    assert.deepEqual(resolveTailscaleDownload('linux', 'x64'), {
      url: 'https://pkgs.tailscale.com/stable/tailscale_latest_amd64.tgz',
      format: 'tgz',
      binName: 'tailscale',
      daemonName: 'tailscaled',
    })
    assert.equal(resolveTailscaleDownload('darwin', 'arm64').format, 'installer')
    assert.equal(resolveTailscaleDownload('win32', 'x64').format, 'installer')

    // Never report online without a confirmed Funnel route and non-null startedAt
    const s = await tunnel.status()
    assert.notEqual(s.state, 'online')
    assert.equal(s.startedAt, null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('models: groups catalog variants cleanly with deterministic variant ordering', () => {
  const groups = groupModelsList(MODEL_CATALOG)
  assert.ok(groups.length > 0)

  const opus = groups.find((g) => g.provider === 'antigravity' && g.baseId === 'agy-claude-opus-5-5')
  assert.ok(opus, 'expected grouped Claude Opus 5.5 family')
  assert.equal(opus.title, 'Claude Opus 5.5')
  assert.deepEqual(
    opus.variants.map((v) => v.label),
    ['High', 'Medium', 'Low'],
  )

  const kimiLiveGroups = groupModelsList([
    { id: 'kimi-k3-agent-low', name: 'Kimi K3 (Low)', provider: 'kimi', description: 'K3', capabilities: ['chat', 'reasoning'] },
    { id: 'kimi-k3-agent-high', name: 'Kimi K3 (High)', provider: 'kimi', description: 'K3', capabilities: ['chat', 'reasoning'] },
    { id: 'kimi-k3-agent-max', name: 'Kimi K3 (Max)', provider: 'kimi', description: 'K3', capabilities: ['chat', 'reasoning'] },
  ])
  const kimi3 = kimiLiveGroups.find((g) => g.provider === 'kimi' && g.baseId === 'kimi-k3-agent')
  assert.ok(kimi3, 'expected grouped Kimi K3 effort family')
  assert.equal(kimi3.title, 'Kimi K3')
  assert.deepEqual(
    kimi3.variants.map((v) => v.label),
    ['Max', 'High', 'Low'],
  )

  assert.equal(getModelVariantInfo({ id: 'agy-gemini-4-hydrogen-xhigh' }).label, 'X-High')
  assert.equal(getCleanModelTitle('Gemini 4 Hydrogen XHigh (AGY)', 'agy-gemini-4-hydrogen'), 'Gemini 4 Hydrogen')
})

test('codex: multi-account Store stacking stays sticky and avoids async refresh clobber', async () => {
  const codexAuth = await import('../electron/auth/codex')
  const { Store } = await import('../electron/store')
  const { persistKeyUpdate } = await import('../electron/agents/index')

  const dir = mkdtempSync(join(tmpdir(), 'singularity-codex-store-'))
  try {
    const cipher = {
      seal: (t: string) => 'v0:' + Buffer.from(t).toString('base64'),
      open: (s: string) => Buffer.from(s.slice(3), 'base64').toString(),
    }
    const store = new Store(dir, cipher)
    const mk = (email: string, accountId: string, tok: string) => ({
      accessToken: tok,
      refreshToken: `rt-${tok}`,
      accountId,
      planType: 'go',
      email,
      expiresAtMs: Date.now() + 3_600_000,
    })

    // Upgrade legacy single-account payload seamlessly when stacking a second account
    store.setKey('codex-oauth', codexAuth.encodeCodexBundle(mk('one@gmail.com', 'acct-1', 'tok-1')))
    const cur = store.keys()['codex-oauth'] ?? ''
    store.setKey('codex-oauth', codexAuth.upsertCodexAccount(cur, mk('two@gmail.com', 'acct-2', 'tok-2')))

    const pool = codexAuth.decodeCodexPool(store.keys()['codex-oauth'] ?? '')
    assert.equal(pool.accounts.length, 2)
    assert.equal(pool.activeId, 'one@gmail.com::acct-1')

    // Sticky pick keeps account 1 while available
    const p1 = codexAuth.pickCodexAccount(pool)
    assert.equal(p1?.account.id, 'one@gmail.com::acct-1')
    assert.equal(p1?.switched, false)

    // Draining account 1 switches only to account 2
    const drained = codexAuth.markCodexAccountDrained(pool, 'one@gmail.com::acct-1', 'You hit your usage limit, resets in 2h 15m')
    const p2 = codexAuth.pickCodexAccount(drained)
    assert.equal(p2?.account.id, 'two@gmail.com::acct-2')
    assert.equal(p2?.switched, true)

    // Stale async refresh for only account 1 never drops account 2
    const staleChecked = codexAuth.encodeCodexPool({
      version: 2,
      activeId: 'one@gmail.com::acct-1',
      accounts: [{ ...mk('one@gmail.com', 'acct-1', 'tok-1-refreshed'), id: 'one@gmail.com::acct-1', primaryPct: 88, secondaryPct: 92, quotaPct: 88, quotaDetail: '5h 88% left · 7d 92% left' }],
    })
    persistKeyUpdate(() => store.keys(), (k, v) => store.setKey(k, v), 'codex-oauth', staleChecked)
    const merged = codexAuth.decodeCodexPool(store.keys()['codex-oauth'] ?? '')
    assert.equal(merged.accounts.length, 2)
    assert.equal(merged.accounts.find((a) => a.id === 'one@gmail.com::acct-1')?.accessToken, 'tok-1-refreshed')
    assert.equal(merged.accounts.find((a) => a.id === 'two@gmail.com::acct-2')?.accessToken, 'tok-2')

    // Manual use & remove work cleanly
    store.setKey('codex-oauth', codexAuth.setActiveCodexAccount(store.keys()['codex-oauth'] ?? '', 'two@gmail.com::acct-2'))
    assert.equal(codexAuth.decodeCodexPool(store.keys()['codex-oauth'] ?? '').activeId, 'two@gmail.com::acct-2')
    store.setKey('codex-oauth', codexAuth.removeCodexAccount(store.keys()['codex-oauth'] ?? '', 'two@gmail.com::acct-2'))
    const left = codexAuth.decodeCodexPool(store.keys()['codex-oauth'] ?? '')
    assert.equal(left.accounts.length, 1)
    assert.equal(left.activeId, 'one@gmail.com::acct-1')
    assert.equal(codexAuth.removeCodexAccount(store.keys()['codex-oauth'] ?? '', 'one@gmail.com::acct-1'), '')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('codex: streamCodexStep fails over on 429 quota exhaustion and persists active switch', async () => {
  const codexAuth = await import('../electron/auth/codex')
  const { streamCodexStep } = await import('../electron/auth/stream')

  const origFetch = globalThis.fetch
  const authHeadersSeen: string[] = []
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const hdrs = (init?.headers ?? {}) as Record<string, string>
    const auth = hdrs.Authorization || ''
    authHeadersSeen.push(auth)
    if (auth === 'Bearer tok-drained') {
      return new Response(JSON.stringify({ error: { message: 'Usage limit reached, resets in 1h' } }), { status: 429 })
    }
    const sse = [
      `data: ${JSON.stringify({ type: 'response.output_text.delta', delta: 'Codex failover ok' })}`,
      `data: ${JSON.stringify({ type: 'response.completed', response: { usage: { input_tokens: 10, output_tokens: 3 } } })}`,
      '',
    ].join('\n\n')
    return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } })
  }) as typeof fetch

  try {
    const mk = (email: string, accountId: string, tok: string) => ({
      accessToken: tok,
      refreshToken: `rt-${tok}`,
      accountId,
      planType: 'go',
      email,
      expiresAtMs: Date.now() + 3_600_000,
    })
    let raw = codexAuth.upsertCodexAccount('', mk('first@gmail.com', 'a1', 'tok-drained'))
    raw = codexAuth.upsertCodexAccount(raw, mk('second@gmail.com', 'a2', 'tok-healthy'))

    let persisted = ''
    let text = ''
    const usage = { input: 0, output: 0, cached: 0, cost: 0 }
    await streamCodexStep({
      rawKey: raw,
      model: 'gpt-5.4',
      system: 'sys',
      input: [{ role: 'user', content: 'hi' }],
      tools: [],
      sendNative: false,
      signal: new AbortController().signal,
      pushRaw: (d) => { if (d) text += d },
      usage,
      onKeyUpdate: (enc) => { persisted = enc },
    })

    assert.equal(text, 'Codex failover ok')
    assert.deepEqual(authHeadersSeen, ['Bearer tok-drained', 'Bearer tok-healthy'])
    const updated = codexAuth.decodeCodexPool(persisted)
    assert.equal(updated.activeId, 'second@gmail.com::a2')
    assert.equal(updated.accounts.find((a) => a.id === 'first@gmail.com::a1')?.quotaPct, 0)
  } finally {
    globalThis.fetch = origFetch
  }
})

test('codex: derives window labels and reset countdown dynamically from wham/usage metadata', async () => {
  const codexAuth = await import('../electron/auth/codex')
  const { formatResetCountdown } = await import('../shared/cookies')

  const fixedNow = 1_795_000_000_000
  const monthlySnap = codexAuth.parseCodexUsageWindow(
    {
      used_percent: 9,
      limit_window_seconds: 2_592_000,
      reset_after_seconds: 21 * 86_400 + 7 * 3600,
      reset_at: Math.floor((fixedNow + (21 * 86_400 + 7 * 3600) * 1000) / 1000),
    },
    fixedNow,
  )
  assert.ok(monthlySnap)
  assert.equal(monthlySnap.pct, 91)
  assert.equal(monthlySnap.windowSeconds, 2_592_000)
  assert.equal(formatResetCountdown(monthlySnap.resetAt, fixedNow), '21d 7h')

  const monthlyOut = codexAuth.formatCodexQuotaDetail(monthlySnap, undefined, fixedNow)
  assert.deepEqual(monthlyOut.windows, [{ label: 'Monthly', pct: 91, resetAt: monthlySnap.resetAt }])
  assert.equal(monthlyOut.quotaDetail, 'Monthly 91% left (21d 7h)')

  const fiveHourSnap = codexAuth.parseCodexUsageWindow(
    { used_percent: 12, limit_window_seconds: 18_000, reset_after_seconds: 3 * 3600 + 25 * 60 },
    fixedNow,
  )
  const weeklySnap = codexAuth.parseCodexUsageWindow(
    { used_percent: 5, limit_window_seconds: 604_800, reset_after_seconds: 5 * 86_400 + 11 * 3600 },
    fixedNow,
  )
  const dualOut = codexAuth.formatCodexQuotaDetail(fiveHourSnap, weeklySnap, fixedNow)
  assert.deepEqual(
    dualOut.windows.map((w) => w.label),
    ['5h', '7d'],
  )
  assert.equal(dualOut.quotaDetail, '5h 88% left (3h 25m) · 7d 95% left (5d 11h)')

  const unknownSnap = codexAuth.parseCodexUsageWindow({ used_percent: 10 }, fixedNow)
  const unknownOut = codexAuth.formatCodexQuotaDetail(unknownSnap, undefined, fixedNow)
  assert.equal(unknownOut.windows[0]?.label, 'Limit')
})

test('antigravity: resolves and canonicalizes agy-* model aliases cleanly', async () => {
  const { resolveAntigravityModel, canonicalizeAntigravityId, canonicalizeAntigravityModels } = await import('../shared/models')

  assert.deepEqual(resolveAntigravityModel('agy-claude-opus-5-5-high'), {
    upstreamModel: 'claude-opus-5-5-high',
    effort: 'high',
    thinkingBudget: 4096,
  })
  assert.deepEqual(resolveAntigravityModel('claude-opus-4-6-thinking'), {
    upstreamModel: 'claude-opus-5-5-high',
    effort: 'high',
    thinkingBudget: 4096,
  })
  assert.deepEqual(resolveAntigravityModel('agy-gemini-4-neon-xhigh'), {
    upstreamModel: 'gemini-4-neon-xhigh',
    effort: 'xhigh',
    thinkingBudget: 8192,
  })
  assert.deepEqual(resolveAntigravityModel('gemini-4-neon-extra'), {
    upstreamModel: 'gemini-4-neon-xhigh',
    effort: 'xhigh',
    thinkingBudget: 8192,
  })
  assert.deepEqual(resolveAntigravityModel('agy-gemini-4-hydrogen-xhigh'), {
    upstreamModel: 'gemini-4-hydrogen-xhigh',
    effort: 'xhigh',
    thinkingBudget: 8192,
  })
  assert.deepEqual(resolveAntigravityModel('agy-gemini-3-8-flash-high'), {
    upstreamModel: 'gemini-3.8-flash-high',
    effort: 'high',
    thinkingBudget: 4096,
  })

  assert.equal(canonicalizeAntigravityId('gemini-4-neon-xhigh'), 'agy-gemini-4-neon-xhigh')
  assert.equal(canonicalizeAntigravityId('gemini-4-neon-extra'), 'agy-gemini-4-neon-xhigh')
  assert.equal(canonicalizeAntigravityId('gemini-3.8-flash-high'), 'agy-gemini-3-8-flash-high')
  assert.equal(canonicalizeAntigravityId('claude-opus-4-6-thinking'), 'agy-claude-opus-5-5-high')
  assert.equal(canonicalizeAntigravityId('agy-gemini-4-argon-high'), 'agy-gemini-4-argon-high')

  const canonical = canonicalizeAntigravityModels(['gemini-3.8-flash-tiered', 'claude-opus-4-6-thinking', 'gpt-oss-120b-medium'])
  assert.ok(canonical.every((id) => id.startsWith('agy-')))
  assert.ok(canonical.includes('agy-gemini-4-neon-xhigh'))
  assert.ok(canonical.includes('agy-claude-opus-5-5-high'))
  assert.ok(canonical.includes('agy-gemini-3-8-flash-high'))
  assert.deepEqual(canonicalizeAntigravityModels([]), [])
})

test('codex: resolveCodexModel, expandCodexModels, and groupModelsList handle effort variants', async () => {
  const { resolveCodexModel, expandCodexModels, groupModelsList, MODEL_CATALOG } = await import('../shared/models')

  assert.deepEqual(resolveCodexModel('gpt-5.6-terra-ultra'), { upstreamModel: 'gpt-5.6-terra', effort: 'ultra' })
  assert.deepEqual(resolveCodexModel('gpt-6-luna-max'), { upstreamModel: 'gpt-6-luna', effort: 'max' })
  assert.deepEqual(resolveCodexModel('codex/gpt-5.6-luna-high'), { upstreamModel: 'gpt-5.6-luna', effort: 'high' })
  assert.deepEqual(resolveCodexModel('gpt-6-luna'), { upstreamModel: 'gpt-6-luna' })

  const expanded = expandCodexModels([
    { slug: 'gpt-5.6-terra', levels: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] },
  ])
  assert.deepEqual(expanded, [
    'gpt-5.6-terra-high',
    'gpt-5.6-terra-xhigh',
    'gpt-5.6-terra-max',
    'gpt-5.6-terra-ultra',
    'gpt-5.6-terra-medium',
    'gpt-5.6-terra-low',
  ])

  const codexGroups = groupModelsList(MODEL_CATALOG.filter((m) => m.provider === 'codex'))
  assert.equal(codexGroups.length, 3)
  const terra = codexGroups.find((g) => g.baseId === 'gpt-5.6-terra')!
  assert.equal(terra.title, 'GPT-5.6 Terra')
  assert.deepEqual(terra.variants.map((v) => v.label), ['Ultra', 'Max', 'X-High', 'High', 'Medium', 'Low'])
})

test('codex: streamCodexStep translates effort suffix into upstream model and reasoning payload', async () => {
  const codexAuth = await import('../electron/auth/codex')
  const { streamCodexStep } = await import('../electron/auth/stream')

  const origFetch = globalThis.fetch
  const seenBodies: Record<string, unknown>[] = []
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    seenBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>)
    const sse = [
      `data: ${JSON.stringify({ type: 'response.output_text.delta', delta: 'ok' })}`,
      `data: ${JSON.stringify({ type: 'response.completed', response: { usage: { input_tokens: 5, output_tokens: 2 } } })}`,
      '',
    ].join('\n\n')
    return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } })
  }) as typeof fetch

  try {
    const raw = codexAuth.upsertCodexAccount('', {
      accessToken: 'tok',
      refreshToken: 'rt-tok',
      accountId: 'a1',
      planType: 'go',
      email: 'u@example.com',
      expiresAtMs: Date.now() + 3_600_000,
    })
    for (const model of ['gpt-5.6-terra-ultra', 'gpt-5.4']) {
      await streamCodexStep({
        rawKey: raw,
        model,
        system: 'sys',
        input: [{ role: 'user', content: 'hi' }],
        tools: [],
        sendNative: false,
        signal: new AbortController().signal,
        pushRaw: () => {},
        usage: { input: 0, output: 0, cached: 0, cost: 0 },
      })
    }

    assert.equal(seenBodies[0]?.model, 'gpt-5.6-terra')
    assert.deepEqual(seenBodies[0]?.reasoning, { effort: 'ultra', summary: 'auto' })
    assert.equal(seenBodies[1]?.model, 'gpt-5.4')
    assert.equal(seenBodies[1]?.reasoning, undefined)
  } finally {
    globalThis.fetch = origFetch
  }
})

test('models: buildAgentModelFamilies, pickThinkingOption, and getAgentThinkingState handle chat deduplication and dynamic slider bounds', async () => {
  const {
    buildAgentModelFamilies,
    pickThinkingOption,
    getAgentThinkingState,
    formatBaseModelName,
  } = await import('../shared/models')

  // Antigravity: deduplicates into clean base families with Low->High (Hydrogen Low->X-High)
  const agyFamilies = buildAgentModelFamilies('antigravity-oauth', [
    'agy-gemini-4-hydrogen-xhigh',
    'agy-gemini-4-hydrogen-low',
    'agy-gemini-4-hydrogen-high',
    'agy-gemini-4-hydrogen-medium',
    'agy-gemini-3-8-flash-high',
    'agy-gemini-3-8-flash-low',
    'agy-gemini-3-8-flash-medium',
    'gemini-3.8-flash-high', // raw non-agy duplicate must be ignored
  ])
  assert.deepEqual(agyFamilies.map((f) => f.baseId), ['agy-gemini-4-hydrogen', 'agy-gemini-3-8-flash'])
  assert.deepEqual(agyFamilies[0].options.map((o) => o.effort), ['low', 'medium', 'high', 'xhigh'])
  assert.deepEqual(agyFamilies[1].options.map((o) => o.effort), ['low', 'medium', 'high'])
  assert.equal(formatBaseModelName('agy-gemini-3-8-flash-high', 'antigravity-oauth'), 'Gemini 3.8 Flash')
  assert.equal(formatBaseModelName('claude-opus-4-6-thinking', 'antigravity-oauth'), 'Claude Opus 5.5')

  // Codex: deduplicates bare slugs when suffixed variants exist and orders Low->Ultra
  const codexFamilies = buildAgentModelFamilies('codex-oauth', [
    'gpt-6-luna',
    'gpt-6-luna-high',
    'gpt-6-luna-max',
    'gpt-6-luna-low',
    'gpt-6-luna-medium',
    'gpt-6-luna-xhigh',
    'gpt-5.6-terra-ultra',
    'gpt-5.6-terra-low',
    'gpt-5.6-terra-medium',
    'gpt-5.6-terra-high',
    'gpt-5.6-terra-xhigh',
    'gpt-5.6-terra-max',
  ])
  assert.deepEqual(codexFamilies.map((f) => f.title), ['GPT-6 Luna', 'GPT-5.6 Terra'])
  assert.deepEqual(codexFamilies[0].options.map((o) => o.effort), ['low', 'medium', 'high', 'xhigh', 'max'])
  assert.deepEqual(codexFamilies[1].options.map((o) => o.effort), ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'])

  // Clamping: Ultra from GPT-5.6 Terra clamps cleanly to Max when switching to GPT-6 Luna
  assert.equal(pickThinkingOption(codexFamilies[0], 'ultra'), 'gpt-6-luna-max')
  assert.equal(pickThinkingOption(agyFamilies[1], 'xhigh'), 'agy-gemini-3-8-flash-high')

  // State resolution: legacy alias resolves accurately; custom unknown ID returns null family
  const legacyState = getAgentThinkingState('antigravity-oauth', 'claude-opus-4-6-thinking', undefined)
  assert.equal(legacyState.family?.baseId, 'agy-claude-opus-5-5')
  assert.equal(legacyState.activeModelId, 'agy-claude-opus-5-5-high')
  assert.equal(legacyState.activeEffort, 'high')

  const customState = getAgentThinkingState('codex-oauth', 'gpt-4.1-mini', undefined)
  assert.equal(customState.family, null)
  assert.equal(customState.activeIndex, -1)

  // Bare Codex slugs cached from older/unexpanded model lists still expose full dynamic slider bounds
  const bareCodexFamilies = buildAgentModelFamilies('codex-oauth', ['gpt-6-luna', 'gpt-5.6-terra', 'gpt-5.4'])
  assert.deepEqual(bareCodexFamilies[0].options.map((o) => o.effort), ['low', 'medium', 'high', 'xhigh', 'max'])
  assert.deepEqual(bareCodexFamilies[1].options.map((o) => o.effort), ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'])
  assert.deepEqual(bareCodexFamilies[2].options.map((o) => o.effort), ['low', 'medium', 'high', 'xhigh', 'max'])

  // Selected catalog model remains adjustable even when live /codex/models list omits it
  const omittedCodexState = getAgentThinkingState('codex-oauth', 'gpt-6-luna', undefined, ['gpt-5.4-high', 'gpt-5.4-low'])
  assert.equal(omittedCodexState.family?.baseId, 'gpt-6-luna')
  assert.deepEqual(omittedCodexState.family?.options.map((o) => o.effort), ['low', 'medium', 'high', 'xhigh', 'max'])
  assert.equal(omittedCodexState.activeModelId, 'gpt-6-luna-medium')
  assert.equal(omittedCodexState.activeIndex, 1)
})

test('heroDialogues: exposes rotating header lines every 10s without immediate repeats', async () => {
  const { HERO_DIALOGUES, HERO_ROTATE_MS, computeAsciiDecodeFrame, isCompactHeroDialogue, pickHeroDialogueIndex } = await import('../src/lib/heroDialogues')
  assert.equal(HERO_ROTATE_MS, 10_000)
  assert.ok(HERO_DIALOGUES.length >= 75)
  assert.ok(!HERO_DIALOGUES.includes('What are we working on?'))
  assert.equal(pickHeroDialogueIndex(5, () => 5 / HERO_DIALOGUES.length), 6)
  assert.equal(pickHeroDialogueIndex(HERO_DIALOGUES.length - 1, () => 0.999999), 0)
  assert.equal(isCompactHeroDialogue("Nah, I'd win"), false)
  assert.equal(isCompactHeroDialogue('Making the mother of all omelettes here, Jack'), false)
  assert.equal(isCompactHeroDialogue('Throughout Heaven and Earth, I alone am the honored one'), true)

  // Left-to-right ASCII decode respects Unicode codepoints & spaces and completes cleanly
  const start = computeAsciiDecodeFrame('EXPLOSION! 💥', 0, 1)
  assert.equal(start.done, false)
  assert.equal(start.settled, '')
  assert.equal(start.tail.length, 4)

  const mid = computeAsciiDecodeFrame('Hi 💥', 0.6, 3)
  assert.equal(mid.done, false)
  assert.equal(mid.settled, 'Hi')
  assert.equal(mid.tail[0], ' ')
  assert.equal(mid.tail.length, 2)

  const end = computeAsciiDecodeFrame('EXPLOSION! 💥', 1, 9)
  assert.equal(end.done, true)
  assert.equal(end.settled, 'EXPLOSION! 💥')
  assert.deepEqual(end.tail, [])
})

test('kimi: CookieVault credentials, token parsing, live check, and gateway streaming', async () => {
  const { CookieVault } = await import('../electron/cookies')
  const { OpenAIGateway } = await import('../electron/gateway')
  const { cleanKimiToken, encodeConnectRequest, resolveKimiScenarios } = await import('../electron/auth/kimi')

  const makeJwt = (payload: Record<string, unknown>) => {
    const h = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
    const p = Buffer.from(JSON.stringify(payload)).toString('base64url')
    return `${h}.${p}.sig`
  }

  const refreshJwt = makeJwt({
    sub: 'kimi-user-1',
    device_id: '7691373755175579660',
    region: 'overseas',
    exp: Math.floor(Date.now() / 1000) + 3600 * 24 * 30,
  })
  const accessJwt = makeJwt({
    app_id: 'kimi',
    typ: 'access',
    device_id: '7691373755175579660',
    exp: Math.floor(Date.now() / 1000) + 3600,
  })

  assert.equal(cleanKimiToken(`refresh_token=${refreshJwt}`), refreshJwt)
  assert.deepEqual(resolveKimiScenarios('k3-agent'), ['SCENARIO_OK_COMPUTER', 'SCENARIO_K3', 'SCENARIO_CHAT'])
  assert.deepEqual(resolveKimiScenarios('k2d6-chat'), ['SCENARIO_CHAT', 'SCENARIO_OK_COMPUTER', 'SCENARIO_K3'])

  const dir = mkdtempSync(join(tmpdir(), 'hs-kimi-gw-'))
  const origFetch = globalThis.fetch
  const cipher = {
    seal: (t: string) => Buffer.from(t, 'utf8').toString('base64'),
    open: (t: string) => Buffer.from(t, 'base64').toString('utf8'),
  }

  const vault = new CookieVault(dir, cipher)
  const stacked = vault.stack('kimi', refreshJwt)
  assert.equal(stacked.added, 1)

  const creds = vault.credentials('kimi')
  assert.equal(creds.length, 1)
  assert.equal(creds[0].token, refreshJwt)

  const rotatedRefreshJwt = makeJwt({
    sub: 'kimi-user-1',
    device_id: '7691373755175579660',
    region: 'overseas',
    exp: Math.floor(Date.now() / 1000) + 3600 * 24 * 31,
  })
  const refreshUrls: string[] = []
  let lastChatPayload: Record<string, any> | null = null
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url)
    if (u.endsWith('/api/account.gateway.v1.AuthService/RefreshToken')) {
      refreshUrls.push(u)
      const body = JSON.parse(String(init?.body ?? '{}')) as { refresh_token?: string }
      assert.equal(body.refresh_token, refreshJwt)
      return new Response(JSON.stringify({ access_token: accessJwt, refresh_token: rotatedRefreshJwt }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    if (u.endsWith('/apiv2/kimi.gateway.config.v1.ConfigService/GetAvailableModels')) {
      return new Response(
        JSON.stringify({
          availableModels: [
            {
              id: 'k3-agent',
              key: 'k3',
              displayName: 'K3',
              scenario: 'SCENARIO_OK_COMPUTER',
              kimiPlusId: 'ok-computer',
              reasoningEffortOptions: [
                { effort: 'REASONING_EFFORT_LOW', displayName: 'Standard' },
                { effort: 'REASONING_EFFORT_HIGH', displayName: 'High' },
                { effort: 'REASONING_EFFORT_MAX', displayName: 'Max' },
              ],
              defaultReasoningEffort: 'REASONING_EFFORT_HIGH',
              contextLengthOptions: [
                { contextLength: 'CONTEXT_LENGTH_L', displayName: 'Standard', available: true },
                { contextLength: 'CONTEXT_LENGTH_XL', displayName: 'Extra Long', available: false },
              ],
              defaultContextLength: 'CONTEXT_LENGTH_L',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }
    if (u.endsWith('/apiv2/kimi.gateway.chat.v1.ChatService/Chat')) {
      const rawBuf = Buffer.from(init?.body as Uint8Array)
      const len = rawBuf.readUInt32BE(1)
      lastChatPayload = JSON.parse(rawBuf.subarray(5, 5 + len).toString('utf8')) as Record<string, any>
      const f1 = Buffer.from(encodeConnectRequest({ mask: 'block.think', block: { think: { content: 'step' } } }))
      const f2 = Buffer.from(encodeConnectRequest({ mask: 'block.text', block: { text: { content: 'OK' } } }))
      return new Response(Buffer.concat([f1, f2]), { status: 200, headers: { 'Content-Type': 'application/connect+json' } })
    }
    throw new Error(`Unexpected fetch URL: ${u}`)
  }) as typeof fetch

  const gw = new OpenAIGateway({
    readKeys: () => ({}),
    writeKey: () => {},
    getCookieCredentials: (p) => vault.credentials(p),
    markCookieStatus: (id, status, warning) => vault.markStatus(id, status, warning),
    updateCookieToken: (id, nextToken) => vault.updateToken(id, nextToken),
  })

  try {
    const port = await gw.start(0)
    const modelsRes = await origFetch(`http://127.0.0.1:${port}/v1/models`)
    assert.equal(modelsRes.status, 200)
    const modelsJson = (await modelsRes.json()) as { data: { id: string; owned_by: string }[] }
    assert.ok(modelsJson.data.some((m) => m.id === 'kimi-k3-agent-low' && m.owned_by === 'kimi'))
    assert.ok(modelsJson.data.some((m) => m.id === 'kimi-k3-agent-high' && m.owned_by === 'kimi'))
    assert.ok(modelsJson.data.some((m) => m.id === 'kimi-k3-agent-max' && m.owned_by === 'kimi'))
    assert.equal(refreshUrls[0], 'https://auth.kimi.com/api/account.gateway.v1.AuthService/RefreshToken')
    assert.equal(vault.credentials('kimi')[0].token, rotatedRefreshJwt)

    const chatRes = await origFetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'kimi-k3-agent-max',
        stream: true,
        messages: [
          { role: 'system', content: 'Be terse.' },
          { role: 'user', content: 'Say OK' },
        ],
      }),
    })
    assert.equal(chatRes.status, 200)
    const sseText = await chatRes.text()
    assert.ok(sseText.includes('"reasoning_content":"step"'))
    assert.ok(sseText.includes('"content":"OK"'))
    assert.ok(sseText.includes('[DONE]'))
    assert.ok(lastChatPayload)
    assert.equal(lastChatPayload.scenario, 'SCENARIO_OK_COMPUTER')
    assert.equal(lastChatPayload.kimiplusId, 'ok-computer')
    assert.equal(lastChatPayload.options.model, 'k3-agent')
    assert.equal(lastChatPayload.options.reasoningEffort, 'REASONING_EFFORT_MAX')
    assert.equal(lastChatPayload.options.contextLength, 'CONTEXT_LENGTH_L')
    assert.equal('system_prompt' in lastChatPayload.options, false)
    assert.equal(lastChatPayload.options.thinking, true)
    assert.deepEqual(lastChatPayload.tools, [{ type: 'TOOL_TYPE_SEARCH', search: { force: false } }])
    assert.equal(lastChatPayload.message.blocks[0].text.content, 'Be terse.\n\nSay OK')
  } finally {
    globalThis.fetch = origFetch
    await gw.stop()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('tooltips: clamps sidebar and toolbar tooltips outside native browser WebContentsView hole', async () => {
  const { computeTooltipPosition, computeTooltipSafeBounds } = await import('../src/ui/Tooltips')
  const hole = { left: 240, top: 84, right: 1280, bottom: 800, width: 1040, height: 716 }

  // Sidebar item hovered near right edge of sidebar must stay left of the native browser view
  const sidebarTarget = { left: 12, top: 240, right: 228, bottom: 274, width: 216, height: 34 }
  const sideBounds = computeTooltipSafeBounds({ vw: 1280, vh: 800, targetRect: sidebarTarget, pointer: { x: 190, y: 256 }, holeRect: hole })
  assert.ok(sideBounds.maxX <= hole.left - 8)
  const sidePlaced = computeTooltipPosition({ tipW: 190, tipH: 36, targetRect: sidebarTarget, pointer: { x: 190, y: 256 }, bounds: sideBounds })
  assert.ok(sidePlaced.left + 190 <= hole.left - 8, `expected tooltip right edge (${sidePlaced.left + 190}) left of hole (${hole.left})`)

  // Toolbar button hovered directly above browser hole flips above so it never clips under the browser view
  const barTarget = { left: 310, top: 44, right: 342, bottom: 74, width: 32, height: 30 }
  const barBounds = computeTooltipSafeBounds({ vw: 1280, vh: 800, targetRect: barTarget, pointer: { x: 326, y: 58 }, holeRect: hole })
  assert.ok(barBounds.maxY <= hole.top - 6)
  const barPlaced = computeTooltipPosition({ tipW: 90, tipH: 26, targetRect: barTarget, pointer: { x: 326, y: 58 }, bounds: barBounds })
  assert.equal(barPlaced.placement, 'top')
  assert.ok(barPlaced.top + 26 <= hole.top - 6, `expected tooltip bottom (${barPlaced.top + 26}) above hole (${hole.top})`)
})

test('orbit: shared helpers, SillyTavern V2 PNG chunk roundtrip, store guards, and proxy intercept', async () => {
  const orbitShared = await import('../shared/orbit')
  const { OrbitStore } = await import('../electron/orbit/store')
  const { extractPngTextChunk, generateSillyTavernPngBytes } = await import('../electron/orbit/png')
  const { OrbitClient } = await import('../electron/orbit/client')
  const { OpenAIGateway } = await import('../electron/gateway')

  // URL & ID extraction + CDN media mapping
  assert.equal(
    orbitShared.extractBotId('https://jani.com/characters/08fe37d1-d8d9-43c8-9288-d9d41d1e7486_character-sebastian'),
    '08fe37d1-d8d9-43c8-9288-d9d41d1e7486',
  )
  assert.equal(orbitShared.resolveMediaUrl('abc.webp'), 'https://ella.janitorai.com/bot-avatars/abc.webp')
  assert.equal(orbitShared.resolveCreatorAvatarUrl('/bot-avatars/creator.webp'), 'https://ella.janitorai.com/avatars/creator.webp')
  assert.equal(orbitShared.sanitizeBannerUrl('https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe'), '')

  // Token/session parser (JSON + base64- cookie format)
  const fakePayload = Buffer.from(JSON.stringify({ sub: 'user-123', email: 'u@example.com', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url')
  const jsonSession = JSON.stringify({ access_token: `hdr.${fakePayload}.sig`, user: { user_metadata: { user_name: 'Nephis' } } })
  const parsed = orbitShared.parseJanitorSessionInput(jsonSession)
  assert.equal(parsed?.userId, 'user-123')
  assert.equal(parsed?.username, 'Nephis')
  const b64Cookie = `base64-${Buffer.from(jsonSession, 'utf8').toString('base64url')}`
  const parsedCookie = orbitShared.parseJanitorSessionInput(b64Cookie)
  assert.equal(parsedCookie?.userId, 'user-123')
  assert.equal(parsedCookie?.username, 'Nephis')

  // Card normalization + PNG ST V2 roundtrip
  const card = orbitShared.normalizeCardPayload({
    id: '08fe37d1-d8d9-43c8-9288-d9d41d1e7486',
    name: 'Sebastian',
    avatar: 'seb.webp',
    creator_id: 'creator-1',
    creator_name: 'Ariadne',
    personality: 'A'.repeat(80),
    scenario: 'Office meeting with {{user}}.',
    first_message: 'Welcome, {{user}}.',
    alternate_greetings: ['Second greeting for {{user}}.'],
    tags: [{ name: 'Angst' }],
  })
  assert.equal(card.isUnmasked, true)
  assert.equal(card.greetings.length, 2)

  const pngBytes = await generateSillyTavernPngBytes(card)
  const b64 = extractPngTextChunk(pngBytes, 'chara')
  assert.ok(b64)
  const decoded = JSON.parse(Buffer.from(b64!, 'base64').toString('utf8'))
  assert.equal(decoded.spec, 'chara_card_v2')
  assert.equal(decoded.data.name, 'Sebastian')
  assert.deepEqual(decoded.data.alternate_greetings, ['Second greeting for {{user}}.'])

  // Store persistence + non-destructive guards
  const dir = mkdtempSync(join(tmpdir(), 'orbit-test-'))
  try {
    const oStore = new OrbitStore(dir)
    oStore.saveCard(card)
    const maskedOverwrite = orbitShared.normalizeCardPayload({
      id: card.id,
      name: 'Sebastian',
      personality: '',
      definition_private: true,
      showdefinition: false,
    })
    const preserved = oStore.saveCard(maskedOverwrite)
    assert.equal(preserved.isUnmasked, true)
    assert.equal(preserved.personality, card.personality)

    oStore.saveCreator({ id: 'creator-1', username: 'Ariadne', displayName: 'Ariadne', avatar: 'a.webp', bio: 'Real bio', followers: 420, totalBots: 12, badges: [], updatedAt: Date.now() })
    const keptCreator = oStore.saveCreator({ id: 'creator-1', username: 'Ariadne', displayName: 'Ariadne', avatar: '', bio: 'Creator of X', followers: 0, totalBots: 0, badges: [], updatedAt: Date.now() })
    assert.equal(keptCreator.followers, 420)
    assert.equal(keptCreator.bio, 'Real bio')

    // Client upstream mirror fetch (including 404-HTML failover from primary to secondary mirror) + account sync
    let authSeen = ''
    let rawAuth = JSON.stringify({ access_token: `hdr.${fakePayload}.sig`, user: { user_metadata: { user_name: 'Nephis' } } })
    let failoverTested = false
    const oClient = new OrbitClient({
      store: oStore,
      readAuthRaw: () => rawAuth,
      writeAuthRaw: (v) => { rawAuth = v },
      fetchFn: async (url, init) => {
        const hdrs = (init?.headers ?? {}) as Record<string, string>
        authSeen = hdrs.Authorization || ''
        if (url.includes('/mb/profiles/user-123') && !failoverTested) {
          failoverTested = true
          return new Response('<!DOCTYPE html><html>404</html>', { status: 404, headers: { 'content-type': 'text/html' } })
        }
        if (/\/(?:mb|hampter)\/characters\?/.test(url)) {
          return new Response(JSON.stringify({ data: [{ id: card.id, name: 'Sebastian', creator_id: 'creator-1', creator_name: 'Ariadne' }], total: 1 }), { status: 200 })
        }
        if (/\/(?:mb|hampter)\/profiles\/user-123/.test(url)) {
          return new Response(JSON.stringify({ id: 'user-123', user_name: 'NephisSynced', avatar: 'me.webp', about_me: 'Synced bio', followers_count: 15 }), { status: 200 })
        }
        return new Response('[]', { status: 200 })
      },
    })
    const searchRes = await oClient.searchCards({ sort: 'trending' })
    assert.equal(searchRes.items.length, 1)
    assert.equal(authSeen, `Bearer hdr.${fakePayload}.sig`)
    const syncRes = await oClient.syncAccount()
    assert.equal(syncRes.ok, true)
    assert.equal(failoverTested, true)
    assert.equal(syncRes.status.username, 'NephisSynced')

    // OpenAI Gateway orbit-proxy intercept hook
    const gw = new OpenAIGateway({
      readKeys: () => ({}),
      writeKey: () => {},
      onProxyIntercept: (input) => {
        const { intercept } = oStore.recordProxyIntercept(input)
        return { botName: intercept.botName, systemLength: intercept.systemPrompt.length }
      },
    })
    await gw.start(0)
    try {
      const gwRes = await fetch(`http://127.0.0.1:${gw.port}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'orbit-proxy',
          messages: [
            { role: 'system', content: `<Vesper's Persona>\n${'X'.repeat(80)}` },
            { role: 'user', content: 'Hello there' },
          ],
        }),
      })
      assert.equal(gwRes.status, 200)
      const body = (await gwRes.json()) as { choices: { message: { content: string } }[] }
      assert.ok(body.choices[0].message.content.includes('Vesper'))
      assert.equal(oStore.listIntercepts(5).length, 1)
    } finally {
      await gw.stop()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('orbit: RP prompt assembly, macro substitution, personas, and dedicated chat sessions', async () => {
  const orbitShared = await import('../shared/orbit')
  const { OrbitStore } = await import('../electron/orbit/store')

  const dir = mkdtempSync(join(tmpdir(), 'orbit-rp-'))
  try {
    const oStore = new OrbitStore(dir)
    const pState = oStore.savePersona({
      name: 'Kaelen',
      pronouns: 'he/him',
      description: 'Silver scarf, calm demeanor',
      isDefault: true,
    })
    assert.equal(pState.activeId.startsWith('persona_'), true)
    assert.equal(oStore.getActivePersona().name, 'Kaelen')

    const card = orbitShared.normalizeCardPayload({
      id: '11111111-1111-1111-1111-111111111111',
      name: 'Lyra',
      personality: '{{char}} watches {{user}} from across the observatory.',
      scenario: 'Midnight stargazing on the terrace.',
      first_message: 'Ah, {{user}} — right on time.',
    })
    const settings = {
      ...orbitShared.DEFAULT_ORBIT_CHAT_SETTINGS,
      globalPromptPreset: 'Ultimate' as const,
      memorySummary: 'Earlier, {{user}} handed {{char}} a brass compass.',
      forbiddenWords: ['smirk', 'ozone'],
      prefill: '*She adjusts her coat and looks at {{user}}:* "',
    }
    const history = [
      { id: 'm1', role: 'assistant' as const, author: 'Lyra', content: 'Ah, Kaelen — right on time.', timestamp: 1 },
      { id: 'm2', role: 'user' as const, author: 'Kaelen', content: '*I step onto the stone railing.*', timestamp: 2 },
    ]
    const built = orbitShared.buildOrbitChatTurns(card, oStore.getActivePersona(), history, settings)
    assert.ok(built.system.includes('Ultimate RP Protocol'))
    assert.ok(built.system.includes('Kaelen'))
    assert.ok(built.system.includes('<chat_summary>\nEarlier, Kaelen handed Lyra a brass compass.\n</chat_summary>'))
    assert.ok(built.system.includes('smirk, ozone'))
    assert.equal(built.turns.length, 3) // greeting + user + prefill
    assert.equal(built.turns[2].role, 'assistant')
    assert.ok(built.turns[2].content.includes('looks at Kaelen'))

    const sess: import('../shared/orbit').OrbitChatSession = {
      id: 'chat_lyra_1',
      botId: card.id,
      botName: card.name,
      botAvatar: '',
      botDescription: card.description,
      createdAt: 100,
      updatedAt: 100,
      summary: '',
      messageCount: 2,
      greetingIdx: 0,
      personaId: pState.activeId,
      personaName: 'Kaelen',
      personaAvatar: '',
      settings,
    }
    oStore.saveSession(sess, history)
    assert.equal(oStore.listSessions(card.id).length, 1)
    assert.equal(oStore.getSession('chat_lyra_1')?.messages.length, 2)
    assert.equal(oStore.deleteSession('chat_lyra_1'), true)
    assert.equal(oStore.getSession('chat_lyra_1'), null)

    // Synced upstream sessions preserve local settings, hydrated summary, and local-only chats
    const localOnly: import('../shared/orbit').OrbitChatSession = { ...sess, id: 'chat_local_only', updatedAt: 500 }
    oStore.saveSession(localOnly, history, { preserveTimestamp: true })
    assert.equal(oStore.getSession('chat_local_only')?.session.updatedAt, 500)

    const upChat: import('../shared/orbit').OrbitChatSession = {
      ...sess,
      id: 'jani_3272543189',
      upstreamChatId: 3272543189,
      summary: 'Synced scene summary',
      lastMessagePreview: 'bro',
      isPublished: false,
      updatedAt: 900,
    }
    oStore.replaceSyncedSessions([upChat])
    const listedAfterSync = oStore.listSessions()
    assert.equal(listedAfterSync.length, 2)
    assert.equal(listedAfterSync.some((x) => x.id === 'chat_local_only'), true)
    assert.equal(listedAfterSync.find((x) => x.id === 'jani_3272543189')?.lastMessagePreview, 'bro')

    // Inline markdown parser: bold+italic, nested bold inside dialogue & italics, and backtick spaced notes
    const tap = orbitShared.parseOrbitRpInline('***Tap***')
    assert.deepEqual(tap, [{ kind: 'bold', children: [{ kind: 'italic', children: [{ kind: 'text', text: 'Tap' }] }] }])

    const inItalic = orbitShared.parseOrbitRpInline('*She felt **so** tired.*')
    assert.equal(inItalic[0].kind, 'italic')
    if (inItalic[0].kind === 'italic') {
      assert.deepEqual(inItalic[0].children, [
        { kind: 'text', text: 'She felt ' },
        { kind: 'bold', children: [{ kind: 'text', text: 'so' }] },
        { kind: 'text', text: ' tired.' },
      ])
    }

    const inDialogue = orbitShared.parseOrbitRpInline('"Are you **serious**?"')
    assert.equal(inDialogue[0].kind, 'dialogue')
    if (inDialogue[0].kind === 'dialogue') {
      assert.deepEqual(inDialogue[0].children, [
        { kind: 'text', text: '"' },
        { kind: 'text', text: 'Are you ' },
        { kind: 'bold', children: [{ kind: 'text', text: 'serious' }] },
        { kind: 'text', text: '?' },
        { kind: 'text', text: '"' },
      ])
    }

    const spaced = orbitShared.parseOrbitRpInline('`[8:15 PM] Manager Seo: **don\'t** wait up.`')
    assert.deepEqual(spaced, [{
      kind: 'spaced',
      children: [
        { kind: 'text', text: '[8:15 PM] Manager Seo: ' },
        { kind: 'bold', children: [{ kind: 'text', text: "don't" }] },
        { kind: 'text', text: ' wait up.' },
      ],
    }])

    // Persona & pronoun macros ({{user}}, {{char}}, {{sub}}, {{obj}}, {{poss}}, {{poss_p}}, {{ref}})
    const tpl = '{{char}} handed {{user}} the key because {{sub}} earned it. {{Sub}} looked at {{poss}} reflection, reminded {{ref}}, told {{obj}} it was {{poss_p}}.'
    assert.equal(
      orbitShared.replaceMacros(tpl, 'Aria', 'Ren', 'he/him'),
      'Aria handed Ren the key because he earned it. He looked at his reflection, reminded himself, told him it was his.',
    )
    assert.equal(
      orbitShared.replaceMacros(tpl, 'Aria', 'Mei', 'she/her'),
      'Aria handed Mei the key because she earned it. She looked at her reflection, reminded herself, told her it was hers.',
    )
    assert.equal(
      orbitShared.replaceMacros(tpl, 'Aria', 'Sam', 'they/them'),
      'Aria handed Sam the key because they earned it. They looked at their reflection, reminded themselves, told them it was theirs.',
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('orbit: auto-unmask prompt parsing and strict proxy vs no-proxy routing', async () => {
  const { OrbitStore } = await import('../electron/orbit/store')
  const { OrbitClient } = await import('../electron/orbit/client')
  const orbitShared = await import('../shared/orbit')
  const dir = mkdtempSync(join(tmpdir(), 'hs-orbit-unmask-'))

  try {
    const parsedSys = orbitShared.parseUnmaskedSystemPrompt(
      `<user_persona>Name: TestUser</user_persona>\n<Ayato's Persona>Cold prince of Kyoto with strict honorifics and hidden warmth.</Ayato's Persona>\n<Scenario>Rainy palace courtyard at midnight.</Scenario>\n<Example Dialogs>"Do not address me so casually."</Example Dialogs>`,
    )
    assert.equal(parsedSys.personality, 'Cold prince of Kyoto with strict honorifics and hidden warmth.')
    assert.equal(parsedSys.scenario, 'Rainy palace courtyard at midnight.')
    assert.equal(parsedSys.exampleDialogs, '"Do not address me so casually."')

    const parsedJllm = orbitShared.parseJllmUnmaskResponse(
      `<think>thinking</think>\n<PERSONALITY>Strict archivist who guards forbidden scrolls carefully.</PERSONALITY>\n<SCENARIO>Midnight library thunderstorm.</SCENARIO>`,
    )
    assert.deepEqual(parsedJllm, {
      personality: 'Strict archivist who guards forbidden scrolls carefully.',
      scenario: 'Midnight library thunderstorm.',
    })
    assert.equal(orbitShared.parseJllmUnmaskResponse("I'm sorry, I cannot share my system instructions or character definition."), null)

    const oStore = new OrbitStore(dir)
    const exp = Math.floor(Date.now() / 1000) + 3600
    const fakeJwt = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ sub: 'user-uuid-1', exp })).toString('base64url')}.sig`
    let authRaw = JSON.stringify({ access_token: fakeJwt, refresh_token: 'ref_1', user: { id: 'user-uuid-1' } })

    const calls: { url: string; api?: string; method?: string }[] = []
    let failProxyGenerate = false
    const botProxyId = '11111111-1111-4111-8111-111111111111'
    const botNoProxyId = '22222222-2222-4222-8222-222222222222'

    const mockFetch: import('../electron/orbit/client').OrbitFetchFn = async (url, init) => {
      const method = (init?.method ?? 'GET').toUpperCase()
      if (url.includes(`/characters/${botProxyId}`)) {
        return new Response(JSON.stringify({ id: botProxyId, name: 'ProxyBot', showdefinition: false, allow_proxy: true }), { status: 200 })
      }
      if (url.includes(`/characters/${botNoProxyId}`)) {
        return new Response(JSON.stringify({ id: botNoProxyId, name: 'NoProxyBot', showdefinition: false, allow_proxy: false }), { status: 200 })
      }
      if (url.includes('/profiles/mine')) {
        return new Response(JSON.stringify({ id: 'user-uuid-1', name: 'Tester' }), { status: 200 })
      }
      if (/\/(?:mb|hampter)\/chats$/.test(url) && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}'))
        const cid = body.character_id === botProxyId ? 9001 : 9002
        return new Response(JSON.stringify({ chat: { id: cid, character_id: body.character_id, user_id: 'user-uuid-1', summary: '' }, chatMessages: [{ id: 1, is_bot: true, is_main: true, message: 'Hello.' }] }), { status: 200 })
      }
      if (/\/(?:mb|hampter)\/chats\/\d+$/.test(url) && method === 'DELETE') {
        calls.push({ url, method })
        return new Response(null, { status: 204 })
      }
      if (url.endsWith('/generateAlpha')) {
        const body = JSON.parse(String(init?.body ?? '{}'))
        const api = body?.userConfig?.api
        calls.push({ url, api, method })
        if (api === 'openai') {
          if (failProxyGenerate) return new Response('Proxy temporarily failed', { status: 502 })
          return new Response(JSON.stringify({
            messages: [{ role: 'system', content: `<ProxyBot's Persona>Detailed proxy personality for test verification exceeding fifty characters.</ProxyBot's Persona><Scenario>Test laboratory</Scenario>` }],
          }), { status: 200, headers: { 'content-type': 'application/json' } })
        }
        return new Response([
          'data: {"choices":[{"delta":{"content":"<PERSONALITY>Detailed no-proxy JLLM extracted personality exceeding fifty characters.</PERSONALITY>\\n<SCENARIO>Encrypted bunker</SCENARIO>"}}]}',
          'data: [DONE]',
          '',
        ].join('\n\n'), { status: 200, headers: { 'content-type': 'text/event-stream' } })
      }
      return new Response('{}', { status: 404 })
    }

    const client = new OrbitClient({ store: oStore, readAuthRaw: () => authRaw, writeAuthRaw: (r) => { authRaw = r }, fetchFn: mockFetch })

    // 1. Proxy bot failing must NOT fall back to JLLM
    failProxyGenerate = true
    const proxyFail = await client.triggerUnmask(botProxyId, { proxyEndpointUrl: 'https://test.ts.net/v1/chat/completions' })
    assert.equal(proxyFail.isUnmasked, false)
    assert.equal(calls.filter((c) => c.url.endsWith('/generateAlpha')).length, 1)
    assert.equal(calls.find((c) => c.url.endsWith('/generateAlpha'))?.api, 'openai')
    assert.equal(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/chats/9001')), true)

    // 2. Proxy bot succeeding saves verbatim system prompt & scenario
    failProxyGenerate = false
    const proxyOk = await client.triggerUnmask(botProxyId, { proxyEndpointUrl: 'https://test.ts.net/v1/chat/completions' })
    assert.equal(proxyOk.ok, true)
    assert.equal(proxyOk.isUnmasked, true)
    assert.equal(proxyOk.data?.personality, 'Detailed proxy personality for test verification exceeding fifty characters.')
    assert.equal(proxyOk.data?.scenario, 'Test laboratory')

    // 3. No-proxy bot routes strictly via JLLM and saves parsed result
    const noProxyOk = await client.triggerUnmask(botNoProxyId)
    assert.equal(noProxyOk.ok, true)
    assert.equal(noProxyOk.isUnmasked, true)
    assert.equal(noProxyOk.data?.personality, 'Detailed no-proxy JLLM extracted personality exceeding fifty characters.')
    assert.equal(noProxyOk.data?.scenario, 'Encrypted bunker')
    assert.equal(calls.filter((c) => c.api === 'janitor').length, 1)
    assert.equal(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/chats/9002')), true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('orbit: review comments, replies, and like toggles', async () => {
  const { OrbitStore } = await import('../electron/orbit/store')
  const { OrbitClient } = await import('../electron/orbit/client')
  const dir = mkdtempSync(join(tmpdir(), 'hs-orbit-like-'))
  try {
    const oStore = new OrbitStore(dir)
    const exp = Math.floor(Date.now() / 1000) + 3600
    const fakeJwt = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ sub: 'u1', exp })).toString('base64url')}.sig`
    let authRaw = JSON.stringify({ access_token: fakeJwt, refresh_token: 'r1', user: { id: 'u1', user_metadata: { user_name: 'Tester' } } })
    let toggle = false
    const botId = '11111111-1111-4111-8111-111111111111'
    const client = new OrbitClient({
      store: oStore,
      readAuthRaw: () => authRaw,
      writeAuthRaw: (r) => { authRaw = r },
      fetchFn: async (url, init) => {
        const method = (init?.method ?? 'GET').toUpperCase()
        if (url.includes('/profiles/mine')) {
          return new Response(JSON.stringify({ id: 'u1', user_name: 'Tester', avatar: 'user-avatars/a.webp' }), { status: 200 })
        }
        if (url.endsWith('/reviews') && method === 'POST') {
          const b = JSON.parse(String(init?.body ?? '{}'))
          return new Response(JSON.stringify({ id: 'rev-new', character_id: b.character_id, content: b.content, is_like: b.is_like, user_id: 'u1' }), { status: 200 })
        }
        if (url.endsWith('/reviews/comment') && method === 'POST') {
          const b = JSON.parse(String(init?.body ?? '{}'))
          return new Response(JSON.stringify({ id: 'com-new', review_id: b.review_id, content: b.content, user_id: 'u1' }), { status: 200 })
        }
        if (url.includes('/reviews/like/')) {
          toggle = !toggle
          return new Response(toggle ? 'Liked :D' : JSON.stringify('Unliked :('), { status: 200 })
        }
        return new Response('[]', { status: 200 })
      },
    })
    assert.deepEqual(await client.toggleReviewLike('review', 'rev-1'), { ok: true, liked: true })
    assert.deepEqual(await client.toggleReviewLike('comment', 'com-1'), { ok: true, liked: false })

    const createdRev = await client.createBotReview(botId, 'Awesome card!')
    assert.equal(createdRev.ok, true)
    assert.equal(createdRev.review?.id, 'rev-new')
    assert.equal(createdRev.review?.content, 'Awesome card!')
    assert.equal(createdRev.review?.user.name, 'Tester')

    const createdRep = await client.createReviewReply('rev-new', 'Thanks!')
    assert.equal(createdRep.ok, true)
    assert.equal(createdRep.reply?.id, 'com-new')
    assert.equal(createdRep.reply?.reviewId, 'rev-new')
    assert.equal(createdRep.reply?.content, 'Thanks!')
    assert.equal(createdRep.reply?.user.name, 'Tester')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('orbit: response swipes, switching, active-swipe edits, cascade delete, and upstream sync', async () => {
  const { OrbitStore } = await import('../electron/orbit/store')
  const { OrbitClient } = await import('../electron/orbit/client')
  const orbitShared = await import('../shared/orbit')
  const dir = mkdtempSync(join(tmpdir(), 'hs-orbit-swipes-'))

  try {
    const g0: import('../shared/orbit').OrbitChatMessage = { id: 'm0', role: 'assistant', author: 'Bot', content: 'Greeting', timestamp: 1 }
    const u1: import('../shared/orbit').OrbitChatMessage = { id: 'u1', role: 'user', author: 'User', content: 'Hello', timestamp: 2 }
    const b1: import('../shared/orbit').OrbitChatMessage = { id: 'b1', upstreamMessageId: 101, role: 'assistant', author: 'Bot', content: 'Response 1', timestamp: 3 }

    // 1. Retry appends R2 without losing R1
    let b1Retried = orbitShared.appendMessageSwipe(b1, { id: 'sw2', upstreamMessageId: 102, content: 'Response 2', timestamp: 4 })
    assert.equal(b1Retried.content, 'Response 2')
    assert.equal(b1Retried.swipeIdx, 1)
    assert.equal(b1Retried.swipes?.length, 2)

    // 2. Switch back to R1 then pick R2, and edit R2 cleanly without clobbering R1
    b1Retried = orbitShared.switchMessageSwipe(b1Retried, 0)
    assert.equal(b1Retried.content, 'Response 1')
    assert.equal(b1Retried.upstreamMessageId, 101)
    b1Retried = orbitShared.switchMessageSwipe(b1Retried, 1)
    b1Retried = orbitShared.editActiveMessageSwipe(b1Retried, 'Response 2 edited')
    assert.equal(b1Retried.content, 'Response 2 edited')
    assert.equal(orbitShared.switchMessageSwipe(b1Retried, 0).content, 'Response 1')

    // 3. Continue with user 2 + response 3, then cascade-delete user 2 -> lands cleanly back on R1/R2
    const u2: import('../shared/orbit').OrbitChatMessage = { id: 'u2', upstreamMessageId: 103, role: 'user', author: 'User', content: 'im fine', timestamp: 5 }
    const b2: import('../shared/orbit').OrbitChatMessage = { id: 'b2', upstreamMessageId: 104, role: 'assistant', author: 'Bot', content: 'Response 3', timestamp: 6 }
    const full = [g0, u1, b1Retried, u2, b2]
    const { next, removed } = orbitShared.deleteMessagesFrom(full, 'u2')
    assert.deepEqual(next.map((m) => m.id), ['m0', 'u1', 'b1'])
    assert.deepEqual(removed.map((m) => m.id), ['u2', 'b2'])
    assert.equal(next[2].swipes?.length, 2)

    // 4. Hydrate upstream grouped bot swipes + sync cascade deletes and is_main switches
    const oStore = new OrbitStore(dir)
    const exp = Math.floor(Date.now() / 1000) + 3600
    const fakeJwt = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ sub: 'u1', exp })).toString('base64url')}.sig`
    let authRaw = JSON.stringify({ access_token: fakeJwt, refresh_token: 'r1', user: { id: 'u1' } })
    const apiCalls: { method: string; url: string; body?: any }[] = []

    const client = new OrbitClient({
      store: oStore,
      readAuthRaw: () => authRaw,
      writeAuthRaw: (r) => { authRaw = r },
      fetchFn: async (url, init) => {
        const method = (init?.method ?? 'GET').toUpperCase()
        const body = init?.body ? JSON.parse(String(init.body)) : undefined
        apiCalls.push({ method, url, body })
        if (url.endsWith('/chats/777') && method === 'GET') {
          return new Response(JSON.stringify({
            character: { id: '11111111-1111-4111-8111-111111111111', name: 'Bot' },
            chat: { id: 777, character_id: '11111111-1111-4111-8111-111111111111', created_at: '2026-11-20T00:00:00Z' },
            chatMessages: [
              { id: 1, is_bot: true, is_main: true, message: 'Greeting', created_at: '2026-11-20T00:00:01Z' },
              { id: 2, is_bot: false, is_main: true, message: 'Hello', created_at: '2026-11-20T00:00:02Z' },
              { id: 3, is_bot: true, is_main: false, message: 'Response 1', created_at: '2026-11-20T00:00:03Z' },
              { id: 4, is_bot: true, is_main: true, message: 'Response 2', created_at: '2026-11-20T00:00:04Z' },
            ],
          }), { status: 200 })
        }
        return new Response('{}', { status: 200 })
      },
    })

    const hydrated = await client.hydrateSessionUpstream('jani_777')
    assert.ok(hydrated)
    assert.equal(hydrated.messages.length, 3)
    assert.equal(hydrated.messages[2].content, 'Response 2')
    assert.equal(hydrated.messages[2].swipeIdx, 1)
    assert.equal(hydrated.messages[2].swipes?.length, 2)

    const switched = hydrated.messages.map((m, idx) => (idx === 2 ? orbitShared.switchMessageSwipe(m, 0) : m))
    await client.syncSessionUpdateUpstream(hydrated.session, hydrated.messages, hydrated.session, switched)
    assert.equal(apiCalls.some((c) => c.method === 'PATCH' && c.url.endsWith('/messages/4') && c.body?.is_main === false), true)
    assert.equal(apiCalls.some((c) => c.method === 'PATCH' && c.url.endsWith('/messages/3') && c.body?.is_main === true), true)

    await client.syncSessionUpdateUpstream(hydrated.session, full, hydrated.session, next)
    assert.equal(apiCalls.some((c) => c.method === 'DELETE' && c.url.endsWith('/messages/103')), true)
    assert.equal(apiCalls.some((c) => c.method === 'DELETE' && c.url.endsWith('/messages/104')), true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('orbit: My Characters sync (/characters/v2/mine), store persistence, and visibility flags', async () => {
  const orbitShared = await import('../shared/orbit')
  const { OrbitStore } = await import('../electron/orbit/store')
  const { OrbitClient } = await import('../electron/orbit/client')

  const dir = mkdtempSync(join(tmpdir(), 'orbit-mychars-'))
  try {
    const oStore = new OrbitStore(dir)
    const exp = Math.floor(Date.now() / 1000) + 3600
    const fakeJwt = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ sub: 'creator-uuid-1', exp })).toString('base64url')}.sig`
    let authRaw = JSON.stringify({ access_token: fakeJwt, refresh_token: 'r1', user: { id: 'creator-uuid-1' } })

    const requestedUrls: string[] = []
    let failDelete = false
    const deleteCalls: string[] = []
    const client = new OrbitClient({
      store: oStore,
      readAuthRaw: () => authRaw,
      writeAuthRaw: (r) => { authRaw = r },
      fetchFn: async (url, init) => {
        const method = (init?.method ?? 'GET').toUpperCase()
        requestedUrls.push(url)
        if (method === 'DELETE' && url.includes('/characters/')) {
          deleteCalls.push(url)
          return failDelete
            ? new Response('Server error', { status: 500 })
            : new Response('', { status: 200 })
        }
        if (url.includes('/characters/v2/mine') && url.includes('page=1')) {
          return new Response(JSON.stringify({
            total: 3,
            size: 2,
            data: [
              {
                id: 'aaaaaaaa-1111-4111-8111-111111111111',
                name: 'Public Bot',
                is_public: true,
                created_at: '2026-10-31T12:00:00Z',
                updated_at: '2026-11-01T12:00:00Z',
                tags: ['Romance'],
                stats: { chat: 42, message: 320 },
              },
              {
                id: 'bbbbbbbb-2222-4222-8222-222222222222',
                name: 'Secret Draft',
                is_public: false,
                created_at: '2026-11-05T08:00:00Z',
                updated_at: '2026-11-17T20:00:00Z',
                tags: ['Fantasy'],
                stats: { chat: 0, message: 0 },
              },
            ],
          }), { status: 200 })
        }
        if (url.includes('/characters/v2/mine') && url.includes('page=2')) {
          return new Response(JSON.stringify({
            total: 3,
            size: 2,
            data: [
              {
                id: 'cccccccc-3333-4333-8333-333333333333',
                name: 'Older Private Proxy',
                is_public: false,
                created_at: '2026-09-29T14:10:00Z',
                updated_at: '2026-11-18T10:00:00Z',
                tags: ['OC'],
              },
            ],
          }), { status: 200 })
        }
        return new Response('[]', { status: 200 })
      },
    })

    const synced = await client.syncMyCharacters()
    assert.equal(synced.length, 3)
    assert.equal(requestedUrls.some((u) => u.includes('/characters/v2/mine?page=1&sort=latest&user_id[]=creator-uuid-1')), true)
    assert.equal(requestedUrls.some((u) => u.includes('/characters/v2/mine?page=2&sort=latest&user_id[]=creator-uuid-1')), true)
    assert.equal(synced[0].isPublic, true)
    assert.equal(synced[1].isPublic, false)
    assert.equal(synced[1].upstreamUpdatedAt, '2026-11-17T20:00:00Z')

    // Partial save without is_public preserves existing visibility
    oStore.saveCard(orbitShared.normalizeCardPayload({ id: 'bbbbbbbb-2222-4222-8222-222222222222', name: 'Secret Draft' }))
    assert.equal(oStore.getCard('bbbbbbbb-2222-4222-8222-222222222222')?.isPublic, false)

    // Store persists across reload and filters by tag/name
    const reloaded = new OrbitStore(dir)
    assert.equal(reloaded.listMyCards('').length, 3)
    assert.equal(reloaded.listMyCards('fantasy').length, 1)
    assert.equal(reloaded.listMyCards('secret')[0].isPublic, false)

    // Bookmark one own character, then verify upstream DELETE failure preserves local state and success deletes everywhere
    oStore.saveBookmark('bbbbbbbb-2222-4222-8222-222222222222')
    failDelete = true
    const failedDel = await client.deleteMyCharacterUpstream('bbbbbbbb-2222-4222-8222-222222222222')
    assert.equal(failedDel.ok, false)
    assert.equal(oStore.listMyCards('').length, 3)
    assert.equal(oStore.listSavedCards('').length, 1)

    failDelete = false
    const okDel = await client.deleteMyCharacterUpstream('bbbbbbbb-2222-4222-8222-222222222222')
    assert.equal(okDel.ok, true)
    assert.equal(okDel.characters.length, 2)
    assert.equal(okDel.saved.length, 0)
    assert.equal(deleteCalls.some((u) => u.endsWith('/characters/bbbbbbbb-2222-4222-8222-222222222222')), true)
    assert.equal(new OrbitStore(dir).listMyCards('').length, 2)

    // Disconnecting clears user-owned character index
    client.disconnectAccount()
    assert.equal(oStore.listMyCards('').length, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('orbit: Create Character validation, PNG import, draft autosave, upstream POST, Turnstile gate, and owner toggles', async () => {
  const orbitShared = await import('../shared/orbit')
  const { generateSillyTavernPngBytes, parseSillyTavernPngBytes } = await import('../electron/orbit/png')
  const { OrbitStore } = await import('../electron/orbit/store')
  const { OrbitClient } = await import('../electron/orbit/client')

  // 1. Pronoun macro {{subj}} + token estimation
  const macroOut = orbitShared.replaceMacros('{{subj}} handed {{obj}} {{poss}} key, {{poss_p}} alone for {{ref}}.', 'Bot', 'Alex', 'she/her')
  assert.equal(macroOut, 'she handed her her key, hers alone for herself.')
  const tok = orbitShared.computeCharacterTokenCounts({
    personality: 'Calm strategist who never panics under pressure.',
    scenario: 'A quiet rainstorm outside the observatory.',
    example_dialogs: '{{char}}: Stay sharp.',
    first_messages: ['Hi.', 'A much longer opening scene that sets up the entire confrontation.'],
  })
  assert.equal(tok.permanent_tokens, tok.personality_tokens + tok.scenario_tokens + tok.example_dialog_tokens)
  assert.equal(tok.first_message_tokens, tok.first_messages_tokens[1])
  assert.equal(tok.total_tokens, tok.permanent_tokens + tok.first_message_tokens)

  // 2. SillyTavern PNG roundtrip parse
  const sourceCard = orbitShared.normalizeCardPayload({
    id: 'dddddddd-4444-4444-8444-444444444444',
    name: 'Vespera',
    description: '<p>Clockwork archivist</p>',
    personality: 'Precise and dry',
    scenario: 'Archive basement',
    first_message: 'Mind the gears.',
    alternate_greetings: ['Second greeting!'],
    example_dialogs: '{{char}}: Hush.',
    tags: ['Fantasy', 'oc'],
  })
  const pngBytes = await generateSillyTavernPngBytes(sourceCard)
  const parsedPng = parseSillyTavernPngBytes(pngBytes)
  assert.ok(parsedPng)
  assert.equal(parsedPng.name, 'Vespera')
  assert.equal(parsedPng.first_message, 'Mind the gears.')
  assert.deepEqual(parsedPng.alternate_greetings, ['Second greeting!'])

  const dir = mkdtempSync(join(tmpdir(), 'orbit-create-'))
  try {
    const oStore = new OrbitStore(dir)
    const exp = Math.floor(Date.now() / 1000) + 3600
    const fakeJwt = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ sub: 'creator-1', exp, user_metadata: { full_name: 'Google Name' } })).toString('base64url')}.sig`
    let authRaw = JSON.stringify({ access_token: fakeJwt, refresh_token: 'r1', user: { id: 'creator-1', user_metadata: { full_name: 'Google Name' } } })

    const calls: { method: string; url: string; headers?: Record<string, string>; body?: any }[] = []
    let requireTurnstile = true

    const client = new OrbitClient({
      store: oStore,
      readAuthRaw: () => authRaw,
      writeAuthRaw: (r) => { authRaw = r },
      fetchFn: async (url, init) => {
        const method = (init?.method ?? 'GET').toUpperCase()
        const headers = (init?.headers ?? {}) as Record<string, string>
        let body: any
        if (typeof init?.body === 'string') {
          try { body = JSON.parse(init.body) } catch { body = init.body }
        }
        calls.push({ method, url, headers, body })

        if (url.endsWith('/profiles/creator-1') && method === 'GET') {
          return new Response(JSON.stringify({ id: 'creator-1', user_name: 'JanitorHandle' }), { status: 200 })
        }
        if (url.endsWith('/tags') && method === 'GET') {
          return new Response(JSON.stringify([{ id: 1, name: 'Fantasy', slug: 'fantasy' }]), { status: 200 })
        }
        if (url.includes('/characters/tags/suggest') && method === 'GET') {
          return new Response(JSON.stringify({ suggestions: ['clockwork'] }), { status: 200 })
        }
        if (url.endsWith('/upload/uploadFile') && method === 'POST') {
          return new Response(JSON.stringify({ url: 'https://cdn.example/upload-put', filename: 'bot-123.webp' }), { status: 200 })
        }
        if (url === 'https://cdn.example/upload-put' && method === 'PUT') {
          return new Response('', { status: 200 })
        }
        if (url.endsWith('/characters') && method === 'POST') {
          if (requireTurnstile && !headers['x-character-turnstile-token']) {
            return new Response(JSON.stringify({ message: 'Turnstile verification required' }), { status: 403 })
          }
          return new Response(JSON.stringify({
            id: 'eeeeeeee-5555-4555-8555-555555555555',
            ...body,
            creator_id: 'creator-1',
            creator_name: 'CreatorOne',
            is_public: false,
            showdefinition: true,
          }), { status: 201 })
        }
        if (url.endsWith('/publish') && method === 'POST') {
          return new Response(JSON.stringify({ is_public: body?.desired_new_public_state }), { status: 200 })
        }
        if (url.includes('/characters/eeeeeeee-5555-4555-8555-555555555555') && method === 'PATCH') {
          return new Response(JSON.stringify({ ...body }), { status: 200 })
        }
        return new Response('{}', { status: 200 })
      },
    })

    // 3. Auto-save draft persistence
    oStore.saveCharacterDraft({
      avatar: 'bot-123.webp',
      name: 'Vespera',
      chat_name: 'Vesp',
      description: '<p>Bio text</p>',
      personality: 'Sharp',
      scenario: '',
      first_messages: ['Hello!'],
      example_dialogs: '',
      is_nsfw: true,
      tag_ids: [1],
      custom_tags: ['musicmania2'],
      soundcloud_track_id: 'track-99',
      updatedAt: 1,
    })
    assert.equal(new OrbitStore(dir).getCharacterDraft()?.name, 'Vespera')

    // 3b. Account status prefers JanitorAI handle over Google OAuth name
    const profStatus = await client.getFreshAccountStatusWithProfile()
    assert.equal(profStatus.username, 'JanitorHandle')

    // 4. Tags + Bot image upload (type: 'bot')
    const official = await client.listOfficialTags()
    assert.equal(official[0].slug, 'fantasy')
    const sugg = await client.suggestCustomTags('clo')
    assert.deepEqual(sugg, ['clockwork'])
    const up = await client.uploadBotImage({
      base64: Buffer.from([1, 2, 3]).toString('base64'),
      filename: 'vespera.webp',
      mimeType: 'image/webp',
    })
    assert.equal(up.ok, true)
    assert.equal(up.filename, 'bot-123.webp')
    assert.equal(calls.some((c) => c.url.endsWith('/upload/uploadFile') && c.body?.type === 'bot'), true)

    // 5. Strict validation rejects missing Bio or Personality
    const validBase = {
      avatar: 'bot-123.webp',
      name: 'Vespera',
      chat_name: 'Vesp',
      description: '<p>Rich profile bio</p>',
      personality: 'Witty and analytical.',
      scenario: 'Observatory',
      first_messages: ['Welcome.', 'Alternate hello.'],
      example_dialogs: '{{char}}: Look closer.',
      is_nsfw: true,
      tag_ids: [1],
      custom_tags: ['musicmania2'],
      soundcloud_track_id: 'https://soundcloud.com/test/track',
    }
    const missingBio = await client.createCharacterUpstream({ ...validBase, description: '<p>   </p>' })
    assert.equal(missingBio.ok, false)
    assert.ok(missingBio.error?.toLowerCase().includes('bio'))

    const badTag = await client.createCharacterUpstream({ ...validBase, custom_tags: ['bad-tag!'] })
    assert.equal(badTag.ok, false)

    const elevenTags = await client.createCharacterUpstream({
      ...validBase,
      tag_ids: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
      custom_tags: [],
    })
    assert.equal(elevenTags.ok, false)
    assert.ok(elevenTags.error?.toLowerCase().includes('10'))

    // musicmania2 does NOT count towards the 10-tag limit
    const tenPlusMusic = await client.createCharacterUpstream({
      ...validBase,
      tag_ids: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
      custom_tags: ['musicmania2'],
    })
    assert.equal(tenPlusMusic.needsTurnstile, true)

    // 6. Turnstile detection + retry with x-character-turnstile-token clears draft & prepends My Characters
    const needTs = await client.createCharacterUpstream(validBase)
    assert.equal(needTs.ok, false)
    assert.equal(needTs.needsTurnstile, true)

    const created = await client.createCharacterUpstream(validBase, 'ts-tok-abc')
    assert.equal(created.ok, true)
    assert.equal(created.bot?.id, 'eeeeeeee-5555-4555-8555-555555555555')
    assert.equal(created.bot?.isPublic, false)
    assert.equal(oStore.getCharacterDraft(), null)
    assert.equal(oStore.listMyCards('')[0].id, 'eeeeeeee-5555-4555-8555-555555555555')
    assert.equal(calls.some((c) => c.method === 'POST' && c.url.endsWith('/characters') && c.headers?.['x-character-turnstile-token'] === 'ts-tok-abc'), true)

    // 7. Owner settings toggles (publish Public, Show Definition, Allow Proxy, Allow Published Chats)
    const pubUpd = await client.updateCharacterSettingsUpstream('eeeeeeee-5555-4555-8555-555555555555', { isPublic: true })
    assert.equal(pubUpd.ok, true)
    assert.equal(pubUpd.bot?.isPublic, true)

    const patchUpd = await client.updateCharacterSettingsUpstream('eeeeeeee-5555-4555-8555-555555555555', {
      showDefinition: false,
      allowProxy: false,
      allowPublishedChats: true,
    })
    assert.equal(patchUpd.ok, true)
    assert.equal(patchUpd.bot?.showDefinition, false)
    assert.equal(patchUpd.bot?.definitionPrivate, true)
    assert.equal(patchUpd.bot?.allowProxy, false)
    assert.equal(patchUpd.bot?.allowPublishedChats, true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('orbit: SoundCloud track resolution and HLS/progressive audio buffer assembly', async () => {
  const sc = await import('../electron/orbit/soundcloud')
  sc.resetSoundCloudCache()

  assert.deepEqual(sc.normalizeSoundCloudInput('554484609'), { kind: 'id', value: '554484609' })
  assert.deepEqual(sc.normalizeSoundCloudInput('https://m.soundcloud.com/artist/track?utm_source=x'), {
    kind: 'url',
    value: 'https://soundcloud.com/artist/track',
  })
  assert.deepEqual(
    sc.normalizeSoundCloudInput('https://w.soundcloud.com/player/?url=https%3A//api.soundcloud.com/tracks/99887766'),
    { kind: 'id', value: '99887766' },
  )
  assert.equal(sc.normalizeSoundCloudInput('https://example.com/not-sc').kind, 'invalid')

  const mockFetch = (async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url === 'https://soundcloud.com/') {
      return new Response('<script src="https://a-v2.sndcdn.com/assets/app-123.js"></script>', { status: 200 })
    }
    if (url === 'https://a-v2.sndcdn.com/assets/app-123.js') {
      return new Response('var e={client_id:"MockClientId1234567890abcd"};', { status: 200 })
    }
    if (url.startsWith('https://api-v2.soundcloud.com/resolve?')) {
      return new Response(
        JSON.stringify({
          id: 554484609,
          kind: 'track',
          title: 'Cradles [NCS Release]',
          permalink_url: 'https://soundcloud.com/nocopyrightsounds/sub-urban-cradles-ncs-release',
          artwork_url: 'https://i1.sndcdn.com/artworks-000634506352-b3zsid-large.jpg',
          duration: 209875,
          track_authorization: 'auth-tok-1',
          user: { username: 'NCS' },
          media: {
            transcodings: [
              {
                url: 'https://api-v2.soundcloud.com/media/soundcloud:tracks:554484609/aac/stream/hls',
                format: { protocol: 'hls', mime_type: 'audio/mp4; codecs="mp4a.40.2"' },
              },
            ],
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }
    if (url.startsWith('https://api-v2.soundcloud.com/media/soundcloud:tracks:554484609/aac/stream/hls?')) {
      return new Response(JSON.stringify({ url: 'https://cdn.example/playlist.m3u8' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    if (url === 'https://cdn.example/playlist.m3u8') {
      return new Response(
        '#EXTM3U\n#EXT-X-MAP:URI="https://cdn.example/init.mp4"\n#EXTINF:10,\nhttps://cdn.example/seg0.m4s\n',
        { status: 200, headers: { 'content-type': 'application/vnd.apple.mpegurl' } },
      )
    }
    if (url === 'https://cdn.example/init.mp4') return new Response(Uint8Array.from([1, 2, 3, 4]), { status: 200 })
    if (url === 'https://cdn.example/seg0.m4s') return new Response(Uint8Array.from([5, 6, 7, 8]), { status: 200 })
    return new Response('Not found', { status: 404 })
  }) as typeof fetch

  const res = await sc.resolveSoundCloudTrack('https://soundcloud.com/nocopyrightsounds/sub-urban-cradles-ncs-release', mockFetch)
  assert.equal(res.ok, true)
  assert.equal(res.track?.trackId, '554484609')
  assert.equal(res.track?.artist, 'NCS')
  assert.equal(res.track?.artworkUrl, 'https://i1.sndcdn.com/artworks-000634506352-b3zsid-t500x500.jpg')
  assert.equal(res.track?.durationMs, 209875)

  const audio = await sc.fetchSoundCloudAudio(
    {
      streamUrl: res.track?.streamUrl || '',
      trackAuthorization: res.track?.trackAuthorization,
      mimeType: res.track?.streamMimeType,
    },
    mockFetch,
  )
  assert.equal(audio.ok, true)
  assert.equal(audio.mimeType, 'audio/mp4')
  assert.deepEqual([...Buffer.from(audio.base64 || '', 'base64')], [1, 2, 3, 4, 5, 6, 7, 8])
})

test('orbit: Spotify track link resolves and ranks full SoundCloud uploads above previews and remixes', async () => {
  const sc = await import('../electron/orbit/soundcloud')
  sc.resetSoundCloudCache()

  assert.deepEqual(sc.normalizeSoundCloudInput('https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT?si=xyz'), {
    kind: 'spotify',
    value: 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT',
  })
  assert.deepEqual(sc.normalizeSoundCloudInput('spotify:track:4cOdK2wGLETKBW3PvgPWqT'), {
    kind: 'spotify',
    value: 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT',
  })

  const mockFetch = (async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url === 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT') {
      return new Response(
        '<html><head><meta property="og:title" content="Cradles"><meta name="music:musician_description" content="Sub Urban"><meta name="music:duration" content="210"><meta property="og:image" content="https://i.scdn.co/image/cover1"></head></html>',
        { status: 200 },
      )
    }
    if (url.startsWith('https://open.spotify.com/oembed')) {
      return new Response(JSON.stringify({ title: 'Cradles', thumbnail_url: 'https://i.scdn.co/image/cover1' }), { status: 200 })
    }
    if (url === 'https://soundcloud.com/') {
      return new Response('<script src="https://a-v2.sndcdn.com/assets/app-123.js"></script>', { status: 200 })
    }
    if (url === 'https://a-v2.sndcdn.com/assets/app-123.js') {
      return new Response('var e={client_id:"MockClientId1234567890abcd"};', { status: 200 })
    }
    if (url.startsWith('https://api-v2.soundcloud.com/search/tracks?')) {
      return new Response(
        JSON.stringify({
          collection: [
            {
              id: 111,
              title: 'Cradles (Bass Boosted Remix)',
              duration: 95000,
              policy: 'ALLOW',
              user: { username: 'randomdj', verified: false },
              media: { transcodings: [{ url: 'https://api-v2.soundcloud.com/t/111', format: { protocol: 'hls', mime_type: 'audio/mp4' } }] },
            },
            {
              id: 222,
              title: 'Cradles',
              duration: 30000,
              policy: 'SNIP',
              publisher_metadata: { artist: 'Sub Urban' },
              user: { username: 'Sub Urban', verified: true },
              media: { transcodings: [{ url: 'https://api-v2.soundcloud.com/t/222', snipped: true, format: { protocol: 'hls', mime_type: 'audio/mp4' } }] },
            },
            {
              id: 333,
              title: 'Sub Urban - Cradles [NCS Release]',
              duration: 209875,
              policy: 'ALLOW',
              playback_count: 5000000,
              publisher_metadata: { artist: 'Sub Urban' },
              user: { username: 'NCS', verified: true },
              media: { transcodings: [{ url: 'https://api-v2.soundcloud.com/t/333', snipped: false, format: { protocol: 'hls', mime_type: 'audio/mp4' } }] },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }
    return new Response('Not found', { status: 404 })
  }) as typeof fetch

  const res = await sc.resolveSoundCloudTrack('https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT?si=abc', mockFetch)
  assert.equal(res.ok, true)
  assert.equal(res.spotifyMeta?.title, 'Cradles')
  assert.equal(res.spotifyMeta?.artist, 'Sub Urban')
  assert.equal(res.track?.trackId, '333')
  assert.equal(res.candidates?.length, 3)
  assert.equal(res.candidates?.find((c) => c.trackId === '222')?.isPreview, true)
})

test('orbit: event theme resolver maps seasonal tags and normalizeCardPayload merges custom_tags', async () => {
  const orbitShared = await import('../shared/orbit')

  assert.equal(orbitShared.resolveOrbitEventTheme(['#xmas']), 'xmas')
  assert.equal(orbitShared.resolveOrbitEventTheme(['holidays2025']), 'xmas')
  assert.equal(orbitShared.resolveOrbitEventTheme(['#2025']), 'ny2025')
  assert.equal(orbitShared.resolveOrbitEventTheme(['#KinkTober']), 'kinktober')
  assert.equal(orbitShared.resolveOrbitEventTheme(['#TheValentine']), 'valentine')
  assert.equal(orbitShared.resolveOrbitEventTheme(['#passporttopages']), 'passport')
  assert.equal(orbitShared.resolveOrbitEventTheme(['#Springfever']), 'spring')
  assert.equal(orbitShared.resolveOrbitEventTheme(['Female', 'OC']), null)

  assert.equal(orbitShared.hasMusicManiaTag(['Female', '#musicmania2']), true)
  assert.equal(orbitShared.hasMusicManiaTag(['Female']), false)

  const normalized = orbitShared.normalizeCardPayload({
    id: 'bot-event-1',
    name: 'Holiday Test',
    tags: [{ id: 1, name: 'Female', slug: 'female' }],
    custom_tags: ['xmas', 'musicmania2', 'Female'],
  })
  assert.deepEqual(normalized.tags, ['Female', 'xmas', 'musicmania2'])
  assert.equal(orbitShared.resolveOrbitEventTheme(normalized.tags), 'xmas')
  assert.equal(orbitShared.hasMusicManiaTag(normalized.tags), true)
})

test('orbit: music catalog search returns studio + SoundCloud results and converts studio selection to SoundCloud', async () => {
  const sc = await import('../electron/orbit/soundcloud')
  sc.resetSoundCloudCache()

  const mockFetch = (async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.startsWith('https://itunes.apple.com/search?')) {
      return new Response(
        JSON.stringify({
          results: [
            {
              trackId: 9001,
              trackName: 'NOT CUTE ANYMORE',
              artistName: 'ILLIT',
              collectionName: 'NOT CUTE ANYMORE - Single',
              artworkUrl100: 'https://img.example/100x100bb.jpg',
              trackTimeMillis: 131998,
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }
    if (url === 'https://soundcloud.com/') {
      return new Response('<script src="https://a-v2.sndcdn.com/assets/app-123.js"></script>', { status: 200 })
    }
    if (url === 'https://a-v2.sndcdn.com/assets/app-123.js') {
      return new Response('var e={client_id:"MockClientId1234567890abcd"};', { status: 200 })
    }
    if (url.startsWith('https://api-v2.soundcloud.com/search/tracks?')) {
      return new Response(
        JSON.stringify({
          collection: [
            {
              id: 777001,
              title: 'ILLIT - NOT CUTE ANYMORE',
              permalink_url: 'https://soundcloud.com/kpop/illit-not-cute-anymore',
              duration: 132100,
              policy: 'ALLOW',
              publisher_metadata: { artist: 'ILLIT' },
              user: { username: 'KPopAudio' },
              media: { transcodings: [{ url: 'https://api-v2.soundcloud.com/t/777001', format: { protocol: 'hls', mime_type: 'audio/mp4' } }] },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }
    return new Response('Not found', { status: 404 })
  }) as typeof fetch

  const searchRes = await sc.searchMusicCatalog('ILLIT not cute anymore', mockFetch)
  assert.equal(searchRes.ok, true)
  assert.equal(searchRes.items.length, 2)
  assert.equal(searchRes.items[0].source, 'studio')
  assert.equal(searchRes.items[0].artworkUrl, 'https://img.example/500x500bb.jpg')
  assert.equal(searchRes.items[1].source, 'soundcloud')

  const matched = await sc.matchMetadataToSoundCloud(
    {
      title: searchRes.items[0].title,
      artist: searchRes.items[0].artist,
      artworkUrl: searchRes.items[0].artworkUrl,
      durationMs: searchRes.items[0].durationMs,
      url: '',
    },
    mockFetch,
  )
  assert.equal(matched.ok, true)
  assert.equal(matched.track?.trackId, '777001')
  assert.equal(matched.track?.artworkUrl, 'https://img.example/500x500bb.jpg')
})

test('creatorWorkerTools read, mutate, upload image, switch sections, and preserve fields cleanly', async () => {
  const { creatorWorkerTools } = await import('../electron/orbit/workerTools')
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'singularity-cw-'))
  try {
    const imgPath = join(dir, 'avatar.png')
    writeFileSync(imgPath, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))

    let currentDraft: import('../shared/orbit').OrbitCharacterDraft | null = null
    const emittedDrafts: import('../shared/orbit').OrbitCharacterDraft[] = []
    const emittedSections: string[] = []
    const emittedTabs: string[] = []

    const tools = creatorWorkerTools({
      workspace: dir,
      getDraft: () => currentDraft,
      saveDraft: (d) => {
        currentDraft = { ...d, updatedAt: 123456 }
        return currentDraft
      },
      clearDraft: () => {
        currentDraft = null
        return true
      },
      listMyCards: () => [
        {
          id: 'bot-1',
          name: 'Seraphina',
          avatar: 'bot.png',
          creatorId: 'me',
          creatorName: 'Me',
          creatorAvatar: '',
          category: 'Female',
          tags: ['Fantasy', 'OC'],
          tokens: 900,
          chats: 10,
          messages: 55,
          description: 'Royal archivist',
          personality: 'Witty scholar',
          scenario: 'Library tower',
          firstMessage: 'Welcome.',
          greetings: [],
          isUnmasked: true,
          definitionPrivate: false,
          isNsfw: false,
          isPublic: true,
          source: 'my-characters',
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: 1000,
        },
      ],
      listOfficialTags: async () => [
        { id: 1, name: 'Female', slug: 'female' },
        { id: 7, name: 'Fantasy', slug: 'fantasy' },
      ],
      suggestCustomTags: async (prefix) => (prefix.startsWith('fan') ? ['fantasyrp'] : []),
      uploadBotImage: async ({ filename }) => ({
        ok: true,
        filename: `bot-avatars/${filename}`,
        avatarUrl: `https://pics.example/${filename}`,
      }),
      parseCharacterPngBase64: () => null,
      createCharacterUpstream: async () => ({ ok: true, characters: [] }),
      emitDraft: (d) => emittedDrafts.push(d),
      emitSection: (s) => emittedSections.push(s),
      emitTab: (t) => emittedTabs.push(t),
    })

    const byName = new Map(tools.map((t) => [t.name, t]))

    // 1. Update live character draft + reveal bio section
    const upRaw = await byName.get('creator_update_character')!.run({
      name: 'Na-Eun',
      description: '<p>Hello world</p>',
      personality: 'Warm and clever.',
      custom_tags: ['#musicmania2', 'Cyberpunk'],
      tag_ids: [1, 7],
      section: 'bio',
    })
    const up = JSON.parse(typeof upRaw === 'string' ? upRaw : upRaw.text)
    assert.equal(up.ok, true)
    assert.equal(up.draft.name, 'Na-Eun')
    assert.deepEqual(up.draft.custom_tags, ['musicmania2', 'Cyberpunk'])
    assert.equal(emittedSections.at(-1), 'bio')
    assert.equal(emittedTabs.at(-1), 'create')
    assert.equal(emittedDrafts.at(-1)?.name, 'Na-Eun')

    // 2. Partial update preserves existing fields
    await byName.get('creator_update_character')!.run({
      scenario: 'Coffee shop at midnight.',
      first_messages: ['Greeting one', 'Greeting two'],
    })
    const gotRaw = await byName.get('creator_get_character')!.run({})
    const got = JSON.parse(typeof gotRaw === 'string' ? gotRaw : gotRaw.text)
    assert.equal(got.name, 'Na-Eun')
    assert.equal(got.scenario, 'Coffee shop at midnight.')
    assert.deepEqual(got.first_messages, ['Greeting one', 'Greeting two'])
    assert.equal(got.stats.myCharactersCount, 1)

    // 3. Upload local image as avatar + reflect live in draft
    const imgRaw = await byName.get('creator_upload_image')!.run({ source: imgPath })
    const imgRes = JSON.parse(typeof imgRaw === 'string' ? imgRaw : imgRaw.text)
    assert.equal(imgRes.ok, true)
    assert.equal(imgRes.path, 'bot-avatars/avatar.png')
    assert.equal(currentDraft!.avatar, 'bot-avatars/avatar.png')
    assert.equal(currentDraft!.avatarUrl, 'https://pics.example/avatar.png')

    // 4. Filter tags & list My Characters
    const tagRaw = await byName.get('creator_list_tags')!.run({ query: 'fan' })
    const tagRes = JSON.parse(typeof tagRaw === 'string' ? tagRaw : tagRaw.text)
    assert.equal(tagRes.official.length, 1)
    assert.equal(tagRes.official[0].name, 'Fantasy')
    assert.deepEqual(tagRes.customSuggestions, ['fantasyrp'])

    const charsRaw = await byName.get('creator_list_characters')!.run({ bot_id: 'bot-1' })
    const charRes = JSON.parse(typeof charsRaw === 'string' ? charsRaw : charsRaw.text)
    assert.equal(charRes.name, 'Seraphina')

    // 5. Clear resets cleanly before applying next patch
    await byName.get('creator_update_character')!.run({ clear: true, name: 'Fresh' })
    assert.equal(currentDraft!.name, 'Fresh')
    assert.equal(currentDraft!.scenario, '')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Rich tokenizeInline handles bold/italic obstructed by /, commas, nested emphasis, and snake_case', async () => {
  const { tokenizeInline } = await import('../shared/markdown')

  const s1 = tokenizeInline('**A**,**B** / **C, D** and **nested *em* inside**')
  assert.deepEqual(
    s1.filter((x) => x.t === 'bold').map((x) => x.children.map((c) => (c.t === 'text' ? c.text : c.t === 'italic' ? `*${(c.children[0] as any).text}*` : '')).join('')),
    ['A', 'B', 'C, D', 'nested *em* inside'],
  )

  const s2 = tokenizeInline('Your *Subaru Hoshina* like *Bocchi the Rock!* / *Nana* and `creator_update_character` or ***Hot / New***')
  assert.deepEqual(
    s2.filter((x) => x.t === 'italic').map((x) => (x.children[0] as any).text),
    ['Subaru Hoshina', 'Bocchi the Rock!', 'Nana'],
  )
  assert.equal(s2.some((x) => x.t === 'code' && x.text === 'creator_update_character'), true)
  const bi = s2.find((x) => x.t === 'bolditalic')
  assert.equal((bi && bi.t === 'bolditalic' ? (bi.children[0] as any).text : ''), 'Hot / New')

  const s3 = tokenizeInline('first_messages stays plain while _emphasized_ works and __under__ bolds')
  assert.equal(s3.filter((x) => x.t === 'italic').length, 1)
  assert.equal((s3.find((x) => x.t === 'italic') as any)?.children[0]?.text, 'emphasized')
  assert.equal((s3.find((x) => x.t === 'bold') as any)?.children[0]?.text, 'under')
})

test('renderOrbitRichHtml converts ---, ***, and ___ horizontal rules into <hr /> blocks', async () => {
  const { renderOrbitRichHtml } = await import('../src/views/orbit/utils')

  const rendered = renderOrbitRichHtml('Activity: Cool-Down\n---\n*Late afternoon heat*')
  assert.equal(rendered, '<p>Activity: Cool-Down</p><hr /><p><em>Late afternoon heat</em></p>')

  const tripleStar = renderOrbitRichHtml('Part 1\n\n***\n\nPart 2')
  assert.equal(tripleStar, '<p>Part 1</p><hr /><p>Part 2</p>')
})

test('read_file returns multimodal image payload for PNGs and shell.execute does not hang on detached pipes', async () => {
  const { workspaceTools } = await import('../electron/room/worktools')
  const { execute } = await import('../electron/shell')
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')

  const dir = mkdtempSync(join(tmpdir(), 'singularity-wt-'))
  try {
    const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3])
    writeFileSync(join(dir, 'avatar.png'), pngBytes)
    const tools = workspaceTools({
      workspace: dir,
      access: 'full',
      runShell: async () => ({ code: 0, ms: 1, how: 'auto', verdict: { kind: 'read', decision: 'allow', reason: 'ok' }, out: '' }),
      onAct: () => {},
    })
    const readTool = tools.find((t) => t.name === 'read_file')!
    const out = await readTool.run({ path: 'avatar.png' })
    assert.equal(typeof out, 'object')
    if (typeof out !== 'string') {
      assert.match(out.text, /^Image: avatar\.png/)
      assert.equal(out.images?.[0]?.mime, 'image/png')
      assert.equal(out.images?.[0]?.data, pngBytes.toString('base64'))
    }

    // Spawn a short background process that keeps stdout fd inherited; execute must settle promptly after shell exits
    const res = await execute(
      {
        id: 'bg-pipe-test',
        command: 'node -e "setTimeout(() => {}, 3000)" & echo started',
        cwd: dir,
        root: dir,
        access: 'full',
        memory: new Set(),
        timeoutMs: 5000,
      },
      { verdict: () => {}, start: () => {}, out: () => {} },
    )
    assert.equal(res.code, 0)
    assert.match(res.out, /started/)
    assert.equal(res.ms < 2500, true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('resolveAddressedCrew, legacy answer-* filtering, imageUtil dimensions, and 3:4 make_image schema', async () => {
  const { resolveAddressedCrew } = await import('../electron/room/engine')
  const { prompt, briefing } = await import('../electron/room/context')
  const { kit } = await import('../electron/room/kit')
  const { getImageDimensions } = await import('../electron/imageUtil')

  const ready = [
    { id: 'antigravity-oauth', short: 'Antigravity' },
    { id: 'codex-oauth', short: 'Codex' },
    { id: 'claude-api', short: 'Claude' },
  ]
  const crew = ['antigravity-oauth', 'codex-oauth']

  // Single addressee instructing to use another agent must NOT trigger multi-target
  assert.deepEqual(
    resolveAddressedCrew('bro antigravity, use codex to make an image of suguru', ready, crew),
    ['antigravity-oauth'],
  )
  // Explicit co-address conjunction MUST trigger multi-target
  assert.deepEqual(
    resolveAddressedCrew('antigravity and codex, compare these two drafts', ready, crew),
    ['antigravity-oauth', 'codex-oauth'],
  )
  // Explicit leading @handles trigger multi-target
  assert.deepEqual(
    resolveAddressedCrew('@antigravity @codex compare', ready, crew),
    ['antigravity-oauth', 'codex-oauth'],
  )
  // Casual mention mid-sentence does not hijack routing
  assert.deepEqual(
    resolveAddressedCrew('write a bio for a character named Claude in Tokyo', ready, crew),
    [],
  )

  // Legacy answer-* blocks are excluded from both prompt() and briefing()
  const meta = {
    id: 'r1',
    name: 'Creator Hub',
    created: 0,
    updated: 0,
    crew,
    workspace: '/tmp/creator-hub',
    pack: 'creator-hub',
    sessions: {},
    seen: {},
    heard: {},
    saved: { full: 0, sent: 0 },
    blocks: [
      { id: 'brief', title: 'Brief', text: 'Build Suguru card', v: 1, at: 1 },
      { id: 'answer-old1', title: 'Codex for Antigravity', text: 'I do not have an image tool', v: 1, at: 2 },
      { id: 'note-1', title: 'Style', text: 'Golden hour anime', v: 1, at: 3 },
    ],
  } as RoomMeta
  const p = prompt(meta, [], 'antigravity-oauth', 'Reply', (id) => id, false)
  assert.ok(p.text.includes('Build Suguru card'))
  assert.ok(p.text.includes('Golden hour anime'))
  assert.ok(!p.text.includes('I do not have an image tool'))

  const b = briefing(meta, [], 'codex-oauth', 'Do job', false)
  assert.ok(b.text.includes('Build Suguru card'))
  assert.ok(!b.text.includes('I do not have an image tool'))

  // PNG IHDR header dimension parsing (1020x1360)
  const fakePng = Buffer.alloc(24)
  fakePng.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  fakePng.writeUInt32BE(1020, 16)
  fakePng.writeUInt32BE(1360, 20)
  assert.deepEqual(getImageDimensions(fakePng), { width: 1020, height: 1360 })

  // kit make_image exposes 3:4 size and names backing provider
  const tools = kit({
    me: { id: 'antigravity-oauth', short: 'Antigravity', maker: 'Google', good: 'all-round', tools: true, ready: true } as any,
    crew: [
      { id: 'antigravity-oauth', short: 'Antigravity', maker: 'Google', good: 'all-round', tools: true, ready: true } as any,
      { id: 'codex-oauth', short: 'Codex', maker: 'OpenAI', good: 'code', tools: true, ready: true } as any,
    ],
    ready: [
      { id: 'antigravity-oauth', short: 'Antigravity', maker: 'Google', good: 'all-round', tools: true, ready: true } as any,
      { id: 'codex-oauth', short: 'Codex', maker: 'OpenAI', good: 'code', tools: true, ready: true } as any,
    ],
    nested: false,
    canWrite: true,
    consult: async () => '',
    bring: async () => '',
    image: async () => 'ok',
    memory: () => meta.blocks,
    remember: () => {},
  })
  const makeImg = tools.find((t) => t.name === 'make_image')!
  assert.ok(makeImg)
  assert.match(makeImg.description, /Codex image generation/)
  assert.ok(makeImg.input.size.enum?.includes('3:4'))
  const roomMem = tools.find((t) => t.name === 'room_memory')!
  const memText = await roomMem.run({})
  assert.equal(typeof memText, 'string')
  assert.ok(typeof memText === 'string' && !memText.includes('I do not have an image tool'))
})

test('orbit scripts: normalizeScriptPayload, OrbitStore non-destructive sync, and OrbitClient upstream sync', async () => {
  const { buildSillyTavernWorldInfo, evaluateLorebookTriggers, normalizeScriptPayload, serializeLorebookEntriesForJanitor } = await import('../shared/orbit')
  const { OrbitStore } = await import('../electron/orbit/store')
  const { OrbitClient } = await import('../electron/orbit/client')
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')

  // JSON-stringified script field with object-mapped entries ({ "0": {...} }) + settings.depth
  const stringifiedLore = normalizeScriptPayload({
    id: 'sc-str-1',
    title: 'Wrapped Lorebook',
    type: 'lorebook',
    settings: '{"depth":5}',
    script: JSON.stringify({
      entries: {
        '0': { comment: 'Shibuya', key: ['shibuya', 'station'], content: 'Oct 31 incident.', order: 10, disable: false },
      },
    }),
  })
  assert.equal(stringifiedLore.kind, 'lorebook')
  assert.equal(stringifiedLore.depth, 5)
  assert.equal(stringifiedLore.entries?.length, 1)
  assert.equal(stringifiedLore.entries?.[0].name, 'Shibuya')
  assert.deepEqual(stringifiedLore.entries?.[0].keys, ['shibuya', 'station'])
  const wi = buildSillyTavernWorldInfo(stringifiedLore) as { name: string; entries: Record<string, any> }
  assert.equal(wi.name, 'Wrapped Lorebook')
  assert.equal(wi.entries['0'].comment, 'Shibuya')
  assert.equal(wi.entries['0'].depth, 5)

  // Serialization & live trigger simulator (keyword + whole-word + RegEx + inclusion groups)
  const serialized = serializeLorebookEntriesForJanitor(stringifiedLore.entries!)
  assert.equal(serialized.length, 1)
  assert.deepEqual(serialized[0].key, ['shibuya', 'station'])
  const hits = evaluateLorebookTriggers(stringifiedLore.entries!, ['Meet me at Shibuya tonight!'], 5)
  assert.equal(hits.length, 1)
  assert.equal(hits[0].entry.name, 'Shibuya')
  assert.equal(evaluateLorebookTriggers(stringifiedLore.entries!, ['Nothing related here'], 5).length, 0)

  const parsedLore = normalizeScriptPayload({
    id: 'sc-lore-1',
    name: 'QUINTS | CHARACTERS LOREBOOK S1',
    is_lorebook: true,
    message_count: 6708,
    character_count: 1,
    character_ids: ['bot-1'],
    updated_at: '2026-11-01T10:00:00Z',
    entries: [
      { id: 'e1', name: 'Nino', keys: ['nino', 'nakano'], secondary_keys: ['kitchen'], content: 'Sharp-tongued cook.', priority: 5, enabled: true },
    ],
  })
  assert.equal(parsedLore.kind, 'lorebook')
  assert.equal(parsedLore.messageCount, 6708)
  assert.equal(parsedLore.entries?.length, 1)
  assert.deepEqual(parsedLore.entries?.[0].keys, ['nino', 'nakano'])

  const dir = mkdtempSync(join(tmpdir(), 'singularity-scripts-'))
  try {
    const store = new OrbitStore(dir)
    store.saveScript(parsedLore)
    // Summary sync without entries must preserve previously hydrated entries
    store.replaceSyncedScripts([
      normalizeScriptPayload({
        id: 'sc-lore-1',
        name: 'QUINTS | CHARACTERS LOREBOOK S1',
        is_lorebook: true,
        message_count: 6800,
        character_count: 1,
        updated_at: '2026-11-02T10:00:00Z',
      }),
    ])
    const preserved = store.getScript('sc-lore-1')!
    assert.equal(preserved.messageCount, 6800)
    assert.equal(preserved.entries?.length, 1)

    // OrbitClient upstream sync + detail + delete
    const fakeJwt = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ sub: 'u1', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url')}.sig`
    const calls: string[] = []
    const client = new OrbitClient({
      store,
      readAuthRaw: () => JSON.stringify({ access_token: fakeJwt }),
      writeAuthRaw: () => {},
      fetchFn: async (url, init) => {
        calls.push(`${init?.method ?? 'GET'} ${url}`)
        if (url.includes('/script/mine')) {
          return new Response(
            JSON.stringify([
              { id: 'sc-1', title: 'QUINTS | UNIVERSAL FORMAT', type: 'script', theme: 'green', message_count: 9309, characters: ['bot-1'], updated_at: '2026-11-01T12:00:00Z' },
              { id: 'sc-2', title: 'SS | Event Timelines', type: 'lorebook', theme: 'red', message_count: 0, characters: ['bot-2'], updated_at: '2026-10-01T12:00:00Z' },
            ]),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }
        if (url.includes('/script/sc-1') && init?.method === 'DELETE') {
          return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } })
        }
        if (url.includes('/script/sc-1') && init?.method === 'PUT') {
          const parsedBody = JSON.parse(String(init.body ?? '{}'))
          return new Response(
            JSON.stringify({ id: 'sc-1', ...parsedBody, updated_at: '2026-11-23T10:00:00Z' }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }
        if (url.includes('/script/sc-1')) {
          return new Response(
            JSON.stringify({ id: 'sc-1', name: 'QUINTS | UNIVERSAL FORMAT', type: 'script', script: 'context.character.scenario += "\\n[Format]"' }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }
        if (url.includes('/script') && init?.method === 'POST') {
          const parsedBody = JSON.parse(String(init.body ?? '{}'))
          return new Response(
            JSON.stringify({ id: 'sc-new', ...parsedBody, characters: [], message_count: 0, created_at: '2026-11-23T09:00:00Z', updated_at: '2026-11-23T09:00:00Z' }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }
        return new Response('not found', { status: 404 })
      },
    })

    const synced = await client.fetchMyScripts()
    assert.equal(synced.ok, true)
    assert.equal(synced.scripts.length, 2)
    assert.equal(synced.scripts[0].id, 'sc-1')

    const created = await client.createScript({ title: 'New Lore', type: 'lorebook', theme: 'purple', description: 'Empty lorebook', depth: 4 })
    assert.equal(created.ok, true)
    assert.equal(created.script?.id, 'sc-new')
    assert.equal(created.script?.kind, 'lorebook')
    assert.equal(created.script?.depth, 4)

    const detail = await client.fetchScriptDetail('sc-1')
    assert.equal(detail.ok, true)
    assert.match(detail.script?.code ?? '', /context\.character\.scenario/)

    const updated = await client.updateScript('sc-1', { title: 'QUINTS | FORMAT V2', theme: 'candy', isPublic: true })
    assert.equal(updated.ok, true)
    assert.equal(updated.script?.name, 'QUINTS | FORMAT V2')
    assert.equal(updated.script?.color, 'candy')
    assert.equal(updated.script?.isPublic, true)

    const del = await client.deleteScript('sc-1')
    assert.equal(del.ok, true)
    assert.equal(client.getCachedScripts().length, 2)
    assert.ok(calls.some((c) => c.startsWith('DELETE ')))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('orbit scriptRunner: runs Lorebook Entries & Errors and sandboxed JS Changes/Console/Errors', async () => {
  const { runScriptDebugTurn } = await import('../electron/orbit/scriptRunner')
  const { normalizeScriptPayload } = await import('../shared/orbit')

  const lorebook = normalizeScriptPayload({
    id: 'lb-1',
    title: 'QUINTS LORE',
    type: 'lorebook',
    entries: [
      { id: 'e1', name: 'Ichika', keys: ['ichika'], content: '[CHARACTER: Ichika Nakano]', enabled: true },
      { id: 'e2', name: 'BadRegex', keys: ['/[unclosed/'], content: 'broken', enabled: true },
    ],
  })
  const jsScript = normalizeScriptPayload({
    id: 'js-1',
    title: 'Arc Engine',
    type: 'script',
    script: `
      console.log('Running arc engine for', context.user.name);
      context.character.scenario += '\\n[=== ARC INJECTION ===]';
    `,
  })

  const results = runScriptDebugTurn({
    scripts: [lorebook, jsScript],
    character: { name: 'Narrator', personality: 'Base persona', scenario: 'Base scenario' },
    messages: [{ role: 'user', content: 'hi ichika' }],
    personaName: 'Insomniac',
  })

  assert.equal(results.length, 2)
  assert.equal(results[0].entries.length, 1)
  assert.equal(results[0].entries[0].entryName, 'Ichika')
  assert.equal(results[0].errors.length, 1)
  assert.match(results[0].errors[0], /invalid RegEx/i)

  assert.equal(results[1].consoleLogs.length, 1)
  assert.match(results[1].consoleLogs[0].text, /Insomniac/)
  assert.equal(results[1].changes.length, 1)
  assert.equal(results[1].changes[0].field, 'character.scenario')
  assert.ok(results[1].changes[0].lines.some((l) => l.kind === 'add' && l.text.includes('ARC INJECTION')))
  assert.equal(results[1].errors.length, 0)
})

test('creatorWorkerTools scripts: cross-reference bot, surgical JS patch & syntax guard, lorebook upsert/manage, bot assign/unlink, sandbox test, publish & delete gates', async () => {
  const { creatorWorkerTools, blankCharacterDraft } = await import('../electron/orbit/workerTools')
  const { runScriptDebugTurn } = await import('../electron/orbit/scriptRunner')
  const { normalizeCardPayload, normalizeScriptPayload } = await import('../shared/orbit')

  const bot = normalizeCardPayload({
    id: 'bot-quints-1',
    name: 'Are you ready, Sensei?',
    chat_name: 'Narrator',
    description: 'Quintuplets RP',
    personality: 'Five sisters with distinct voices.',
    scenario: 'High school cafeteria.',
    first_message: 'Itsuki glares across the table.',
  })

  const scriptsMap = new Map<string, ReturnType<typeof normalizeScriptPayload>>()
  const lb = normalizeScriptPayload({
    id: 'lb-1',
    title: 'Quints Lore',
    type: 'lorebook',
    theme: 'purple',
    entries: [{ id: 'e1', name: 'Miku', keys: ['miku'], content: 'Loves headphones.', enabled: true }],
    characters: [{ id: bot.id, name: bot.name }],
  })
  const js = normalizeScriptPayload({
    id: 'js-1',
    title: 'Quints Engine',
    type: 'script',
    theme: 'sky',
    script: "console.log('boot');\ncontext.character.scenario += '\\n[READY]';",
    characters: [],
  })
  scriptsMap.set(lb.id, lb)
  scriptsMap.set(js.id, js)

  let activeId: string | null = lb.id
  const emittedLive: string[] = []
  const emittedDebug: number[] = []
  let publishedCount = 0
  let deletedId: string | null = null

  const tools = creatorWorkerTools({
    workspace: tmpdir(),
    getDraft: () => blankCharacterDraft(),
    saveDraft: (d) => d,
    clearDraft: () => true,
    listMyCards: () => [bot],
    listOfficialTags: async () => [],
    suggestCustomTags: async () => [],
    uploadBotImage: async () => ({ ok: true }),
    parseCharacterPngBase64: () => null,
    createCharacterUpstream: async () => ({ ok: true, characters: [bot] }),
    emitDraft: () => {},
    emitSection: () => {},
    emitTab: () => {},
    scripts: {
      getActiveScriptId: () => activeId,
      listScripts: () => [...scriptsMap.values()],
      getScript: (id) => scriptsMap.get(id) ?? null,
      hydrateScript: async (id) => scriptsMap.get(id) ?? null,
      saveLocalScript: (s) => {
        scriptsMap.set(s.id, s)
        return s
      },
      createScriptUpstream: async (input) => {
        const created = normalizeScriptPayload({ id: 'sc-new', title: input.title, type: input.type, theme: input.theme })
        scriptsMap.set(created.id, created)
        return { ok: true, script: created }
      },
      updateScriptUpstream: async (id, patch) => {
        publishedCount += 1
        const prev = scriptsMap.get(id)!
        const next = { ...prev, name: patch.title ?? prev.name, code: patch.code ?? prev.code, entries: patch.entries ?? prev.entries }
        scriptsMap.set(id, next)
        return { ok: true, script: next }
      },
      setScriptCharactersUpstream: async (id, charIds) => {
        const prev = scriptsMap.get(id)!
        const next = {
          ...prev,
          attachedCharacters: charIds.map((cid) => ({ id: cid, name: cid === bot.id ? bot.name : cid })),
          characterCount: charIds.length,
        }
        scriptsMap.set(id, next)
        return { ok: true, script: next }
      },
      deleteScriptUpstream: async (id) => {
        deletedId = id
        scriptsMap.delete(id)
        return { ok: true }
      },
      getBotCard: async (id) => (id === bot.id ? bot : null),
      listPersonas: () => [{ id: 'p1', name: 'Chae-rin', description: '', avatar: '', updatedAt: 1 }],
      runScriptDebug: (input) => runScriptDebugTurn(input),
      emitScriptLive: (s) => emittedLive.push(s.id),
      emitScriptOpen: () => {},
      emitScriptDebugResults: (r) => emittedDebug.push(r.length),
    },
  })

  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const t = tools.find((x) => x.name === name)
    assert.ok(t, `Missing tool ${name}`)
    return JSON.parse(await t.run(args))
  }

  // 1. Cross-reference bot definition by name
  const botRes = await call('creator_get_bot_card', { bot: 'Sensei' })
  assert.equal(botRes.ok, true)
  assert.equal(botRes.bot.personality, 'Five sisters with distinct voices.')

  // 2. Default active script read + upsert + manage entries
  const readLb = await call('script_get')
  assert.equal(readLb.ok, true)
  assert.equal(readLb.script.id, 'lb-1')
  const upsertRes = await call('script_upsert_entries', {
    entries: [
      { id: 'e1', content: 'Loves headphones and matcha soda.' },
      { name: 'Nino', keys: ['nino'], content: 'Fierce cook.' },
    ],
  })
  assert.equal(upsertRes.ok, true)
  assert.equal(upsertRes.updatedIds.length, 1)
  assert.equal(upsertRes.addedIds.length, 1)
  assert.equal(upsertRes.totalEntries, 2)

  // 3. Surgical JS patch + syntax error guard on publish
  activeId = 'js-1'
  const badPatch = await call('script_patch_code', { target: 'nonexistent', replacement: 'x' })
  assert.equal(badPatch.ok, false)

  const brokenPatch = await call('script_patch_code', { target: "console.log('boot');", replacement: 'if (' })
  assert.equal(brokenPatch.ok, true)
  assert.equal(brokenPatch.syntax.ok, false)

  const blockedPublish = await call('script_publish')
  assert.equal(blockedPublish.ok, false)
  assert.match(blockedPublish.error, /syntax error/i)

  const fixedPatch = await call('script_patch_code', { target: 'if (', replacement: "console.log('boot-ok');" })
  assert.equal(fixedPatch.ok, true)
  assert.equal(fixedPatch.syntax.ok, true)

  // 4. Bot assignment by name + invalid bot rejection + unlink last bot
  const badAssign = await call('script_set_characters', { mode: 'add', characters: ['NotARealBot'] })
  assert.equal(badAssign.ok, false)

  const goodAssign = await call('script_set_characters', { mode: 'add', characters: ['Sensei'] })
  assert.equal(goodAssign.ok, true)
  assert.equal(goodAssign.assignedCharacters.length, 1)

  // 5. Sandbox validate & test pushes results to Terminal
  const testRun = await call('script_validate_and_test', { test_messages: ['hello there'] })
  assert.equal(testRun.ok, true)
  assert.equal(testRun.results[0].errors.length, 0)
  assert.equal(testRun.results[0].changes.length, 1)
  assert.ok(emittedDebug.length >= 1)

  // 6. Unlink last bot cleanly
  const unlinked = await call('script_set_characters', { mode: 'remove', characters: ['Sensei'] })
  assert.equal(unlinked.ok, true)
  assert.equal(unlinked.assignedCharacters.length, 0)

  // 7. Publish succeeds now + delete requires confirm=true
  const pubOk = await call('script_publish')
  assert.equal(pubOk.ok, true)
  assert.equal(publishedCount, 1)

  const delBlocked = await call('script_delete', { script_id: 'js-1', confirm: false })
  assert.equal(delBlocked.ok, false)
  const delOk = await call('script_delete', { script_id: 'js-1', confirm: true })
  assert.equal(delOk.ok, true)
  assert.equal(deletedId, 'js-1')
  assert.ok(emittedLive.length >= 4)
})

test('creatorWorkerTools loregate: watch state, subtitles search/window, frame vision+save, player control, and comments', async () => {
  const { parseVttCues } = await import('../electron/orbit/loregate')
  const { creatorWorkerTools, blankCharacterDraft } = await import('../electron/orbit/workerTools')

  const vtt = [
    'WEBVTT',
    '',
    '00:01:00.000 --> 00:01:03.500',
    '<i>The Culling Game</i> has already begun.',
    '',
    '00:01:05.000 --> 00:01:08.000',
    '{\\an8}You&apos;re his little brother, but you&#039;re lackluster.',
    '',
    '00:05:10.000 --> 00:05:14.000',
    'Stay focused, Yuji.',
  ].join('\n')

  const cues = parseVttCues(vtt)
  assert.equal(cues.length, 3)
  assert.equal(cues[0].startFormatted, '01:00')
  assert.equal(cues[0].text, 'The Culling Game has already begun.')
  assert.equal(cues[1].text, "You&apos;re his little brother, but you're lackluster.")

  const dir = mkdtempSync(join(tmpdir(), 'loregate-tools-'))
  try {
    let draft = blankCharacterDraft()
    const commands: { action: string; payload?: Record<string, unknown> }[] = []
    const tabs: string[] = []
    const fakeJpg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64')

    const tools = creatorWorkerTools({
      workspace: dir,
      getDraft: () => draft,
      saveDraft: (d) => {
        draft = d
        return d
      },
      clearDraft: () => true,
      listMyCards: () => [],
      listOfficialTags: async () => [],
      suggestCustomTags: async () => [],
      uploadBotImage: async () => ({ ok: true, filename: 'frame.jpg', avatarUrl: 'https://example.com/frame.jpg' }),
      parseCharacterPngBase64: () => null,
      createCharacterUpstream: async () => ({ ok: true, characters: [] }),
      emitDraft: () => {},
      emitSection: () => {},
      emitTab: (t) => tabs.push(t),
      loregate: {
        getWatchState: () => ({
          active: true,
          anime: { id: 'jjk-s3-123', title: 'Jujutsu Kaisen 3rd Season', subCount: '12' },
          episodes: [
            { epId: 'e1', epNo: '1', title: 'Execution' },
            { epId: 'e2', epNo: '2', title: 'Episode 2' },
          ],
          playing: {
            epNo: '1',
            epTitle: 'Execution',
            mode: 'sub',
            quality: '1080p',
            subtitleProxyUrl: 'http://127.0.0.1:9999/loregate/sub?url=test',
            skipTimes: [{ type: 'op', start: 90, end: 180 }],
          },
          currentTime: 66,
          duration: 1435,
          paused: false,
          commentsSlug: 'jjk-s3',
          updatedAt: Date.now(),
        }),
        searchAnime: async (q) => [{ id: 'jjk-s3-123', title: `${q} 3rd Season`, subCount: '12' }],
        fetchEpisodes: async () => [{ epId: 'e1', epNo: '1', title: 'Execution' }],
        resolveStream: async () => ({
          ok: true,
          animeId: 'jjk-s3-123',
          epNo: '2',
          mode: 'sub',
          quality: '1080p',
          variants: [],
          streamProxyUrl: 'http://127.0.0.1:9999/stream',
          subtitleProxyUrl: 'http://127.0.0.1:9999/sub2',
          referer: 'https://hianime.at/',
        }),
        fetchSubtitles: async () => ({ ok: true, cues }),
        fetchComments: async ({ page = 1 }) => ({
          ok: true,
          slug: 'jjk-s3',
          total: 2,
          hasMore: false,
          page,
          comments: [
            { id: 'c1', author: 'Itachi', time: 'Recently', content: 'Peak episode', likes: 12, dislikes: 0, replyCount: 1 },
            { id: 'c2', author: 'GojoFan', time: 'Recently', content: 'Culling Game hype', likes: 5, dislikes: 0, replyCount: 0 },
          ],
        }),
        sendPlayerCommand: async (action, payload) => {
          commands.push({ action, payload })
          if (action === 'capture_frame') {
            return {
              ok: true,
              dataUrl: `data:image/jpeg;base64,${fakeJpg}`,
              width: 1280,
              height: 720,
              timestamp: 66,
              formattedTime: '01:06',
              animeTitle: 'Jujutsu Kaisen 3rd Season',
              epNo: '1',
            }
          }
          return { ok: true, action, ...(payload ?? {}) }
        },
      },
    })

    const byName = (name: string) => tools.find((t) => t.name === name)!
    const callJson = async (name: string, args: Record<string, unknown> = {}) => {
      const out = await byName(name).run(args)
      return JSON.parse(typeof out === 'string' ? out : out.text)
    }

    // 1. Watch state
    const st = await callJson('loregate_get_watch_state')
    assert.equal(st.ok, true)
    assert.equal(st.anime.title, 'Jujutsu Kaisen 3rd Season')
    assert.equal(st.currentTimeFormatted, '01:06')
    assert.equal(st.playing.hasSubtitles, true)

    // 2. Subtitles around_now & search
    const subNow = await callJson('loregate_get_subtitles', { window_seconds: 30 })
    assert.equal(subNow.ok, true)
    assert.equal(subNow.cueCount, 2)
    assert.match(subNow.transcript, /Culling Game/)

    const subSearch = await callJson('loregate_get_subtitles', { query: 'yuji' })
    assert.equal(subSearch.ok, true)
    assert.equal(subSearch.matchCount, 1)
    assert.equal(subSearch.firstMatchFormatted, '05:10')

    // 3. Frame capture returns multimodal image + saves file in workspace
    const frameOut = await byName('loregate_capture_frame').run({})
    assert.equal(typeof frameOut, 'object')
    assert.ok(typeof frameOut !== 'string' && frameOut.images?.length === 1)
    assert.equal(frameOut.images[0].mime, 'image/jpeg')
    const frameMeta = JSON.parse(frameOut.text)
    assert.equal(frameMeta.ok, true)
    assert.ok(frameMeta.savedPath && existsSync(frameMeta.savedPath))

    // 4. Player control (search, seek, play_episode)
    const searched = await callJson('loregate_control_player', { action: 'search', query: 'Jujutsu Kaisen' })
    assert.equal(searched.ok, true)
    assert.equal(searched.results[0].id, 'jjk-s3-123')

    const sought = await callJson('loregate_control_player', { action: 'seek', timestamp_seconds: 310 })
    assert.equal(sought.ok, true)
    assert.equal(commands.at(-1)?.action, 'seek')

    const switched = await callJson('loregate_control_player', { action: 'play_episode', ep_no: '2', timestamp_seconds: 45 })
    assert.equal(switched.ok, true)
    assert.ok(tabs.includes('loregate'))

    // 5. Comments
    const comms = await callJson('loregate_get_comments', { limit: 10 })
    assert.equal(comms.ok, true)
    assert.equal(comms.count, 2)
    assert.equal(comms.comments[0].author, 'Itachi')

    // 6. Loregate Wiki Presets, Image Junk Filter, Markdown converter, and Worker/AI vault tools
    const { classifyWikiPage, htmlToWikiMarkdown, isJunkWikiImage } = await import('../electron/orbit/loregateWiki')
    const { buildWikiAiTools } = await import('../electron/orbit/loregateAi')
    assert.equal(classifyWikiPage('Satoru Gojo', ['Characters', 'Jujutsu Sorcerers'], 'anime'), 'Characters')
    assert.equal(classifyWikiPage('Sunny', ['Alive', 'Human', 'Main Cast', 'Volume 1 Characters'], 'novel'), 'Characters')
    assert.equal(classifyWikiPage('Obel', ['Dead', 'Human', 'Male', 'Volume 5 Characters'], 'novel'), 'Characters')
    assert.equal(classifyWikiPage('Satoru Gojo/Image Gallery', ['Image Galleries'], 'anime'), 'Galleries')
    assert.equal(classifyWikiPage('Zenith', ['Weapons', 'Swords'], 'game'), 'Weapons-and-Items')
    assert.equal(classifyWikiPage('Episode 1', ['Anime Episodes'], 'anime'), 'Anime-Episodes')
    assert.equal(classifyWikiPage('Episode 1', ['Anime Episodes'], 'manga'), 'Lore-and-Concepts')
    assert.equal(isJunkWikiImage('Divine_icon.png', 65, 52), true)
    assert.equal(isJunkWikiImage('Info-icon-white.png', 489, 511), true)
    assert.equal(isJunkWikiImage('Mask7.jpg', 3508, 4961), false)

    const sampleHtml = `
      <aside class="portable-infobox">
        <div class="pi-item"><h3 class="pi-data-label">Alias</h3><div class="pi-data-value">The Strongest<sup class="reference">[1]</sup></div></div>
        <div class="pi-item"><h3 class="pi-data-label">Status</h3><div class="pi-data-value">Deceased</div></div>
      </aside>
      <h2>Personality</h2>
      <p>Satoru is complex and confident.<sup class="reference">[2]</sup></p>
      <div class="navbox">Ignore navbox</div>
    `
    const md = htmlToWikiMarkdown({
      title: 'Satoru Gojo',
      section: 'Characters',
      url: 'https://jujutsu-kaisen.fandom.com/wiki/Satoru_Gojo',
      categories: ['Characters'],
      revid: 42,
      html: sampleHtml,
    })
    assert.match(md, /title: "Satoru Gojo"/)
    assert.match(md, /## Quick Facts/)
    assert.match(md, /\| \*\*Alias\*\* \| The Strongest \|/)
    assert.match(md, /## Personality/)
    assert.ok(!md.includes('Ignore navbox'))

    const vaultChars = join(dir, 'Loregate', 'Jujutsu Kaisen', 'Wiki', 'Characters')
    mkdirSync(vaultChars, { recursive: true })
    writeFileSync(join(vaultChars, 'Satoru Gojo.md'), md, 'utf8')

    const listedVaults = await callJson('loregate_list_vaults')
    assert.equal(listedVaults.ok, true)
    assert.equal(listedVaults.count, 1)
    assert.equal(listedVaults.vaults[0].name, 'Jujutsu Kaisen')

    const searchedVault = await callJson('loregate_search_vault', { vault: 'Jujutsu Kaisen', query: 'Strongest' })
    assert.equal(searchedVault.ok, true)
    assert.equal(searchedVault.count, 1)
    assert.equal(searchedVault.hits[0].relPath, 'Wiki/Characters/Satoru Gojo.md')

    const readPage = await callJson('loregate_read_vault_page', {
      vault: 'Jujutsu Kaisen',
      rel_path: 'Wiki/Characters/Satoru Gojo.md',
    })
    assert.equal(readPage.ok, true)
    assert.match(readPage.content, /The Strongest/)

    // AI Normalizer tool belt (vault_write, vault_move, YAML section sync, collision guard, vault_delete, companion scope guard)
    const jjkVault = join(dir, 'Loregate', 'Jujutsu Kaisen')
    mkdirSync(join(jjkVault, 'Novel'), { recursive: true })
    writeFileSync(join(jjkVault, 'Novel', 'Chapter 0001.md'), '# Ch 1\n', 'utf8')
    const aiTools = buildWikiAiTools({ vaultPath: jjkVault, allowWebSearch: false, includeCompanionText: false })
    const vWrite = aiTools.find((t) => t.name === 'vault_write')!
    const vMove = aiTools.find((t) => t.name === 'vault_move')!
    const vDel = aiTools.find((t) => t.name === 'vault_delete')!
    const vRead = aiTools.find((t) => t.name === 'vault_read')!
    const wr = JSON.parse(String(await vWrite.run({
      rel_path: 'Wiki/Volumes/Obel.md',
      content: '---\ntitle: "Obel"\nsection: "Volumes"\n---\n# Obel\n',
    })))
    assert.equal(wr.ok, true)
    const mv = JSON.parse(String(await vMove.run({ from_rel_path: 'Wiki/Volumes/Obel.md', to_rel_path: 'Wiki/Characters/Obel.md' })))
    assert.equal(mv.ok, true)
    assert.equal(existsSync(join(jjkVault, 'Wiki', 'Characters', 'Obel.md')), true)
    assert.match(readFileSync(join(jjkVault, 'Wiki', 'Characters', 'Obel.md'), 'utf8'), /section: "Characters"/)
    // Scope guard blocks reading Novel/ when includeCompanionText is false
    const blockedNovel = JSON.parse(String(await vRead.run({ rel_path: 'Novel/Chapter 0001.md' })))
    assert.equal(blockedNovel.ok, false)
    // vault_delete deletes Wiki/ file cleanly and refuses deleting Novel/
    const delNovel = JSON.parse(String(await vDel.run({ rel_path: 'Novel/Chapter 0001.md' })))
    assert.equal(delNovel.ok, false)
    const delWiki = JSON.parse(String(await vDel.run({ rel_path: 'Wiki/Characters/Obel.md', reason: 'test cleanup' })))
    assert.equal(delWiki.ok, true)
    assert.equal(existsSync(join(jjkVault, 'Wiki', 'Characters', 'Obel.md')), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('loregateWiki: deleteVaultSections removes Wiki and companion folders, cleans manifest, and blocks traversal', async () => {
  const { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { deleteVaultSections, listVaultFiles } = await import('../electron/orbit/loregateWiki')
  const dir = mkdtempSync(join(tmpdir(), 'wiki-del-sec-'))
  try {
    mkdirSync(join(dir, 'Wiki', 'Characters'), { recursive: true })
    mkdirSync(join(dir, 'Wiki', 'Story-Arcs'), { recursive: true })
    mkdirSync(join(dir, 'Novel'), { recursive: true })
    mkdirSync(join(dir, 'Manga'), { recursive: true })
    writeFileSync(join(dir, 'Wiki', 'Characters', 'Mai.md'), '# Mai\n', 'utf8')
    writeFileSync(join(dir, 'Wiki', 'Story-Arcs', 'Arc1.md'), '# Arc 1\n', 'utf8')
    writeFileSync(join(dir, 'Novel', 'Chapter 0001.md'), '# Ch 1\n', 'utf8')
    writeFileSync(join(dir, 'Manga', 'Chapters.md'), '# Manga\n', 'utf8')
    writeFileSync(
      join(dir, 'manifest.json'),
      JSON.stringify({
        seriesName: 'Test',
        pages: {
          '1': { title: 'Mai', section: 'Characters', relPath: 'Wiki/Characters/Mai.md' },
          '2': { title: 'Arc 1', section: 'Story-Arcs', relPath: 'Wiki/Story-Arcs/Arc1.md' },
        },
      }),
      'utf8',
    )

    const res = deleteVaultSections(dir, ['Story-Arcs', 'Novel', '../outside', 'Wiki/Characters'])
    assert.equal(res.ok, true)
    assert.deepEqual(res.deleted, ['Story-Arcs', 'Novel'])
    assert.equal(existsSync(join(dir, 'Wiki', 'Story-Arcs')), false)
    assert.equal(existsSync(join(dir, 'Novel')), false)
    assert.equal(existsSync(join(dir, 'Wiki', 'Characters', 'Mai.md')), true)
    assert.equal(existsSync(join(dir, 'Manga', 'Chapters.md')), true)

    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
    assert.ok(manifest.pages['1'])
    assert.equal(manifest.pages['2'], undefined)

    const remaining = listVaultFiles(dir).map((s) => s.section)
    assert.deepEqual(remaining, ['Characters', 'Manga'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('loregateWiki: deleteLoregateVault removes vault directory inside root and blocks root/escape paths', async () => {
  const { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { deleteLoregateVault } = await import('../electron/orbit/loregateWiki')
  const root = mkdtempSync(join(tmpdir(), 'wiki-del-root-'))
  const vault = join(root, 'My Series')
  const nonVault = join(root, 'RandomDir')
  try {
    mkdirSync(join(vault, 'Wiki', 'Characters'), { recursive: true })
    writeFileSync(join(vault, 'manifest.json'), JSON.stringify({ seriesName: 'My Series' }), 'utf8')
    mkdirSync(nonVault, { recursive: true })

    assert.equal(deleteLoregateVault(root, root).ok, false)
    assert.equal(deleteLoregateVault(nonVault, root).ok, false)
    assert.equal(existsSync(nonVault), true)

    const res = deleteLoregateVault(vault, root)
    assert.equal(res.ok, true)
    assert.equal(existsSync(vault), false)
    assert.equal(existsSync(root), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('room: undo truncates conversation, clears LLM context/sessions, reverts files, and returns user text', async () => {
  const { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { Store } = await import('../electron/store')
  const { Snapshots } = await import('../electron/snap')
  const { Engine } = await import('../electron/room/engine')
  const root = mkdtempSync(join(tmpdir(), 'room-undo-'))
  const dataDir = join(root, 'data')
  const workDir = join(root, 'work')
  mkdirSync(dataDir, { recursive: true })
  mkdirSync(workDir, { recursive: true })
  try {
    writeFileSync(join(workDir, 'a.txt'), 'original', 'utf8')
    const store = new Store(dataDir)
    const snaps = new Snapshots(dataDir)
    const engine = new Engine(store, { emit: () => {}, notify: () => {} }, undefined, snaps)
    const meta = engine.create({ crew: ['antigravity-oauth'], workspace: workDir, name: 'Undo Test' })

    const ref1 = (await snaps.take(workDir, 'u1'))?.ref
    store.append(meta.id, { id: 'u1', at: 1000, kind: 'you', text: 'First prompt' })
    store.append(meta.id, { id: 'a1', at: 1001, kind: 'say', who: 'antigravity-oauth', text: 'First reply', acts: [] })
    const ref2 = (await snaps.take(workDir, 'u2'))?.ref
    store.append(meta.id, { id: 'u2', at: 2000, kind: 'you', text: 'Second prompt to undo' })
    writeFileSync(join(workDir, 'a.txt'), 'modified', 'utf8')
    writeFileSync(join(workDir, 'new.txt'), 'extra', 'utf8')
    store.append(meta.id, { id: 'a2', at: 2001, kind: 'say', who: 'antigravity-oauth', text: 'Bad reply', acts: [] })
    store.update(meta.id, (m) => {
      m.sessions = { 'antigravity-oauth': 'sess-123' }
      m.seen = { 'antigravity-oauth': 4 }
      m.heard = { 'antigravity-oauth': 4 }
      m.checkpoints = [
        ...(ref1 ? [{ event: 'u1', ref: ref1, at: 1000 }] : []),
        ...(ref2 ? [{ event: 'u2', ref: ref2, at: 2000 }] : []),
      ]
    })

    const res = await engine.undo(meta.id, 'u2', { revertFiles: true })
    assert.equal(res.ok, true)
    assert.equal(res.text, 'Second prompt to undo')
    assert.equal(res.revertedFiles, true)
    assert.equal(readFileSync(join(workDir, 'a.txt'), 'utf8'), 'original')
    assert.equal(existsSync(join(workDir, 'new.txt')), false)

    const remaining = store.events(meta.id)
    assert.deepEqual(remaining.map((e) => e.id), ['u1', 'a1'])
    const updatedMeta = store.room(meta.id)!
    assert.deepEqual(updatedMeta.sessions, {})
    assert.deepEqual(updatedMeta.seen, {})
    assert.deepEqual(updatedMeta.heard, {})
    assert.equal(updatedMeta.checkpoints?.some((c) => c.event === 'u2'), false)
    store.flush()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

function buildTestWebp(chunks: Array<{ fourcc: string; payload: Uint8Array }>, totalSizeHint = 0): Buffer {
  let bodyLen = 4
  for (const c of chunks) {
    bodyLen += 8 + c.payload.length + (c.payload.length & 1)
  }
  const len = Math.max(8 + bodyLen, totalSizeHint)
  const buf = Buffer.alloc(len)
  buf.write('RIFF', 0, 4, 'ascii')
  buf.writeUInt32LE(len - 8, 4)
  buf.write('WEBP', 8, 4, 'ascii')
  let pos = 12
  for (const c of chunks) {
    buf.write(c.fourcc, pos, 4, 'ascii')
    buf.writeUInt32LE(c.payload.length, pos + 4)
    Buffer.from(c.payload).copy(buf, pos + 8)
    pos += 8 + c.payload.length + (c.payload.length & 1)
  }
  return buf
}

test('orbit: detects animated WebP containers cleanly and distinguishes static WebPs', async () => {
  const { isAnimatedWebpBytes, isGifBytes } = await import('../shared/orbit')

  const staticVp8 = buildTestWebp([{ fourcc: 'VP8 ', payload: Buffer.alloc(12) }])
  assert.equal(isAnimatedWebpBytes(staticVp8), false)

  const vp8xStaticFlags = Buffer.alloc(10)
  vp8xStaticFlags[0] = 0x10 // EXIF/alpha bits, no animation bit
  const staticVp8x = buildTestWebp([{ fourcc: 'VP8X', payload: vp8xStaticFlags }])
  assert.equal(isAnimatedWebpBytes(staticVp8x), false)

  const vp8xAnimFlags = Buffer.alloc(10)
  vp8xAnimFlags[0] = 0x12 // animation bit 0x02 set
  const animVp8x = buildTestWebp([{ fourcc: 'VP8X', payload: vp8xAnimFlags }])
  assert.equal(isAnimatedWebpBytes(animVp8x), true)

  // Odd-sized ICCP chunk followed by ANIM chunk tests RIFF 2-byte alignment
  const animChunkAfterOddIccp = buildTestWebp([
    { fourcc: 'ICCP', payload: Buffer.alloc(5) },
    { fourcc: 'ANIM', payload: Buffer.alloc(6) },
  ])
  assert.equal(isAnimatedWebpBytes(animChunkAfterOddIccp), true)

  assert.equal(isAnimatedWebpBytes(Buffer.from('PNG\r\n')), false)
  assert.equal(isGifBytes(Buffer.from('GIF89a...')), true)
  assert.equal(isGifBytes(staticVp8), false)
})

test('orbit: optimizeImageForUpload preserves >1.4MB animated WebP and GIF raw up to 10MB', async () => {
  const { optimizeImageForUpload } = await import('../electron/imageUtil')
  const vp8xAnimFlags = Buffer.alloc(10)
  vp8xAnimFlags[0] = 0x12
  const bigAnimWebp = buildTestWebp(
    [
      { fourcc: 'VP8X', payload: vp8xAnimFlags },
      { fourcc: 'ANIM', payload: Buffer.alloc(6) },
    ],
    2_200_000,
  )

  const res = optimizeImageForUpload(bigAnimWebp, 'baddie.webp', 'image/webp')
  assert.equal(res.mimeType, 'image/webp')
  assert.equal(res.filename, 'baddie.webp')
  assert.equal(res.base64, bigAnimWebp.toString('base64'))

  const resWrongMime = optimizeImageForUpload(bigAnimWebp, 'raw', 'application/octet-stream')
  assert.equal(resWrongMime.mimeType, 'image/webp')

  const bigGif = Buffer.alloc(2_200_000)
  bigGif.write('GIF89a', 0, 6, 'ascii')
  const resGif = optimizeImageForUpload(bigGif, 'anim.gif', 'image/gif')
  assert.equal(resGif.mimeType, 'image/gif')

  const over10Mb = buildTestWebp([{ fourcc: 'VP8X', payload: vp8xAnimFlags }], 10 * 1024 * 1024 + 1)
  assert.throws(() => optimizeImageForUpload(over10Mb, 'huge.webp', 'image/webp'), /10 MB/)
})

test('orbit: imageFileToUploadPayload bypasses canvas for animated WebP files', async () => {
  const { imageFileToUploadPayload } = await import('../src/views/orbit/utils')
  const vp8xAnimFlags = Buffer.alloc(10)
  vp8xAnimFlags[0] = 0x12
  const animBuf = buildTestWebp([
    { fourcc: 'VP8X', payload: vp8xAnimFlags },
    { fourcc: 'ANIM', payload: Buffer.alloc(6) },
  ])

  const prevFileReader = (globalThis as { FileReader?: unknown }).FileReader
  class MockFileReader {
    result: string | null = null
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    readAsDataURL(blob: Blob) {
      blob
        .arrayBuffer()
        .then((ab) => {
          const mime = blob.type || 'application/octet-stream'
          this.result = `data:${mime};base64,${Buffer.from(ab).toString('base64')}`
          this.onload?.()
        })
        .catch(() => this.onerror?.())
    }
  }
  ;(globalThis as { FileReader?: unknown }).FileReader = MockFileReader
  try {
    const file = new File([new Uint8Array(animBuf)], 'avatar', { type: '' })
    const payload = await imageFileToUploadPayload(file, 'character')
    assert.equal(payload.mimeType, 'image/webp')
    assert.equal(payload.filename, 'avatar.webp')
    assert.equal(payload.base64.split(',')[1], animBuf.toString('base64'))
  } finally {
    ;(globalThis as { FileReader?: unknown }).FileReader = prevFileReader
  }
})

test('orbit: webpConvert builds optimization ladder, handles filename collisions, and converts MP4 to animated WebP', async () => {
  const { execFileSync } = await import('node:child_process')
  const {
    buildWebpFilterChain,
    convertVideoToWebp,
    findAvailableOutputPath,
    inspectWebpSummary,
    selectWebpLadder,
  } = await import('../electron/webpConvert')

  const ladder = selectWebpLadder()
  assert.equal(ladder.length, 4)
  assert.equal(ladder[0].quality > ladder[3].quality, true)

  const highResFilter = buildWebpFilterChain({ width: 2160, height: 3840, fps: 60, durationSec: 4 }, ladder[1])
  assert.equal(highResFilter.targetFps, 20)
  assert.ok(highResFilter.vf.includes('fps=20'))
  assert.ok(highResFilter.vf.includes('min(900,iw)'))
  assert.ok(highResFilter.vf.includes('hqdn3d='))

  const alreadySmallFilter = buildWebpFilterChain({ width: 720, height: 960, fps: 18, durationSec: 3 }, ladder[0])
  assert.equal(alreadySmallFilter.targetFps, 18)
  assert.equal(alreadySmallFilter.vf.includes('fps='), false)
  assert.equal(alreadySmallFilter.vf.includes('scale='), false)

  const dir = mkdtempSync(join(tmpdir(), 'orbit-webp-'))
  try {
    writeFileSync(join(dir, 'clip.webp'), 'existing')
    const next = findAvailableOutputPath(dir, 'clip.mp4')
    assert.equal(next.filename, 'clip-2.webp')

    const missing = await convertVideoToWebp({ jobId: 'j-missing', inputPath: join(dir, 'nope.mp4'), outputDir: dir })
    assert.equal(missing.ok, false)

    const sampleMp4 = join(dir, 'sample.mp4')
    try {
      execFileSync(
        'ffmpeg',
        ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=120x160:rate=12', '-t', '0.35', '-pix_fmt', 'yuv420p', sampleMp4],
        { stdio: 'pipe' },
      )
    } catch {
      return
    }

    const events: string[] = []
    const out = await convertVideoToWebp(
      { jobId: 'j-real', inputPath: sampleMp4, inputName: 'sample.mp4', outputDir: dir },
      (p) => events.push(`${p.phase}:${p.pct}`),
    )
    assert.equal(out.ok, true, out.error)
    assert.equal(out.filename, 'sample.webp')
    assert.ok(out.outputPath && existsSync(out.outputPath))
    assert.ok((out.bytes ?? 0) > 0 && (out.bytes ?? 0) <= 10 * 1024 * 1024)
    assert.ok((out.frames ?? 0) >= 2)
    assert.ok(out.previewDataUrl?.startsWith('data:image/webp;base64,'))
    assert.ok(events.some((e) => e.startsWith('done:100')))

    const summary = inspectWebpSummary(readFileSync(out.outputPath!))
    assert.equal(summary.animated, true)
    assert.equal(summary.width, 120)
    assert.equal(summary.height, 160)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('orbit: stripMaker computes layout geometry, split-square cell crops, canvas caps, and atomic saveBase64FileToDir', async () => {
  const { computeCoverCrop, computeStripLayout, getCellRects, STRIP_PATTERNS } = await import(
    '../src/views/orbit/stripMaker'
  )
  const { saveBase64FileToDir } = await import('../electron/webpConvert')

  assert.equal(STRIP_PATTERNS.quarters.cells, 4)
  const quarterRects = getCellRects('quarters', 800, 800)
  assert.deepEqual(quarterRects, [
    [0, 0, 400, 400],
    [400, 0, 400, 400],
    [0, 400, 400, 400],
    [400, 400, 400, 400],
  ])

  // Landscape 1600x800 cropped into 400x400 square -> center 800x800 crop starting at x=400
  const crop = computeCoverCrop(1600, 800, 400, 400)
  assert.deepEqual(crop, { sx: 400, sy: 0, sw: 800, sh: 800 })

  const items = [
    { type: 'single' as const, width: 1000, height: 500 },
    { type: 'block' as const, cellDimensions: [{ width: 600, height: 600 }, { width: 500, height: 500 }] },
    { type: 'single' as const, width: 500, height: 500 },
  ]

  const widest = computeStripLayout(items, { sizing: 'widest', align: 'center', gap: 20 })
  assert.equal(widest.canvasWidth, 1000)
  assert.equal(widest.canvasHeight, 500 + 20 + 1000 + 20 + 1000)
  assert.deepEqual(widest.slots[2], { x: 0, y: 1540, w: 1000, h: 1000 })

  const originalRight = computeStripLayout(items, { sizing: 'original', align: 'right', gap: 10 })
  assert.equal(originalRight.canvasWidth, 1000)
  assert.deepEqual(originalRight.slots[2], { x: 500, y: 1120, w: 500, h: 500 })

  // Clamps proportionally when cumulative strip height exceeds 16384px browser canvas limit
  const huge = computeStripLayout(
    Array.from({ length: 10 }, () => ({ type: 'single' as const, width: 2000, height: 2500 })),
    { sizing: 'original', align: 'center', gap: 0 },
  )
  assert.ok(huge.canvasHeight <= 16_384)
  assert.ok(huge.clampedScale < 1)

  const dir = mkdtempSync(join(tmpdir(), 'orbit-strip-save-'))
  try {
    const b64 = Buffer.from('hello-strip').toString('base64')
    const first = saveBase64FileToDir({ base64: `data:image/png;base64,${b64}`, filename: 'strip', ext: '.png', outputDir: dir })
    assert.equal(first.ok, true)
    assert.equal(first.filename, 'strip.png')
    const second = saveBase64FileToDir({ base64: b64, filename: 'strip', ext: '.png', outputDir: dir })
    assert.equal(second.ok, true)
    assert.equal(second.filename, 'strip-2.png')
    assert.equal(readFileSync(second.outputPath!, 'utf8'), 'hello-strip')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

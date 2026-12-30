import { expect, mock, test } from 'claude-code/testing'
import type { Engine, EngineCall } from 'claude-code/testing'
import type { On, PromptDecoration } from 'claude-code'

const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
const COMPOSER = { kind: 'composer' } as const

type Reply = Record<string, unknown> | undefined

/** Stands for the engine beneath the mod: the box, the model, the store and the clock. */
async function session($: Engine, on: On, reply: (prompt: string) => Reply, stored = {}) {
  const clock = mock.clock(on, { now: Date.UTC(2026, 11, 16) })
  const seen = {
    clock,
    sent: [] as string[],
    asked: [] as string[],
    painted: [] as PromptDecoration[], // what is on screen now: a paint replaces the one before
    filled: [] as string[],
    box: '',
    readMs: 0,
    isStoreLocked: false,
  }
  on('store.set', { key: 'days' }, (_, e, next) => {
    if (seen.isStoreLocked) {
      throw new Error('the store is locked')
    }

    return next(e)
  })
  mock.store(on, stored)
  on('command.run', () => ({ text: '' }))
  on('ui.log', () => ({ value: undefined }))
  on('command.register', () => ({ value: { command: 'english' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.toast', () => ({ value: undefined }))
  on('prompt.edit', (_, e) => {
    const before = seen.box
    seen.box = e.text.slice(0, e.start) + e.inputText + e.text.slice(e.end)

    // As in the terminal: what is typed where a hint stands lands before it, so a hint at the end slides along.
    if (seen.box.startsWith(before)) {
      const end = seen.box.length
      seen.painted = seen.painted.map(hint => (hint.start === before.length ? { ...hint, start: end, end } : hint))
    }

    return { text: seen.box, cursor: e.start + e.inputText.length }
  })
  on('prompt.change', (_, e) => ({ text: e.text }))
  on('prompt.read', async () => {
    const value = { text: seen.box, cursor: 0 }
    await (seen.readMs > 0 ? clock.sleep(seen.readMs) : undefined)

    return { value }
  })
  on('prompt.paint', (_, e) => {
    seen.painted = [...e.decorations] as PromptDecoration[]

    return { value: { isPainted: true, text: e.text ?? '', cursor: 0 } }
  })
  on('prompt.fill', (_, e) => {
    seen.filled.push(e.text)

    return { isFilled: true }
  })
  on('prompt.submit', (_, e) => {
    seen.sent.push(e.text)

    return { text: e.text }
  })
  on('model.complete', async (_, e, next) => {
    seen.asked.push(String(e.prompt))
    await clock.sleep(1000)
    const answer = next.signal.aborted ? undefined : reply(String(e.prompt))

    return {
      value: answer
        ? { isAnswered: true as const, text: JSON.stringify(answer), usage }
        : { isAnswered: false as const, reason: 'aborted' as const, usage },
    }
  })
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>engine</Text>
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  return seen
}

type Session = Awaited<ReturnType<typeof session>>

// The kit raises these two, its typings leave them out.
type Editor = { edit: EngineCall<'prompt.edit'>; change: EngineCall<'prompt.change'> }

const type = ($: Engine, text: string) =>
  ($.prompt as unknown as Editor).edit({ origin: COMPOSER, text: '', cursor: 0, start: 0, end: 0, inputText: text })

async function enter($: Engine, s: Session, text: string, more = {}) {
  const box = $.prompt as unknown as Editor
  await box.change({ text: '', cursor: 0, origin: { kind: 'clear' } })
  await $.prompt.submit({ text, wait: false, origin: COMPOSER, ...more })
  await s.clock.advance(1000)
}

const mountBand = ($: Engine) =>
  $.ui.mount({
    plugin: 'english-helper',
    surface: 'terminal',
    component: 'AbovePrompt',
    requestId: 'band',
    props: {
      hasSurvey: false,
      isCollapsed: false,
      isWorking: false,
      maxRows: 10,
      bodyColumns: 80,
      scroll: { offset: 0, bodyRows: 10 },
      view: {},
    },
  })

async function band($: Engine) {
  const ui = await mountBand($)
  const text = (await ui.findAll({ type: 'Text' })).map(found => found.text).join('\n')
  await ui.unmount()

  return text
}

const RUN = { en: 'check why the run failed', words: [{ ru: 'прогон', en: 'run' }] }
const DRAFT = 'check why the прогон failed'
const RUSSIAN = 'проверь почему упал прогон в pipeline'
const hintsOf = (decorations: readonly PromptDecoration[] | undefined) =>
  (decorations ?? []).map(one => [one.start, one.virtualText])

test('a Russian prompt goes at once as it was typed', async ($, on) => {
  const s = await session($, on, () => RUN)

  for (const text of ['проверь почему упал прогон', DRAFT, 'ru: проверь прогон', 'проверь прогон '.repeat(30)]) {
    const result = await $.prompt.submit({ text, wait: false, origin: COMPOSER }) // no time passes for a translation
    expect(result.drop).toBe(undefined)
    expect(s.sent.at(-1)).toBe(text)
  }
  await s.clock.advance(2000)
  expect(s.asked).toEqual([])
  expect(s.filled).toEqual([])
  expect(await band($)).toBe('engine')
})

test('an English prompt goes at once and its mistake is shown after', async ($, on) => {
  const s = await session($, on, () => ({
    hasMistake: true,
    corrected: 'analyse the colour filter',
    rule: 'брит. colour, амер. color',
  }))

  await $.prompt.submit({ text: 'analyze the color filter', wait: false, origin: COMPOSER })
  expect(s.sent).toEqual(['analyze the color filter'])
  expect(await band($)).toBe('engine')

  await s.clock.advance(1000)
  expect(await band($)).toMatch(/analyse the colour filter[\s\S]*брит\. colour/)
})

test('a short English prompt is not checked', async ($, on) => {
  const s = await session($, on, () => undefined)

  await enter($, s, 'merge it')
  expect(s.sent).toEqual(['merge it'])
  expect(s.asked).toEqual([])
})

test('Russian names in quotes do not make a prompt Russian', async ($, on) => {
  const s = await session($, on, () => ({ hasMistake: false, corrected: '', rule: '' }))

  await enter($, s, 'rename the category «Платья» to `Юбки` and "Брюки"')
  expect(s.sent).toEqual(['rename the category «Платья» to `Юбки` and "Брюки"'])
  expect(s.asked).toEqual(['Prompt:\nrename the category «Платья» to `Юбки` and "Брюки"'])
})

test('a Russian paste does not count against an English prompt', async ($, on) => {
  const s = await session($, on, () => ({ hasMistake: false, corrected: '', rule: '' }))

  await type($, 'explain this log [Pasted text #1 +40 lines]')
  await enter($, s, 'explain this log ошибка в строке 1')
  expect(s.sent).toEqual(['explain this log ошибка в строке 1'])
  expect(s.asked).toEqual(['Prompt:\nexplain this log [Pasted text #1 +40 lines]'])
})

test('a pause in a Russian sentence shows its translation', async ($, on) => {
  const s = await session($, on, prompt => (prompt.startsWith('Draft') ? RUN : { hasMistake: false, corrected: '', rule: '' }))

  await type($, 'проверь почему упал прогон')
  expect(await band($)).toBe('engine')
  await s.clock.advance(2000)
  expect(await band($)).toMatch(/check why the run failed/)

  // It stays while the person types the English over the Russian, and the prompt counts as helped.
  await type($, 'check why')
  expect(await band($)).toMatch(/check why the run failed/)
  await enter($, s, 'check why the run failed')
  expect(s.sent).toEqual(['check why the run failed'])
  expect(await band($)).toBe('engine')

  const { text } = await $.command.run({
    command: 'english',
    args: '',
    origin: COMPOSER,
    presentation: { isFullscreen: false, columns: 80 },
  })
  expect(text).toMatch(/2026-12-14 +1 +100% +0%/)
  expect(text).toMatch(/1  прогон = run/)
})

// Tab does the same through `ui.key`, which the kit cannot raise: that is checked in a session.
test('the button puts the translation in the box, and Enter sends it', async ($, on) => {
  const s = await session($, on, prompt => (prompt.startsWith('Draft') ? RUN : { hasMistake: false, corrected: '', rule: '' }))

  await type($, 'проверь почему упал прогон')
  await s.clock.advance(2000)
  const ui = await mountBand($)
  await ui.press({ key: 'insert' })
  await ui.unmount()
  expect(s.filled).toEqual(['check why the run failed'])
  expect(s.sent).toEqual([])
  expect(await band($)).toBe('engine')

  await enter($, s, 'check why the run failed')
  expect(s.sent).toEqual(['check why the run failed'])
})

test('a pause in a mostly Russian prompt shows the translation above and adds nothing to the box', async ($, on) => {
  const s = await session($, on, () => RUN)

  for (const asked of [0, 1]) {
    expect(hintsOf((await type($, RUSSIAN)).decorations)).toEqual([])
    await s.clock.advance(399)
    expect(s.asked.length).toBe(asked)
    await s.clock.advance(1001)
    expect(await band($)).toMatch(/check why the run failed/)
    expect(s.asked.length).toBe(1) // the same draft is not translated twice
  }
  expect(s.painted).toEqual([])
})

test('a pause brings the hint, and the same draft is asked about once', async ($, on) => {
  const s = await session($, on, () => RUN)

  for (const asked of [0, 1]) {
    expect(hintsOf((await type($, DRAFT)).decorations)).toEqual([])
    await s.clock.advance(399)
    expect(s.asked.length).toBe(asked)
    await s.clock.advance(1001)
    expect(hintsOf(s.painted)).toEqual([[20, ' [run]']])
    expect(s.asked.length).toBe(1)
  }
})

test('a word is translated as the whole sentence means it, and again when the sentence grows', async ($, on) => {
  const s = await session(
    $,
    on,
    prompt => ({ en: '', words: [{ ru: 'лук', en: prompt.includes('arrows') ? 'bow' : 'onion' }] }),
    { words: { лук: { en: 'onion', seen: 5 } } },
  )

  // Looked up five times as an onion: that is neither shown here nor a reason to hide the new meaning.
  await type($, 'buy a лук for my arrows')
  await s.clock.advance(900)
  expect(hintsOf(s.painted)).toEqual([])
  await s.clock.advance(1000)
  expect(hintsOf(s.painted)).toEqual([[9, ' [bow]']])

  await type($, '')
  await type($, 'buy a лук')
  await s.clock.advance(2000)
  expect(hintsOf(s.painted)).toEqual([[9, ' [o····]']])
  await type($, 'buy a лук and some arrows')
  await s.clock.advance(2000)
  expect(hintsOf(s.painted)).toEqual([[9, ' [bow]']])
})

test('from the third prompt only the first letter is left', async ($, on) => {
  const s = await session($, on, prompt => (prompt.startsWith('Draft') ? RUN : { hasMistake: false, corrected: '', rule: '' }))

  for (const hint of [' [run]', ' [run]', ' [r··]']) {
    await type($, DRAFT)
    await s.clock.advance(2000)
    expect(hintsOf(s.painted)).toEqual([[20, hint]])
    await type($, 'check why the run failed')
    await enter($, s, 'check why the run failed')
  }
})

test('replacing one word takes its hint away and keeps the other', async ($, on) => {
  const s = await session($, on, () => ({
    en: 'check the run and add a test',
    words: [{ ru: 'прогон', en: 'run' }, { ru: 'добавь', en: 'add' }],
  }))

  await type($, 'check the прогон and добавь a test')
  await s.clock.advance(2000)
  expect(hintsOf(s.painted)).toEqual([[16, ' [run]'], [27, ' [add]']])

  await type($, 'check the run and добавь a test')
  await s.clock.advance(20)
  expect(hintsOf(s.painted)).toEqual([[24, ' [add]']])
})

test('a hint stays by its word while the person types on', async ($, on) => {
  const s = await session($, on, () => ({ en: 'check the run', words: [{ ru: 'прогон', en: 'run' }] }))

  await type($, 'check the прогон')
  await s.clock.advance(2000)
  expect(hintsOf(s.painted)).toEqual([[16, ' [run]']])
  await type($, 'check the прогон and')
  await s.clock.advance(20)
  expect(hintsOf(s.painted)).toEqual([[16, ' [run]']])

  await type($, '')
  await s.clock.advance(20)
  expect(s.painted).toEqual([])
})

test('a hinted prompt is put in English whole by the button, which does not give the words away', async ($, on) => {
  const s = await session($, on, translating('look into why it failed', [{ ru: 'прогон', en: 'run' }]))

  await type($, DRAFT)
  await s.clock.advance(2000)
  expect(hintsOf(s.painted)).toEqual([[20, ' [run]']])
  expect(await band($)).toMatch(/the whole prompt in English/)
  expect(await band($)).not.toMatch(/look into/)
  expect(await pressInsert($)).toBe(true)
  expect(s.filled).toEqual(['look into why it failed'])
  expect(await band($)).toBe('engine')

  await enter($, s, 'look into why it failed')
  expect(s.sent).toEqual(['look into why it failed'])
  expect(await report($)).toMatch(/2026-12-14 +1 +100% +0%/)
})

test('the button of a hinted prompt leaves once its last Russian word is typed in English', async ($, on) => {
  const s = await session($, on, () => RUN)

  await type($, DRAFT)
  await s.clock.advance(2000)
  await type($, 'check why the run')
  expect(await band($)).toBe('engine')
})

test('the translation above gives way to hints once the prompt is mostly English', async ($, on) => {
  const s = await session($, on, () => RUN)

  await type($, 'check упавший прогон')
  await s.clock.advance(2000)
  expect(await band($)).toMatch(/check why the run failed/)
  await type($, DRAFT)
  await s.clock.advance(2000)
  expect(hintsOf(s.painted)).toEqual([[20, ' [run]']])
  expect(await band($)).not.toMatch(/check why the run failed/)
})

test('a translation that comes after the draft changed is not shown', async ($, on) => {
  const s = await session($, on, () => RUN)

  await type($, RUSSIAN)
  await s.clock.advance(500)
  await type($, 'check why')
  await s.clock.advance(2000)
  expect(s.asked.length).toBe(1)
  expect(await band($)).toBe('engine')
})

test('a hint that comes after the draft changed is not painted', async ($, on) => {
  const s = await session($, on, () => RUN)

  await type($, DRAFT)
  await s.clock.advance(500)
  s.box = 'check why'
  await s.clock.advance(1000)
  expect(s.asked.length).toBe(1)
  expect(s.painted).toEqual([])
})

test('a translation that comes after the prompt was sent is not shown', async ($, on) => {
  const s = await session($, on, () => RUN)

  await type($, 'что здесь')
  await s.clock.advance(500)
  await enter($, s, 'что здесь')
  await s.clock.advance(2000)
  expect(s.sent).toEqual(['что здесь'])
  expect(await band($)).toBe('engine')
})

test('the translation leaves once as much English is typed, so Tab cannot undo what follows', async ($, on) => {
  const s = await session($, on, prompt => (prompt.startsWith('Draft') ? RUN : { hasMistake: false, corrected: '', rule: '' }))

  await type($, RUSSIAN)
  await s.clock.advance(2000)
  await type($, 'check why the run')
  expect(await band($)).toMatch(/check why the run failed/)
  await type($, 'check why the run failed and fix it')
  expect(await band($)).toBe('engine')

  await enter($, s, 'check why the run failed and fix it')
  const { text } = await $.command.run({
    command: 'english',
    args: '',
    origin: COMPOSER,
    presentation: { isFullscreen: false, columns: 80 },
  })
  expect(text).toMatch(/2026-12-14 +1 +100% +0%/)
})

test('prompts nobody typed and commands pass untouched', async ($, on) => {
  const s = await session($, on, () => RUN)

  await enter($, s, 'сделай отчёт', { origin: { kind: 'sdk' } })
  await enter($, s, 'сделай отчёт', { origin: { kind: 'task-notification' } })
  expect(s.sent).toEqual(['сделай отчёт', 'сделай отчёт'])
  expect(s.asked).toEqual([])
})

test('/english reports the share by week, the words and the corrections', async ($, on) => {
  await session($, on, () => undefined, {
    days: {
      '2026-12-07': { own: 1, helped: 1, ru: 2 },
      '2026-12-13': { own: 1, helped: 0, ru: 5 },
      '2026-12-14': { own: 3, helped: 0, ru: 1 },
    },
    words: { прогон: { en: 'run', seen: 4 }, цвет: { en: 'colour', seen: 0 } },
    fixes: [{ corrected: 'merge the linter', rule: 'нужен артикль the' }],
    checks: {
      days: {
        '2026-11-01': { checked: 9, mistakes: { spelling: 9 } }, // more than four weeks ago
        '2026-12-07': { checked: 1, mistakes: {} },
        '2026-12-13': { checked: 1, mistakes: { american: 1 } },
        '2026-12-14': { checked: 5, mistakes: { article: 3, preposition: 1 } },
      },
      latest: {
        article: { corrected: 'merge the linter', rule: 'нужен артикль the' },
        preposition: { corrected: 'wait for the build', rule: 'wait for' },
        american: { corrected: 'the colour', rule: 'брит. colour, амер. color' },
      },
    },
  })

  const { text } = await $.command.run({
    command: 'english',
    args: '',
    origin: COMPOSER,
    presentation: { isFullscreen: false, columns: 80 },
  })
  expect(text).toBe(
    [
      'your prompts by week',
      'Week of     Prompts  In English  On your own  With a mistake',
      '2026-12-07       10      30%            20%             50%',
      '2026-12-14        4      75%            75%             80%',
      '',
      'Your mistakes in the last 4 weeks:',
      '  3  articles            merge the linter',
      '  1  American forms      the colour',
      '  1  prepositions        wait for the build',
      '',
      'Work on articles: 3 of 5 mistakes.',
      '  the: ясно, о чём именно речь; a/an: один из многих или упомянут впервые; без артикля: мн. число и неисчисляемое, если речь о них вообще.',
      '',
      'Words you look up most:',
      '  4  прогон = run',
      '',
      'Latest corrections:',
      '  merge the linter   нужен артикль the',
    ].join('\n'),
  )
})

test('prompts are counted by day and by help', async ($, on) => {
  const s = await session($, on, prompt => (prompt.startsWith('Draft') ? RUN : { hasMistake: false, corrected: '', rule: '' }))

  await enter($, s, 'start next steps')
  await type($, 'проверь почему упал прогон')
  await s.clock.advance(2000)
  await enter($, s, 'check why the run failed')
  await enter($, s, 'статус')

  const { text } = await $.command.run({
    command: 'english',
    args: '',
    origin: COMPOSER,
    presentation: { isFullscreen: false, columns: 80 },
  })
  expect(text).toMatch(/2026-12-14 +3 +67% +33%/)
  expect(text).toMatch(/1  прогон = run/)
})

const FINE = { hasMistake: false, corrected: '', rule: '' }
const translating = (en: string, words: { ru: string; en: string }[] = []) => (prompt: string) =>
  prompt.startsWith('Draft') ? { en, words } : FINE

async function report($: Engine) {
  const { text } = await $.command.run({
    command: 'english',
    args: '',
    origin: COMPOSER,
    presentation: { isFullscreen: false, columns: 80 },
  })

  return text
}

/** Presses the button, when there is one; Tab calls the same function. */
async function pressInsert($: Engine) {
  const ui = await mountBand($)
  const isThere = (await ui.find({ key: 'insert' })) !== undefined

  if (isThere) {
    await ui.press({ key: 'insert' })
  }
  await ui.unmount()

  return isThere
}

test('the arguments of a slash command are not translated', async ($, on) => {
  const s = await session($, on, translating('which fabrics are popular'))

  await type($, '/search какие ткани сейчас популярны')
  await s.clock.advance(2000)
  expect(s.asked).toEqual([])
  expect(await band($)).toBe('engine')
})

test('a path at the start of a prompt is not a slash command', async ($, on) => {
  const s = await session($, on, translating('open /tmp/a.log and look'))

  await type($, '/tmp/a.log открой и посмотри')
  await s.clock.advance(2000)
  expect(await band($)).toMatch(/open \/tmp\/a\.log/)
})

test('a slash command puts the translation of an abandoned draft away', async ($, on) => {
  const s = await session($, on, translating('check the run'))

  await type($, 'проверь прогон')
  await s.clock.advance(2000)
  await type($, '/compact')
  expect(await band($)).toBe('engine')
  await $.command.run({
    command: 'compact',
    args: '',
    origin: COMPOSER,
    presentation: { isFullscreen: false, columns: 80 },
  })
  expect(await band($)).toBe('engine')
})

test('a pause asks again after a translation that failed', async ($, on) => {
  let tries = 0
  const s = await session($, on, () => (++tries === 1 ? undefined : { en: 'check the run', words: [] }))

  await type($, 'проверь прогон')
  await s.clock.advance(2000)
  expect(await band($)).toBe('engine')
  await type($, 'проверь прогон')
  await s.clock.advance(2000)
  expect(await band($)).toMatch(/check the run/)
})

test('the words of a prompt sent in Russian do not count as looked up', async ($, on) => {
  const s = await session($, on, () => RUN)

  await type($, 'проверь почему упал прогон')
  await s.clock.advance(2000)
  expect(await band($)).toMatch(/check why the run failed/)
  await enter($, s, 'проверь почему упал прогон')
  expect(s.sent).toEqual(['проверь почему упал прогон'])
  expect(await report($)).toMatch(/2026-12-14 +1 +0% +0%/)
  expect(await report($)).not.toMatch(/прогон/)
})

test('a Russian file name does not make a prompt Russian', async ($, on) => {
  const s = await session($, on, translating('open ~/Desktop/отчёт.xlsx and fix the totals'))

  await enter($, s, 'open ~/Desktop/отчёт.xlsx and fix the totals')
  expect(s.asked).toEqual(['Prompt:\nopen ~/Desktop/отчёт.xlsx and fix the totals'])
})

test('Russian that the translation keeps does not make a prompt Russian', async ($, on) => {
  const s = await session($, on, translating('rename the category Платья to Dresses'))

  await type($, 'переименуй категорию Платья в Dresses')
  await s.clock.advance(2000)
  await enter($, s, 'rename the category Платья to Dresses')
  expect(await report($)).toMatch(/2026-12-14 +1 +100% +0%/)

  await type($, 'rename the category Платья to Dresses')
  await s.clock.advance(2000)
  expect(await band($)).toBe('engine')
  await enter($, s, 'rename the category Платья to Dresses')
  expect(await report($)).toMatch(/2026-12-14 +2 +100% +50%/)
})

test('a translation older than the Russian in the box is not inserted', async ($, on) => {
  let tries = 0
  const s = await session($, on, () => (++tries === 1 ? { en: 'check the run', words: [] } : undefined))

  await type($, 'проверь прогон')
  await s.clock.advance(2000)
  await type($, 'проверь прогон и почини тесты')
  await pressInsert($)
  expect(s.filled).toEqual([])
  await s.clock.advance(2000) // the new translation fails: the old one must not stay
  expect(await band($)).toBe('engine')
})

test('a prompt with an image or a paste is translated but never replaced', async ($, on) => {
  const s = await session($, on, translating('look at this picture'))

  for (const chip of ['[Image #1]', '[Pasted text #2 +40 lines]']) {
    await type($, `посмотри на это ${chip}`)
    await s.clock.advance(2000)
    expect(await band($)).toMatch(/look at this picture/)
    expect(await pressInsert($)).toBe(false)
  }
  expect(s.filled).toEqual([])
})

test('Russian names in other quotes do not make a prompt Russian, apostrophes are no quotes', async ($, on) => {
  const s = await session($, on, translating("don't touch the run, it's fine"))

  await enter($, s, "rename 'Платья' to 'Dresses' and „Юбки“ to ‘Skirts’")
  expect(s.asked).toEqual(["Prompt:\nrename 'Платья' to 'Dresses' and „Юбки“ to ‘Skirts’"])
  await type($, "don't touch the прогон, it's fine")
  await s.clock.advance(2000)
  expect(s.asked.at(-1)).toMatch(/^Draft[\s\S]*Fragments: \["прогон"\]/)
})

test('a draft cleared or stashed is not translated', async ($, on) => {
  const s = await session($, on, translating('check the run'))
  const clear = () =>
    ($.prompt as unknown as Editor).change({ text: '', cursor: 0, origin: { kind: 'clear' } })

  await type($, 'проверь прогон')
  await s.clock.advance(100)
  await clear()
  await s.clock.advance(2000)
  expect(s.asked).toEqual([])

  await type($, 'проверь прогон')
  await s.clock.advance(500)
  await clear()
  await s.clock.advance(2000)
  expect(await band($)).toBe('engine')
})

test('a draft deleted just as the pause ends is not translated', async ($, on) => {
  const s = await session($, on, translating('check the run'))
  s.readMs = 50

  await type($, 'проверь прогон')
  await s.clock.advance(420)
  await type($, '')
  await s.clock.advance(3000)
  expect(s.asked).toEqual([])
  expect(await band($)).toBe('engine')
})

test('a word keeps its count when it is translated in other words', async ($, on) => {
  const s = await session($, on, translating('add in a test', [{ ru: 'добавь', en: 'add in' }]), {
    words: { добавь: { en: 'add', seen: 9 } },
  })

  await type($, 'please добавь a test')
  await s.clock.advance(2000)
  expect(hintsOf(s.painted)).toEqual([[13, ' [add in]']]) // a new meaning is shown whole
  await enter($, s, 'please add in a test')
  expect(await report($)).toMatch(/10  добавь = add in/)
})

test('a phrase typed with a pause in it counts as one', async ($, on) => {
  const s = await session($, on, prompt =>
    prompt.startsWith('Draft')
      ? {
          en: '',
          words: prompt.includes('кнопка') ? [{ ru: 'красная кнопка', en: 'red button' }] : [{ ru: 'красная', en: 'red' }],
        }
      : FINE,
  )

  await type($, 'add a красная')
  await s.clock.advance(2000)
  await type($, 'add a красная кнопка')
  await s.clock.advance(2000)
  await enter($, s, 'add a red button')
  expect(await report($)).toMatch(/красная кнопка = red button/)
  expect(await report($)).not.toMatch(/красная = red/)
})

test('a prompt of one\'s own after an abandoned Russian draft counts as one\'s own', async ($, on) => {
  const s = await session($, on, translating('check the run'))

  await type($, 'проверь прогон')
  await s.clock.advance(2000)
  await type($, '')
  await enter($, s, 'start with the next feature please')
  expect(await report($)).toMatch(/2026-12-14 +1 +100% +100%/)
})

test('statistics that cannot be saved do not change what is sent', async ($, on) => {
  const s = await session($, on, translating('check the run'))

  s.isStoreLocked = true
  await enter($, s, 'проверь прогон')
  await enter($, s, 'merge it')
  expect(s.sent).toEqual(['проверь прогон', 'merge it'])
})

test('a path does not make a Russian prompt English', async ($, on) => {
  const s = await session($, on, translating('look at src/components/Button.tsx and fix it'))

  await type($, 'посмотри файл src/components/Button.tsx и исправь')
  await s.clock.advance(2000)
  expect(await band($)).toMatch(/look at src/)
  expect(s.painted).toEqual([])
})

const WRONG = { hasMistake: true, corrected: 'merge the linter now', rule: 'нужен артикль the', kind: 'article' }

test('mistakes are counted by kind, and three of a kind bring advice', async ($, on) => {
  const s = await session($, on, prompt => (prompt.includes('linter') ? WRONG : { ...FINE, kind: 'none' }))

  await enter($, s, 'start next steps')
  await enter($, s, 'merge linter now')
  await enter($, s, 'merge linter now')
  expect(await report($)).toMatch(/2026-12-14 +3 +100% +100% +67%/)
  expect(await report($)).toMatch(/2 {2}articles +merge the linter now/)
  expect(await report($)).toMatch(/Too few mistakes/)

  await enter($, s, 'merge linter now')
  expect(await report($)).toMatch(/Work on articles: 3 of 3 mistakes\.\n {2}the: /)
})

test('the mistakes of a translation do not count as the person\'s', async ($, on) => {
  const s = await session($, on, prompt => (prompt.startsWith('Draft') ? { en: 'merge linter now', words: [] } : WRONG))

  await type($, 'влей линтер сейчас')
  await s.clock.advance(2000)
  await pressInsert($)
  await enter($, s, 'merge linter now')
  expect(await band($)).toMatch(/merge the linter now/) // shown all the same
  expect(await report($)).not.toMatch(/articles/)
})

test('a correction that changes nothing is neither shown nor counted', async ($, on) => {
  const s = await session($, on, () => ({ ...WRONG, corrected: 'Analyse the log.', kind: 'american' }))

  await enter($, s, 'open the page. analyse the log')
  expect(await band($)).toBe('engine')
  expect(await report($)).toMatch(/2026-12-14 +1 +100% +100% +0%/)
  expect(await report($)).not.toMatch(/American|Latest corrections/)
})

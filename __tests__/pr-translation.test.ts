jest.mock(
  '@actions/core',
  () => ({
    getInput: jest.fn(),
    info: jest.fn(),
    warning: jest.fn(),
    setFailed: jest.fn()
  }),
  {virtual: true}
)
jest.mock('@actions/github', () => ({context: {}, getOctokit: jest.fn()}), {
  virtual: true
})
jest.mock(
  'google-translate-api-x',
  () => Object.assign(jest.fn(), {getCode: (code: string) => code}),
  {virtual: true}
)
jest.mock('franc-min', () => jest.fn(() => 'cmn'), {virtual: true})
import * as core from '@actions/core'
import * as github from '@actions/github'
import {run} from '../src/main'

const translate = jest.requireMock('google-translate-api-x') as jest.Mock
const bot = {login: 'github-actions[bot]'}
const marker =
  '<!-- issues-translate-action:pr:7:' + 'a'.repeat(64) + ' -->\nold'
const previous = {id: 11, user: bot, body: marker}

function setup(
  eventName = 'pull_request_target',
  action = 'opened',
  inputs: Record<string, string> = {}
) {
  const values: Record<string, string> = {'github-token': 'test', ...inputs}
  ;(core.getInput as jest.Mock).mockImplementation(key => values[key] ?? '')
  Object.assign(github.context, {
    eventName,
    repo: {owner: 'org', repo: 'repo'},
    payload: {action, pull_request: {number: 7}, review: {id: 42}}
  })
  const source = {
    id: 42,
    number: 7,
    user: {login: 'alice', type: 'User'},
    body: '修改说明',
    html_url: 'https://github.com/org/repo/pull/7',
    pull_request_url: 'https://api.github.com/repos/org/repo/pulls/7',
    state: 'APPROVED',
    submitted_at: '2026-01-01T00:00:00Z'
  }
  const get = jest.fn(async () => ({data: {...source}}))
  const getReview = jest.fn(async () => ({data: {...source}}))
  const issues = {
    listComments: jest.fn(),
    createComment: jest.fn(),
    updateComment: jest.fn(),
    deleteComment: jest.fn()
  }
  const iterator = jest.fn(() => [{data: [] as typeof previous[]}])
  ;(github.getOctokit as jest.Mock).mockReturnValue({
    rest: {pulls: {get, getReview}, issues},
    paginate: {iterator}
  })
  translate.mockImplementation(async (texts: string[]) =>
    texts.map(text => ({text: 'EN ' + text}))
  )
  return {source, get, getReview, iterator, ...issues}
}

test('publishes only visible translated prose with intact Markdown and neutralized mentions', async () => {
  const {source, createComment} = setup()
  source.body =
    '<!-- hidden -->\n**正文**<!-- hidden\n\nmore --> [文档](https://example.com) `code` @codex #123\n\n~~~js\nsecret\n~~~\n\n[说明][]\n\n[说明]: https://example.com'
  await run()
  expect(translate.mock.calls[0][0]).toEqual(['正文', '文档'])
  const {body} = createComment.mock.calls[0][0]
  expect(body).toContain(
    '**EN 正文** [EN 文档](https://example.com) `code` @\u200bcodex #123'
  )
  expect(body).toContain('~~~js\nsecret\n~~~')
  expect(body).toContain('[说明][]\n\n[说明]: https://example.com')
  expect(body).not.toContain('hidden')
  expect(body).toContain(source.html_url)
  expect(body).toContain('alice')
})

test('wraps a short description and its nested Markdown in one disclosure', async () => {
  const {source, createComment} = setup()
  source.body = '<details>\n<summary>Logs</summary>\n\n正文\n\n</details>'
  await run()
  expect(
    createComment.mock.calls[0][0].body.split('\n').slice(1).join('\n')
  ).toBe(
    '<details>\n<summary>🌐 Automatically translated this pull request into English</summary>\n\n' +
      `> [PR description](${source.html_url}) by **alice**\n\n` +
      '<details>\n<summary>Logs</summary>\n\nEN 正文\n\n</details>\n\n</details>'
  )
})

test.each([1000, 1001])(
  'counts only translated review UTF-16 units at %i',
  async size => {
    const {createComment} = setup('pull_request_review', 'submitted', {
      PRIMARY_LANGUAGE: 'zh-CN',
      CUSTOM_BOT_NOTE: 'Custom note'
    })
    ;(jest.requireMock('franc-min') as jest.Mock).mockReturnValueOnce('eng')
    const text = '😀'.repeat(499) + '文'.repeat(size - 998)
    translate.mockResolvedValueOnce([{text}])
    await run()
    const {body} = createComment.mock.calls[0][0]
    expect(body).toContain(text)
    expect(body).toContain('> Custom note')
    expect(body.includes('<details>')).toBe(size > 1000)
    if (size > 1000)
      expect(body).toContain(
        '<summary>🌐 此审查总评已自动翻译为中文</summary>\n\n> Custom note'
      )
  }
)

test('ignores title-only edits and empty templates', async () => {
  const {get, source, createComment} = setup('pull_request', 'edited')
  await run()
  expect(get).not.toHaveBeenCalled()
  github.context.payload.changes = {body: {from: 'old'}}
  source.body = '## Summary\n<!-- guidance -->\n- [ ] Confirm'
  await run()
  expect(get).toHaveBeenCalled()
  expect(translate).not.toHaveBeenCalled()
  expect(createComment).not.toHaveBeenCalled()
})

test('uses the same submitted review identity across direct and workflow runs', async () => {
  const direct = setup('pull_request_review', 'submitted')
  await run()
  const {body} = direct.createComment.mock.calls[0][0]
  expect(body).toContain('Review · APPROVED')
  const retry = setup('workflow_run', 'completed', {
    REVIEW_ID: '42',
    REVIEW_PULL_NUMBER: '7'
  })
  retry.iterator.mockReturnValue([{data: []}, {data: [{...previous, body}]}])
  await run()
  expect(retry.getReview).toHaveBeenCalledWith({
    owner: 'org',
    repo: 'repo',
    pull_number: 7,
    review_id: 42
  })
  expect(translate).toHaveBeenCalledTimes(1)
  expect(retry.createComment).not.toHaveBeenCalled()
  expect(core.setFailed).not.toHaveBeenCalled()
})

test('rejects mixed IDs, pending reviews and mismatched PRs before translation', async () => {
  setup('workflow_run', 'completed', {
    REVIEW_ID: '42',
    REVIEW_COMMENT_ID: '22',
    REVIEW_PULL_NUMBER: '7'
  })
  await run()
  expect(github.getOctokit).not.toHaveBeenCalled()
  const {source} = setup('pull_request_review', 'edited')
  source.submitted_at = ''
  await run()
  source.submitted_at = '2026-01-01'
  source.pull_request_url = 'https://api.github.com/repos/org/other/pulls/7'
  await run()
  expect(core.setFailed).toHaveBeenCalledTimes(3)
  expect(translate).not.toHaveBeenCalled()
})

test('skips bot authors by default with an explicit opt-out', async () => {
  for (const value of ['', 'false']) {
    const {source} = setup('pull_request', 'opened', {SKIP_BOT_AUTHORS: value})
    source.user.type = 'Bot'
    await run()
    expect(translate).toHaveBeenCalledTimes(value ? 1 : 0)
  }
})

test('updates the bot reply and removes only that reply after clearing', async () => {
  const {iterator, source, updateComment, deleteComment} = setup(
    'pull_request',
    'edited'
  )
  github.context.payload.changes = {body: {from: 'old'}}
  iterator.mockReturnValue([
    {data: [{...previous, id: 3, user: {login: 'eve'}}, previous]}
  ])
  await run()
  expect(updateComment).toHaveBeenCalledWith(
    expect.objectContaining({
      comment_id: 11,
      body: expect.stringContaining('EN 修改说明')
    })
  )
  source.body = ''
  await run()
  expect(deleteComment).toHaveBeenCalledTimes(1)
  expect(deleteComment).toHaveBeenCalledWith(
    expect.objectContaining({comment_id: 11})
  )
})

test('recovers incomplete batches in order and publishes only the complete reply', async () => {
  const {source, createComment} = setup()
  source.body = '开始 `code` 结束'
  const sparse = new Array(2)
  sparse[1] = {text: 'discard'}
  translate
    .mockResolvedValueOnce([{text: 'discard'}])
    .mockResolvedValueOnce(sparse)
    .mockResolvedValueOnce({text: 'Start'})
    .mockResolvedValueOnce({text: 'End'})
  await run()
  const parts = ['开始', '结束']
  const batch = {to: 'en', forceBatch: true, rejectOnPartialFail: true}
  const single = {to: 'en', forceBatch: false, fallbackBatch: false}
  expect(translate.mock.calls).toEqual([
    [parts, batch],
    [parts, batch],
    ['开始', single],
    ['结束', single]
  ])
  expect(createComment).toHaveBeenCalledTimes(1)
  expect(createComment.mock.calls[0][0].body).toContain('Start `code` End')
})

test('keeps the previous reply on late batch failure or a concurrent edit', async () => {
  const {iterator, source, updateComment, deleteComment} = setup()
  iterator.mockReturnValue([{data: [previous]}])
  source.body = '文'.repeat(5001)
  translate
    .mockResolvedValueOnce([{text: 'first'}])
    .mockRejectedValue(new Error('failed'))
  await run()
  expect(core.setFailed).toHaveBeenCalledWith(
    'Single translation failed (1/1): failed'
  )
  source.body = '之前'
  translate.mockImplementationOnce(async () => {
    source.body = '之后'
    return [{text: 'before'}]
  })
  await run()
  expect(updateComment).not.toHaveBeenCalled()
  expect(deleteComment).not.toHaveBeenCalled()
})

test('concurrent creators retain the oldest reply and fold long translations', async () => {
  const {source, iterator, createComment, deleteComment} = setup()
  source.body = '文'.repeat(1001)
  iterator.mockImplementation(() => {
    const body = createComment.mock.calls[0]?.[0].body
    return [
      {
        data: body
          ? [
              {...previous, body, id: 12},
              {...previous, body}
            ]
          : []
      }
    ]
  })
  await run()
  expect(createComment.mock.calls[0][0].body).toContain('<details>')
  expect(deleteComment).toHaveBeenCalledWith(
    expect.objectContaining({comment_id: 12})
  )
})

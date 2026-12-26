jest.mock(
  '@actions/core',
  () => ({
    info: jest.fn(),
    warning: jest.fn(),
    error: jest.fn(),
    setFailed: jest.fn(),
    setOutput: jest.fn(),
    getInput: jest.fn(() => '')
  }),
  {virtual: true}
)

jest.mock(
  '@actions/github',
  () => ({
    context: {},
    getOctokit: jest.fn()
  }),
  {virtual: true}
)

jest.mock(
  'google-translate-api-x',
  () => {
    const translate = jest.fn() as jest.Mock & {getCode: jest.Mock}
    translate.getCode = jest.fn((input: string) => {
      const languageCodes: Record<string, string> = {
        en: 'en',
        'zh-CN': 'zh-CN',
        'zh-TW': 'zh-TW',
        ja: 'ja',
        ko: 'ko',
        ceb: 'ceb',
        auto: 'auto'
      }
      return languageCodes[input] ?? null
    })
    return translate
  },
  {virtual: true}
)
jest.mock('franc-min', () => jest.fn(() => 'cmn'), {virtual: true})

import * as core from '@actions/core'
import * as github from '@actions/github'
import franc from 'franc-min'
import {
  buildTranslateBody,
  formatTranslationError,
  getLanguageConfig,
  getLanguageDetectionText,
  getTranslationTarget,
  isInputEnabled,
  isEnglishText,
  neutralizeCodexMentions,
  run,
  shouldHandleEvent,
  translateIssueOrigin
} from '../src/main'

describe('issues translate action helpers', () => {
  const mockedFranc = franc as jest.MockedFunction<typeof franc>
  const mockedTranslate = jest.requireMock(
    'google-translate-api-x'
  ) as jest.Mock & {getCode: jest.Mock}
  const mockedGetCode = mockedTranslate.getCode
  const mockedCore = core as jest.Mocked<typeof core>
  const mockedGithub = github as jest.Mocked<typeof github>

  beforeEach(() => {
    mockedFranc.mockReset()
    mockedFranc.mockReturnValue('cmn')
    mockedTranslate.mockReset()
    mockedGetCode.mockReset()
    mockedGetCode.mockImplementation((input: string) => {
      const languageCodes: Record<string, string> = {
        en: 'en',
        'zh-CN': 'zh-CN',
        'zh-TW': 'zh-TW',
        ja: 'ja',
        ko: 'ko',
        ceb: 'ceb',
        auto: 'auto'
      }
      return languageCodes[input] ?? null
    })
    mockedCore.getInput.mockReset()
    mockedCore.getInput.mockReturnValue('')
    mockedCore.info.mockReset()
    mockedCore.warning.mockReset()
    mockedCore.setFailed.mockReset()
    mockedCore.setOutput.mockReset()
    mockedGithub.getOctokit.mockReset()
    Object.assign(mockedGithub.context, {eventName: '', payload: {}, repo: {}})
  })

  test('handles created pull request review comments', () => {
    expect(shouldHandleEvent('issue_comment', 'created')).toBe(true)
    expect(shouldHandleEvent('issues', 'opened')).toBe(true)
    expect(shouldHandleEvent('pull_request_review_comment', 'created')).toBe(
      true
    )
    expect(shouldHandleEvent('issue_comment', 'edited')).toBe(true)
    expect(shouldHandleEvent('pull_request_review_comment', 'edited')).toBe(
      true
    )
    expect(shouldHandleEvent('pull_request', 'opened')).toBe(true)
  })

  describe('explicit review comment translation', () => {
    function setUpReviewComment(
      inputs: Record<string, string> = {},
      pullNumber = 7
    ) {
      Object.assign(mockedGithub.context, {
        eventName: 'workflow_run',
        payload: {action: 'completed'},
        repo: {owner: 'owner', repo: 'repo'}
      })
      const inputValues: Record<string, string> = {
        REVIEW_COMMENT_ID: '99',
        REVIEW_PULL_NUMBER: '7',
        'github-token': 'test-token',
        ...inputs
      }
      mockedCore.getInput.mockImplementation(name => inputValues[name] ?? '')
      const getReviewComment = jest.fn().mockResolvedValue({
        data: {
          id: 99,
          in_reply_to_id: 42,
          body: '请检查这个改动。',
          user: {login: 'contributor'},
          pull_request_url: `https://api.github.com/repos/owner/repo/pulls/${pullNumber}`
        }
      })
      const listReviewComments = jest.fn()
      const iterator = jest.fn().mockReturnValue([{data: []}])
      const updateReviewComment = jest.fn()
      const request = jest.fn().mockResolvedValue({})
      mockedGithub.getOctokit.mockReturnValue(({
        request,
        rest: {
          pulls: {getReviewComment, listReviewComments, updateReviewComment}
        },
        paginate: {iterator}
      } as unknown) as ReturnType<typeof github.getOctokit>)
      mockedTranslate.mockResolvedValue({text: 'Please check this change.'})
      return {getReviewComment, iterator, request, updateReviewComment}
    }

    test('fetches the original reply and posts the translation under the thread root', async () => {
      const {getReviewComment, request} = setUpReviewComment()

      await run()

      expect(getReviewComment).toHaveBeenCalledWith({
        owner: 'owner',
        repo: 'repo',
        comment_id: 99
      })
      expect(mockedTranslate).toHaveBeenCalledWith(
        '请检查这个改动。',
        expect.objectContaining({to: 'en'})
      )
      expect(request).toHaveBeenCalledWith(
        'POST /repos/{owner}/{repo}/pulls/{pull_number}/comments/{comment_id}/replies',
        {
          owner: 'owner',
          repo: 'repo',
          pull_number: 7,
          comment_id: 42,
          body: expect.stringMatching(
            /^<!-- issues-translate-action:review-comment:99:[0-9a-f]{64} -->[\s\S]*Please check this change\./u
          )
        }
      )
      expect(mockedCore.setFailed).not.toHaveBeenCalled()
    })

    test('migrates a legacy marked reply on edit in its original thread', async () => {
      const {iterator, request, updateReviewComment} = setUpReviewComment({
        REVIEW_COMMENT_ACTION: 'edited'
      })
      iterator.mockReturnValue([
        {data: []},
        {
          data: [
            {
              id: 123,
              in_reply_to_id: 42,
              body:
                '<!-- issues-translate-action:review-comment:99 -->\nTranslated.',
              user: {login: 'github-actions[bot]'}
            }
          ]
        }
      ])

      await run()

      expect(updateReviewComment).toHaveBeenCalledWith(
        expect.objectContaining({
          comment_id: 123,
          body: expect.stringContaining('review-comment:99:')
        })
      )
      expect(request).not.toHaveBeenCalled()
      expect(mockedCore.setFailed).not.toHaveBeenCalled()
    })

    test('shares the marked thread reply between direct edits and ID reruns', async () => {
      const {iterator, request, updateReviewComment} = setUpReviewComment({
        REVIEW_COMMENT_ID: '',
        REVIEW_PULL_NUMBER: ''
      })
      Object.assign(github.context, {
        eventName: 'pull_request_review_comment',
        payload: {
          action: 'edited',
          comment: {id: 99},
          pull_request: {number: 7}
        }
      })
      const reply = {
        id: 123,
        in_reply_to_id: 42,
        user: {login: 'github-actions[bot]'},
        body:
          '<!-- issues-translate-action:review-comment:99:' +
          '0'.repeat(64) +
          ' -->\nold'
      }
      iterator.mockReturnValue([
        {data: [{...reply, id: 101, in_reply_to_id: 5}, reply]}
      ])
      await run()
      expect(updateReviewComment).toHaveBeenCalledWith(
        expect.objectContaining({comment_id: 123})
      )
      expect(request).not.toHaveBeenCalled()
      const retry = setUpReviewComment({REVIEW_COMMENT_ACTION: 'edited'})
      retry.iterator.mockReturnValue([
        {data: [{...reply, body: updateReviewComment.mock.calls[0][0].body}]}
      ])
      await run()
      expect(retry.updateReviewComment).not.toHaveBeenCalled()
      expect(retry.request).not.toHaveBeenCalled()
      expect(mockedCore.setFailed).not.toHaveBeenCalled()
    })

    test('rejects an ID pair that names the wrong pull request', async () => {
      const {request} = setUpReviewComment({}, 8)

      await run()

      expect(mockedCore.setFailed).toHaveBeenCalledWith(
        expect.stringContaining('does not belong to REVIEW_PULL_NUMBER')
      )
      expect(mockedTranslate).not.toHaveBeenCalled()
      expect(request).not.toHaveBeenCalled()
    })

    test('rejects a missing pull number before calling GitHub', async () => {
      setUpReviewComment({REVIEW_PULL_NUMBER: ''})

      await run()

      expect(mockedCore.setFailed).toHaveBeenCalledWith(
        expect.stringContaining('must both be positive integer IDs')
      )
      expect(mockedGithub.getOctokit).not.toHaveBeenCalled()
    })
  })

  test('builds a translated issue comment with title when title is not modified', () => {
    const comment = buildTranslateBody(
      'Please check this change.',
      'Fix build failure',
      true,
      true,
      false,
      'Bot note'
    )

    expect(comment).toContain('**Title:** Fix build failure')
    expect(comment).toContain('Please check this change.')
  })

  test('builds a title-only translation comment when there is no body', () => {
    const comment = buildTranslateBody(
      null,
      'Fix build failure',
      false,
      true,
      false,
      'Bot note'
    )

    expect(comment).toContain('**Title:** Fix build failure')
    expect(comment).not.toContain('null')
  })

  test('builds a comment-only translation when title handling is not needed', () => {
    const comment = buildTranslateBody(
      'Please add a test.',
      null,
      true,
      false,
      false,
      'Bot note'
    )

    expect(comment).toContain('Please add a test.')
    expect(comment).not.toContain('**Title:**')
  })

  test('omits title from comment body when title is modified directly', () => {
    const comment = buildTranslateBody(
      'Please check this change.',
      'Fix build failure',
      true,
      true,
      true,
      'Bot note'
    )

    expect(comment).toContain('Please check this change.')
    expect(comment).not.toContain('**Title:**')
  })

  test('returns null when nothing should be posted', () => {
    expect(
      buildTranslateBody(null, null, false, false, false, 'Bot note')
    ).toBeNull()
  })

  test('neutralizes standalone Codex mentions without changing their visible text', () => {
    expect(
      neutralizeCodexMentions(
        '请运行 @codex review，然后执行 @CODEX security review。'
      )
    ).toBe(
      '请运行 @\u200Bcodex review，然后执行 @\u200BCODEX security review。'
    )
  })

  test('preserves email addresses, longer logins, and other mentions', () => {
    const body =
      'Contact maintainer@codex.example, @codex-helper, @codex123, @codex_dev, and @reviewer.'

    expect(neutralizeCodexMentions(body)).toBe(body)
  })

  test('does not add another zero-width space to an already neutralized Codex mention', () => {
    const body = '@\u200Bcodex review'

    expect(neutralizeCodexMentions(neutralizeCodexMentions(body))).toBe(body)
  })

  test('parses boolean-like inputs', () => {
    expect(isInputEnabled('true')).toBe(true)
    expect(isInputEnabled('TRUE')).toBe(true)
    expect(isInputEnabled('1')).toBe(true)
    expect(isInputEnabled('yes')).toBe(true)
    expect(isInputEnabled(' no ')).toBe(false)
    expect(isInputEnabled('')).toBe(false)
  })

  test('detects english text', () => {
    mockedFranc.mockReturnValue('eng')

    expect(isEnglishText('Please review this change.')).toBe(true)
  })

  test('detects non-english text', () => {
    mockedFranc.mockReturnValue('cmn')

    expect(isEnglishText('请帮忙看一下这里')).toBe(false)
  })

  test('removes URLs before detecting the language of Chinese markdown content', () => {
    const body =
      '![中文截图](https://github.com/owner/repo/assets/12345678/abcdef)\n这是一条中文评论。'
    const detectionText = getLanguageDetectionText(body)

    expect(detectionText).toContain('中文截图')
    expect(detectionText).toContain('这是一条中文评论。')
    expect(detectionText).not.toContain('https://')

    mockedFranc.mockReturnValue('cmn')
    expect(isEnglishText(body)).toBe(false)
    expect(mockedFranc).toHaveBeenCalledWith(detectionText)
  })

  test('keeps visible English markdown text when removing its URL', () => {
    const body =
      '![screenshot](https://github.com/owner/repo/assets/12345678/abcdef)\nPlease review this change.'
    const detectionText = getLanguageDetectionText(body)

    expect(detectionText).toContain('screenshot')
    expect(detectionText).toContain('Please review this change.')
    expect(detectionText).not.toContain('https://')

    mockedFranc.mockReturnValue('eng')
    expect(isEnglishText(body)).toBe(true)
    expect(mockedFranc).toHaveBeenCalledWith(detectionText)
  })

  test('keeps Markdown labels while excluding code, destinations, and commit SHAs from detection', () => {
    const body = `请查看[发布说明](https://example.com/release)和![截图说明](https://example.com/image.png)。

内联代码：\`internalOnly()\`

\`\`\`ts
const ignoredCode = '不要用于识别'
\`\`\`

提交 6d6182d618435253a4416a6c10c9c98c2ce04365 已完成。`

    const detectionText = getLanguageDetectionText(body)

    expect(detectionText).toContain('请查看')
    expect(detectionText).toContain('发布说明')
    expect(detectionText).toContain('截图说明')
    expect(detectionText).toContain('已完成')
    expect(detectionText).not.toContain('https://')
    expect(detectionText).not.toContain('internalOnly')
    expect(detectionText).not.toContain('ignoredCode')
    expect(detectionText).not.toContain(
      '6d6182d618435253a4416a6c10c9c98c2ce04365'
    )
    expect(detectionText).not.toMatch(/\s{2,}/)
  })

  test('treats null text as already handled', () => {
    expect(isEnglishText(null)).toBe(true)
  })

  test('uses English as the default primary language and disables secondary translation by default', () => {
    expect(getLanguageConfig('', '   ')).toEqual({
      primary: {translateCode: 'en', detectionCodes: ['eng']},
      secondary: null
    })
  })

  test('routes English to the configured secondary language and other languages to the primary language', () => {
    const languageConfig = getLanguageConfig('en', 'zh-CN')

    mockedFranc.mockReturnValue('eng')
    expect(
      getTranslationTarget('Please review this change.', languageConfig)
    ).toBe('zh-CN')

    mockedFranc.mockReturnValue('cmn')
    expect(getTranslationTarget('请检查这个改动。', languageConfig)).toBe('en')
  })

  test('recognizes Chinese primary-language variants and translates English to the secondary language', () => {
    const languageConfig = getLanguageConfig('zh-CN', 'en')

    mockedFranc.mockReturnValue('cmn')
    expect(getTranslationTarget('这是一条中文评论。', languageConfig)).toBe(
      'en'
    )

    mockedFranc.mockReturnValue('eng')
    expect(
      getTranslationTarget('Please review this change.', languageConfig)
    ).toBe('zh-CN')
  })

  test('routes the affected Chinese technical comment to the secondary language even when franc reports French', () => {
    const languageConfig = getLanguageConfig('zh-CN', 'en')
    const body = `这个提交 6d6182d618435253a4416a6c10c9c98c2ce04365 将 \`changelog/<version>.md\` 设为 Release Notes 的唯一内容来源。

主要改动：

- GitHub Release 直接使用对应版本的 changelog Markdown。
- Sparkle appcast 从同一文件生成内嵌 HTML 更新日志。
- 发布流程会校验文件是否已提交。`

    mockedFranc.mockReturnValue('fra')

    expect(getTranslationTarget(body, languageConfig)).toBe('en')
    expect(mockedFranc).not.toHaveBeenCalled()
  })

  test('falls back to franc for English text containing only a small amount of Chinese', () => {
    const languageConfig = getLanguageConfig('en', 'zh-CN')
    const body =
      'Please review the release implementation carefully before merging the changelog, appcast, tests, and all related documentation. 请看'

    mockedFranc.mockReturnValue('eng')

    expect(getTranslationTarget(body, languageConfig)).toBe('zh-CN')
    expect(mockedFranc).toHaveBeenCalledWith(getLanguageDetectionText(body))
  })

  test('recognizes Japanese Kana in technical text before franc fallback', () => {
    const languageConfig = getLanguageConfig('ja', 'en')
    const body =
      'Please review the release implementation, tests, changelog, and documentation before merging. これは変更内容を確認するためのレビューコメントです。'

    mockedFranc.mockReturnValue('fra')

    expect(getTranslationTarget(body, languageConfig)).toBe('en')
    expect(mockedFranc).not.toHaveBeenCalled()
  })

  test('recognizes Korean Hangul in technical text before franc fallback', () => {
    const languageConfig = getLanguageConfig('ko', 'en')
    const body =
      'Review release notes before merging. 이 변경 사항을 검토해 주세요.'

    mockedFranc.mockReturnValue('fra')

    expect(getTranslationTarget(body, languageConfig)).toBe('en')
    expect(mockedFranc).not.toHaveBeenCalled()
  })

  test('falls back to franc for Han-only text that could be Chinese or Japanese', () => {
    const languageConfig = getLanguageConfig('ja', 'en')
    const body = '修正内容確認必要'

    mockedFranc.mockReturnValue('jpn')

    expect(getTranslationTarget(body, languageConfig)).toBe('en')
    expect(mockedFranc).toHaveBeenCalledWith(getLanguageDetectionText(body))
  })

  test('accepts Google language codes without a standard ISO mapping', () => {
    const languageConfig = getLanguageConfig('ceb', '')

    mockedFranc.mockReturnValue('ceb')
    expect(getTranslationTarget('Cebuano content.', languageConfig)).toBeNull()
  })

  test('falls back to the primary language when detection is undetermined', () => {
    mockedFranc.mockReturnValue('und')

    expect(
      getTranslationTarget('short', getLanguageConfig('en', 'zh-CN'))
    ).toBe('en')
  })

  test('rejects invalid, automatic, and identical configured target languages', () => {
    expect(() => getLanguageConfig('invalid', '')).toThrow(
      'PRIMARY_LANGUAGE is not a supported Google Translate language.'
    )
    expect(() => getLanguageConfig('auto', '')).toThrow(
      'PRIMARY_LANGUAGE cannot be auto.'
    )
    expect(() => getLanguageConfig('en', 'en')).toThrow(
      'SECONDARY_LANGUAGE must be different from PRIMARY_LANGUAGE when it is configured.'
    )
  })

  test('translates with the batch endpoint options and returns response text', async () => {
    mockedTranslate.mockResolvedValue({text: 'Please review this change.'})

    await expect(translateIssueOrigin('请检查这个改动。')).resolves.toBe(
      'Please review this change.'
    )
    expect(mockedTranslate).toHaveBeenCalledWith('请检查这个改动。', {
      to: 'en',
      forceBatch: true,
      rejectOnPartialFail: true
    })
  })

  test.each([
    [4999, [4999]],
    [5000, [5000]],
    [5001, [5000, 1]]
  ])(
    'translates %i characters within the request limit',
    async (length, sizes) => {
      mockedTranslate.mockImplementation(async (text: string) => ({
        text: text.replace(/甲/gu, 'A')
      }))

      await expect(translateIssueOrigin('甲'.repeat(length))).resolves.toBe(
        'A'.repeat(length)
      )
      expect(mockedTranslate.mock.calls.map(([text]) => text.length)).toEqual(
        sizes
      )
    }
  )

  test('prefers a paragraph boundary and restores the original Markdown spacing', async () => {
    const first = '甲'.repeat(3500)
    const second = `${'乙'.repeat(1000)}。${'丙'.repeat(1000)}。`
    const separator = '\r\n \r\n  '
    mockedTranslate
      .mockResolvedValueOnce({text: 'First paragraph.'})
      .mockResolvedValueOnce({text: 'Second paragraph.'})

    await expect(
      translateIssueOrigin(first + separator + second)
    ).resolves.toBe(`First paragraph.${separator}Second paragraph.`)
    expect(mockedTranslate.mock.calls.map(([text]) => text)).toEqual([
      first,
      second
    ])
  })

  test('splits a long paragraph at a sentence boundary and joins the translations', async () => {
    const first = `${'甲'.repeat(3100)}。`
    const second = `${'乙'.repeat(2000)}。`
    mockedTranslate
      .mockResolvedValueOnce({text: 'First sentence.'})
      .mockResolvedValueOnce({text: 'Second sentence.'})

    await expect(translateIssueOrigin(first + second)).resolves.toBe(
      'First sentence. Second sentence.'
    )
    expect(mockedTranslate.mock.calls.map(([text]) => text)).toEqual([
      first,
      second
    ])
  })

  test('keeps a supplementary character intact at a forced split', async () => {
    const first = '甲'.repeat(4999)
    const second = '😀乙'
    mockedTranslate.mockImplementation(async (text: string) => ({text}))

    await expect(translateIssueOrigin(first + second)).resolves.toBe('')
    expect(mockedTranslate.mock.calls.map(([text]) => text)).toEqual([
      first,
      second
    ])
  })

  test('rejects an empty translation for a nonempty segment', async () => {
    mockedTranslate
      .mockResolvedValueOnce({text: 'First segment.'})
      .mockResolvedValue({text: ' '})

    await expect(translateIssueOrigin('甲'.repeat(5001))).rejects.toThrow(
      'empty result for a text segment'
    )
  })

  test('translates to an explicitly selected target language', async () => {
    mockedTranslate.mockResolvedValue({text: '请检查这个改动。'})

    await expect(
      translateIssueOrigin('Please review this change.', 'zh-CN')
    ).resolves.toBe('请检查这个改动。')
    expect(mockedTranslate).toHaveBeenCalledWith('Please review this change.', {
      to: 'zh-CN',
      forceBatch: true,
      rejectOnPartialFail: true
    })
  })

  test('returns an empty string when translation equals the original text', async () => {
    mockedTranslate.mockResolvedValue({text: 'Already English.'})

    await expect(translateIssueOrigin('Already English.')).resolves.toBe('')
  })

  test('returns an empty string when translation changes only line endings and Unicode normalization', async () => {
    mockedTranslate.mockResolvedValue({text: 'Café\n第二行'})

    await expect(translateIssueOrigin('Cafe\u0301\r\n第二行')).resolves.toBe('')
  })

  test('preserves a translation that removes a Markdown hard line break', async () => {
    mockedTranslate.mockResolvedValue({text: '第一行\n第二行'})

    await expect(translateIssueOrigin('第一行  \r\n第二行')).resolves.toBe(
      '第一行\n第二行'
    )
  })

  test('retries a partial translation once and stops on success', async () => {
    mockedTranslate
      .mockRejectedValueOnce(new Error('Partial Translation Request Fail'))
      .mockResolvedValueOnce({text: 'Please check.'})
    await expect(translateIssueOrigin('请检查。')).resolves.toBe(
      'Please check.'
    )
    expect(mockedTranslate).toHaveBeenCalledTimes(2)
    expect(mockedTranslate.mock.calls[1]).toEqual(mockedTranslate.mock.calls[0])
  })

  test('does not retry a bad request', async () => {
    const error = Object.assign(new Error('Bad Request'), {
      cause: {response: {status: 400}}
    })
    mockedTranslate.mockRejectedValue(error)
    await expect(translateIssueOrigin('请检查这个改动。')).rejects.toBe(error)
    expect(mockedTranslate).toHaveBeenCalledTimes(1)
  })

  test('includes the nested HTTP status in a translation error', () => {
    const error = Object.assign(new Error('Too Many Requests'), {
      cause: {response: {status: 429}}
    })

    expect(formatTranslationError(error)).toBe('status=429: Too Many Requests')
  })

  function issueClient(createComment: jest.Mock, update = jest.fn()) {
    const issues = {
      createComment,
      update,
      updateComment: jest.fn(),
      deleteComment: jest.fn(),
      get: jest.fn(async () => ({data: github.context.payload.issue})),
      getComment: jest.fn().mockImplementation(async () => ({
        data: {
          ...github.context.payload.comment,
          issue_url: `https://api.github.com/repos/owner/repo/issues/${github.context.payload.issue?.number}`
        }
      }))
    }
    return {
      rest: {issues},
      paginate: {iterator: jest.fn().mockReturnValue([{data: []}])}
    }
  }

  describe('editing translations', () => {
    const previous = {
      id: 101,
      user: {login: 'github-actions[bot]'},
      body:
        '<!-- issues-translate-action:issue-comment:99:' +
        '0'.repeat(64) +
        ' -->\nold'
    }
    function setup() {
      mockedCore.getInput.mockImplementation(name =>
        name === 'github-token' ? 'token' : ''
      )
      const comment = {
        id: 99,
        created_at: '2026-01-02T00:00:00Z',
        body: '最新正文',
        user: {login: 'easydict-bot', type: 'Bot'}
      }
      Object.assign(github.context, {
        repo: {owner: 'owner', repo: 'repo'},
        eventName: 'issue_comment',
        payload: {action: 'edited', issue: {number: 7}, comment}
      })
      const client = issueClient(jest.fn())
      mockedGithub.getOctokit.mockReturnValue(
        (client as unknown) as ReturnType<typeof github.getOctokit>
      )
      const {iterator} = client.paginate
      iterator.mockReturnValue([{data: [previous]}])
      mockedTranslate.mockResolvedValue({text: 'Latest text'})
      return {...client.rest.issues, iterator, comment}
    }
    test('updates the marked translation of another bot once using the latest source', async () => {
      const {getComment, iterator, updateComment, createComment} = setup()
      getComment.mockResolvedValue({
        data: {
          id: 99,
          body: '更新后的内容',
          user: {login: 'easydict-bot'},
          issue_url: 'https://api.github.com/repos/owner/repo/issues/7'
        }
      })
      await run()
      expect(mockedTranslate).toHaveBeenCalledWith(
        '更新后的内容',
        expect.anything()
      )
      const {body, comment_id} = updateComment.mock.calls[0][0]
      expect(comment_id).toBe(101)
      expect(body).toContain('Latest text')
      iterator.mockReturnValue([{data: [{...previous, body}]}])
      await run()
      expect(mockedTranslate).toHaveBeenCalledTimes(1)
      expect(updateComment).toHaveBeenCalledTimes(1)
      expect(createComment).not.toHaveBeenCalled()
      expect(mockedCore.setFailed).not.toHaveBeenCalled()
    })
    test('ignores unmarked, unrelated and forged translations on edit', async () => {
      const {iterator, createComment, updateComment, deleteComment} = setup()
      iterator.mockReturnValue([
        {
          data: [
            {...previous, user: {login: 'alice'}},
            {...previous, body: 'old'},
            {...previous, body: previous.body.replace(':99:', ':2:')}
          ]
        }
      ])
      await run()
      expect(mockedTranslate).not.toHaveBeenCalled()
      expect(createComment).not.toHaveBeenCalled()
      expect(updateComment).not.toHaveBeenCalled()
      expect(deleteComment).not.toHaveBeenCalled()
      expect(mockedCore.setFailed).not.toHaveBeenCalled()
    })
    test('retries a raced creation and restores cleared translations on later edits', async () => {
      const {comment, iterator, createComment} = setup()
      iterator.mockReturnValue([{data: []}])
      github.context.payload.action = 'created'
      mockedTranslate.mockImplementationOnce(async () => {
        comment.body = '再次编辑'
        return {text: 'stale'}
      })
      await run()
      expect(createComment).toHaveBeenCalledTimes(1)
      expect(createComment.mock.calls[0][0].body).toContain('Latest text')
      github.context.payload.action = 'edited'
      iterator.mockReturnValue([
        {
          data: [
            {
              ...previous,
              created_at: '2026-01-01T00:00:00Z',
              body: 'earlier note'
            }
          ]
        }
      ])
      comment.body = '恢复翻译'
      await run()
      expect(createComment).toHaveBeenCalledTimes(2)
      expect(mockedCore.setFailed).not.toHaveBeenCalled()
    })
    test('preserves the old translation on failure or intervening edits', async () => {
      const {comment, updateComment, deleteComment} = setup()
      mockedTranslate.mockImplementationOnce(async () => {
        comment.body = '再次编辑'
        return {text: 'stale'}
      })
      await run()
      expect(mockedCore.setFailed).not.toHaveBeenCalled()
      mockedTranslate.mockRejectedValue(new Error('unavailable'))
      await run()
      expect(mockedCore.setFailed).toHaveBeenCalledWith(
        'Single translation failed (1/1): unavailable'
      )
      expect(updateComment).not.toHaveBeenCalled()
      expect(deleteComment).not.toHaveBeenCalled()
    })
    test('updates an adopted issue translation and removes it when cleared', async () => {
      const {iterator, updateComment, deleteComment, update} = setup()
      const issue = {
        number: 7,
        user: {login: 'author'},
        title: '',
        body: '新的内容'
      }
      Object.assign(github.context, {
        eventName: 'issues',
        payload: {action: 'edited', issue}
      })
      iterator.mockReturnValue([
        {
          data: [
            {
              ...previous,
              body: previous.body.replace('issue-comment:99', 'issue:7')
            }
          ]
        }
      ])
      await run()
      expect(updateComment).toHaveBeenCalledWith(
        expect.objectContaining({
          comment_id: 101,
          body: expect.stringContaining('issue:7:')
        })
      )
      issue.body = '<!-- empty -->'
      await run()
      expect(deleteComment).toHaveBeenCalledWith(
        expect.objectContaining({comment_id: 101})
      )
      expect(update).not.toHaveBeenCalled()
      expect(mockedCore.setFailed).not.toHaveBeenCalled()
    })
  })

  test('translates a mixed-language issue title and body separately', async () => {
    const createComment = jest.fn()
    const update = jest.fn()
    const octokit = issueClient(createComment, update)
    mockedCore.getInput.mockImplementation((name: string) => {
      const inputs: Record<string, string> = {
        BOT_GITHUB_TOKEN: 'token',
        BOT_LOGIN_NAME: 'translator-bot',
        PRIMARY_LANGUAGE: 'en',
        SECONDARY_LANGUAGE: 'zh-CN',
        CUSTOM_BOT_NOTE: 'Custom translation note.'
      }
      return inputs[name] ?? ''
    })
    Object.assign(mockedGithub.context, {
      eventName: 'issues',
      repo: {owner: 'owner', repo: 'repo'},
      payload: {
        action: 'opened',
        issue: {
          number: 9,
          title: 'Fix build failure',
          body: '请检查这个改动。',
          user: {login: 'contributor'}
        }
      }
    })
    mockedGithub.getOctokit.mockReturnValue(
      (octokit as unknown) as ReturnType<typeof github.getOctokit>
    )
    mockedFranc.mockReturnValueOnce('cmn').mockReturnValueOnce('eng')
    mockedTranslate
      .mockResolvedValueOnce({text: 'Please check this change.'})
      .mockResolvedValueOnce({text: '修复构建失败'})

    await run()

    expect(mockedTranslate).toHaveBeenNthCalledWith(1, '请检查这个改动。', {
      to: 'en',
      forceBatch: true,
      rejectOnPartialFail: true
    })
    expect(mockedTranslate).toHaveBeenNthCalledWith(2, 'Fix build failure', {
      to: 'zh-CN',
      forceBatch: true,
      rejectOnPartialFail: true
    })
    expect(createComment).toHaveBeenCalledWith(
      expect.objectContaining({
        owner: 'owner',
        repo: 'repo',
        issue_number: 9,
        body: expect.stringContaining('Custom translation note.')
      })
    )
    expect(createComment.mock.calls[0][0].body).toContain(
      '**Title:** 修复构建失败'
    )
    expect(update).not.toHaveBeenCalled()
  })

  test('keeps one combined translation request when title and body share a target', async () => {
    const createComment = jest.fn()
    const octokit = issueClient(createComment)
    mockedCore.getInput.mockImplementation((name: string) => {
      const inputs: Record<string, string> = {
        BOT_GITHUB_TOKEN: 'token',
        BOT_LOGIN_NAME: 'translator-bot',
        PRIMARY_LANGUAGE: 'en'
      }
      return inputs[name] ?? ''
    })
    Object.assign(mockedGithub.context, {
      eventName: 'issues',
      repo: {owner: 'owner', repo: 'repo'},
      payload: {
        action: 'opened',
        issue: {
          number: 9,
          title: '修复构建问题',
          body: '请检查这个改动。',
          user: {login: 'contributor'}
        }
      }
    })
    mockedGithub.getOctokit.mockReturnValue(
      (octokit as unknown) as ReturnType<typeof github.getOctokit>
    )
    mockedFranc.mockReturnValue('cmn')
    mockedTranslate.mockResolvedValue({
      text: 'Please check this change.@@====Fix build failure'
    })

    await run()

    expect(mockedTranslate).toHaveBeenCalledTimes(1)
    expect(mockedTranslate).toHaveBeenCalledWith(
      '请检查这个改动。@@====修复构建问题',
      {
        to: 'en',
        forceBatch: true,
        rejectOnPartialFail: true
      }
    )
    expect(createComment).toHaveBeenCalledTimes(1)
  })

  describe('publishing a long issue translation', () => {
    const title = '修复构建问题'
    const createComment = jest.fn()
    const update = jest.fn()

    function setUpIssue(body: string, modifyTitle = false): void {
      mockedCore.getInput.mockImplementation(name => {
        const inputs: Record<string, string> = {
          'github-token': 'workflow-token',
          PRIMARY_LANGUAGE: 'en',
          IS_MODIFY_TITLE: String(modifyTitle)
        }
        return inputs[name] ?? ''
      })
      Object.assign(mockedGithub.context, {
        eventName: 'issues',
        repo: {owner: 'owner', repo: 'repo'},
        payload: {
          action: 'opened',
          issue: {number: 9, title, body, user: {login: 'contributor'}}
        }
      })
      mockedGithub.getOctokit.mockReturnValue(({
        ...issueClient(createComment, update)
      } as unknown) as ReturnType<typeof github.getOctokit>)
    }

    beforeEach(() => {
      createComment.mockClear()
      update.mockClear()
    })

    test('retries a failed title write without duplicating the published body', async () => {
      setUpIssue('中文正文', true)
      const client = issueClient(createComment, update)
      mockedGithub.getOctokit.mockReturnValue(
        (client as unknown) as ReturnType<typeof github.getOctokit>
      )
      update.mockRejectedValueOnce(new Error('title update failed'))
      mockedTranslate
        .mockResolvedValueOnce({text: 'Body@@====Title'})
        .mockResolvedValueOnce({text: 'Title'})
      await run()
      expect(mockedCore.setFailed).toHaveBeenCalledWith('title update failed')
      client.paginate.iterator.mockReturnValue([
        {
          data: [
            {
              id: 11,
              user: {login: 'github-actions[bot]'},
              body: createComment.mock.calls[0][0].body
            }
          ]
        }
      ])
      await run()
      expect(update).toHaveBeenCalledTimes(2)
      expect(update).toHaveBeenLastCalledWith(
        expect.objectContaining({title: 'Title'})
      )
      expect(createComment).toHaveBeenCalledTimes(1)
    })

    test('translates the title separately when only the combined input exceeds the limit', async () => {
      const body = '甲'.repeat(5000)
      setUpIssue(body)
      mockedTranslate
        .mockResolvedValueOnce({text: 'Translated body.'})
        .mockResolvedValueOnce({text: 'Fix build failure'})

      await run()

      expect(mockedTranslate.mock.calls.map(([text]) => text)).toEqual([
        body,
        title
      ])
      expect(createComment).toHaveBeenCalledTimes(1)
      expect(createComment.mock.calls[0][0].body).toContain(
        '**Title:** Fix build failure    \n\nTranslated body.'
      )
      expect(mockedCore.setFailed).not.toHaveBeenCalled()
    })

    test('publishes one complete reply after the body segments and title succeed', async () => {
      const first = '甲'.repeat(3000)
      const second = '乙'.repeat(2020)
      setUpIssue(`${first}\n\n${second}`)
      mockedTranslate
        .mockResolvedValueOnce({text: 'First paragraph.'})
        .mockResolvedValueOnce({text: 'Second paragraph.'})
        .mockImplementationOnce(async () => {
          expect(createComment).not.toHaveBeenCalled()
          return {text: 'Fix build failure'}
        })

      await run()

      expect(mockedTranslate.mock.calls.map(([text]) => text)).toEqual([
        first,
        second,
        title
      ])
      expect(createComment).toHaveBeenCalledTimes(1)
      expect(createComment.mock.calls[0][0].body).toContain(
        '**Title:** Fix build failure    \n\nFirst paragraph.\n\nSecond paragraph.'
      )
      expect(mockedCore.setFailed).not.toHaveBeenCalled()
    })

    test('skips both GitHub writes when a later body segment fails', async () => {
      const first = '甲'.repeat(3000)
      const second = '乙'.repeat(2020)
      setUpIssue(`${first}\n\n${second}`, true)
      mockedTranslate
        .mockResolvedValueOnce({text: 'First paragraph.'})
        .mockRejectedValue(new Error('Upstream rejected the text'))

      await run()

      expect(mockedTranslate.mock.calls.map(([text]) => text)).toEqual([
        first,
        second,
        second,
        second
      ])
      expect(mockedCore.setFailed).toHaveBeenCalledWith(
        'Single translation failed (1/1): Upstream rejected the text'
      )
      expect(createComment).not.toHaveBeenCalled()
      expect(update).not.toHaveBeenCalled()
    })
  })

  test.each([
    [
      'issue_comment',
      {
        action: 'created',
        issue: {number: 7},
        comment: {
          id: 99,
          body: 'Please review this change.',
          user: {login: 'github-actions[bot]'}
        }
      }
    ],
    [
      'pull_request_review_comment',
      {
        action: 'created',
        pull_request: {number: 7},
        comment: {
          id: 99,
          body: 'Please review this change.',
          user: {login: 'github-actions[bot]'}
        }
      }
    ]
  ])(
    'skips the default bot %s comment before language detection or GitHub writes',
    async (eventName, payload) => {
      mockedCore.getInput.mockImplementation((name: string) => {
        if (name === 'github-token') return 'workflow-token'
        if (name === 'SECONDARY_LANGUAGE') {
          return 'zh-CN'
        }
        return ''
      })
      Object.assign(mockedGithub.context, {
        eventName,
        repo: {owner: 'owner', repo: 'repo'},
        payload
      })

      await run()

      expect(mockedFranc).not.toHaveBeenCalled()
      expect(mockedTranslate).not.toHaveBeenCalled()
      expect(mockedGithub.getOctokit).not.toHaveBeenCalled()
      expect(mockedCore.setFailed).not.toHaveBeenCalled()
    }
  )

  test('skips a configured bot comment regardless of login casing', async () => {
    mockedCore.getInput.mockImplementation((name: string) => {
      const inputs: Record<string, string> = {
        BOT_GITHUB_TOKEN: 'token',
        BOT_LOGIN_NAME: 'Translator-Bot',
        PRIMARY_LANGUAGE: 'en',
        SECONDARY_LANGUAGE: 'zh-CN'
      }
      return inputs[name] ?? ''
    })
    Object.assign(mockedGithub.context, {
      eventName: 'issue_comment',
      repo: {owner: 'owner', repo: 'repo'},
      payload: {
        action: 'created',
        issue: {number: 7},
        comment: {
          id: 99,
          body: 'Please review this change.',
          user: {login: 'translator-bot'}
        }
      }
    })

    await run()

    expect(mockedFranc).not.toHaveBeenCalled()
    expect(mockedTranslate).not.toHaveBeenCalled()
    expect(mockedGithub.getOctokit).not.toHaveBeenCalled()
    expect(mockedCore.setFailed).not.toHaveBeenCalled()
  })

  test('resolves a custom token owner before detecting its comment language', async () => {
    const request = jest.fn().mockResolvedValue({
      data: {login: 'translator-bot'}
    })
    const octokit = {request}
    mockedCore.getInput.mockImplementation((name: string) => {
      const inputs: Record<string, string> = {
        BOT_GITHUB_TOKEN: 'token',
        PRIMARY_LANGUAGE: 'en',
        SECONDARY_LANGUAGE: 'zh-CN'
      }
      return inputs[name] ?? ''
    })
    Object.assign(mockedGithub.context, {
      eventName: 'issue_comment',
      repo: {owner: 'owner', repo: 'repo'},
      payload: {
        action: 'created',
        issue: {number: 7},
        comment: {
          id: 99,
          body: 'Please review this change.',
          user: {login: 'translator-bot'}
        }
      }
    })
    mockedGithub.getOctokit.mockReturnValue(
      (octokit as unknown) as ReturnType<typeof github.getOctokit>
    )

    await run()

    expect(request).toHaveBeenCalledWith('GET /user')
    expect(mockedFranc).not.toHaveBeenCalled()
    expect(mockedTranslate).not.toHaveBeenCalled()
    expect(mockedCore.setFailed).not.toHaveBeenCalled()
  })

  test('does not create a comment when translation only normalizes line endings and Unicode', async () => {
    const createComment = jest.fn()
    const octokit = issueClient(createComment)
    mockedCore.getInput.mockImplementation((name: string) => {
      const inputs: Record<string, string> = {
        BOT_GITHUB_TOKEN: 'token',
        BOT_LOGIN_NAME: 'translator-bot',
        PRIMARY_LANGUAGE: 'en'
      }
      return inputs[name] ?? ''
    })
    Object.assign(mockedGithub.context, {
      eventName: 'issue_comment',
      repo: {owner: 'owner', repo: 'repo'},
      payload: {
        action: 'created',
        issue: {number: 10},
        comment: {
          id: 101,
          body: 'Cafe\u0301\r\n第二行',
          user: {login: 'contributor'}
        }
      }
    })
    mockedGithub.getOctokit.mockReturnValue(
      (octokit as unknown) as ReturnType<typeof github.getOctokit>
    )
    mockedFranc.mockReturnValue('cmn')
    mockedTranslate.mockResolvedValue({text: 'Café\n第二行'})

    await run()

    expect(createComment).not.toHaveBeenCalled()
    expect(mockedCore.setFailed).not.toHaveBeenCalled()
  })

  test('translates Codex issue comments but safely neutralizes their final reply body', async () => {
    const createComment = jest.fn()
    const octokit = issueClient(createComment)
    mockedCore.getInput.mockImplementation((name: string) => {
      const inputs: Record<string, string> = {
        BOT_GITHUB_TOKEN: 'token',
        BOT_LOGIN_NAME: 'Issues-translate-bot',
        PRIMARY_LANGUAGE: 'en',
        CUSTOM_BOT_NOTE: 'Translation of @codex content.'
      }
      return inputs[name] ?? ''
    })
    Object.assign(mockedGithub.context, {
      eventName: 'issue_comment',
      repo: {owner: 'owner', repo: 'repo'},
      payload: {
        action: 'created',
        issue: {number: 1283},
        comment: {
          id: 321,
          body: '请审查这个改动。',
          user: {login: 'chatgpt-codex-connector[bot]'}
        }
      }
    })
    mockedGithub.getOctokit.mockReturnValue(
      (octokit as unknown) as ReturnType<typeof github.getOctokit>
    )
    mockedFranc.mockReturnValue('cmn')
    mockedTranslate.mockResolvedValue({text: '@codex review this change.'})

    await run()

    expect(mockedTranslate).toHaveBeenCalledWith('请审查这个改动。', {
      to: 'en',
      forceBatch: true,
      rejectOnPartialFail: true
    })
    expect(createComment).toHaveBeenCalledTimes(1)
    const body = createComment.mock.calls[0][0].body as string
    expect(body).toContain('@\u200Bcodex review this change.')
    expect(body).toContain('Translation of @\u200Bcodex content.')
    expect(body).not.toContain('@codex review')
    expect(body).not.toContain('Translation of @codex content.')
    expect(mockedCore.setFailed).not.toHaveBeenCalled()
  })

  test('fails without a token before detection, translation, or GitHub access', async () => {
    Object.assign(mockedGithub.context, {
      eventName: 'issues',
      payload: {
        action: 'opened',
        issue: {number: 1, body: '请检查这个问题。', user: {login: 'author'}}
      }
    })
    const originalToken = process.env.GITHUB_TOKEN
    delete process.env.GITHUB_TOKEN
    try {
      await run()
      expect(mockedCore.setFailed).toHaveBeenCalledWith(
        expect.stringContaining('A GitHub token is required')
      )
      expect(mockedFranc).not.toHaveBeenCalled()
      expect(mockedTranslate).not.toHaveBeenCalled()
      expect(mockedGithub.getOctokit).not.toHaveBeenCalled()
    } finally {
      if (originalToken !== undefined) process.env.GITHUB_TOKEN = originalToken
    }
  })

  test('skips workflow bot comments before translation or API access', async () => {
    mockedCore.getInput.mockImplementation(name =>
      name === 'github-token' ? 'workflow-token' : ''
    )
    Object.assign(mockedGithub.context, {
      eventName: 'issue_comment',
      payload: {
        action: 'created',
        issue: {number: 1},
        comment: {id: 2, body: '译文', user: {login: 'GitHub-Actions[bot]'}}
      }
    })
    await run()
    expect(mockedCore.setFailed).not.toHaveBeenCalled()
    expect(mockedFranc).not.toHaveBeenCalled()
    expect(mockedTranslate).not.toHaveBeenCalled()
    expect(mockedGithub.getOctokit).not.toHaveBeenCalled()
  })

  test('uses the workflow token to post without looking up a user', async () => {
    const createComment = jest.fn()
    const request = jest
      .fn()
      .mockRejectedValue(new Error('GET /user forbidden'))
    mockedGithub.getOctokit.mockReturnValue(({
      request,
      ...issueClient(createComment)
    } as unknown) as ReturnType<typeof github.getOctokit>)
    mockedCore.getInput.mockImplementation(name => {
      const inputs: Record<string, string> = {
        'github-token': 'workflow-token',
        PRIMARY_LANGUAGE: 'en'
      }
      return inputs[name] ?? ''
    })
    Object.assign(mockedGithub.context, {
      eventName: 'issue_comment',
      repo: {owner: 'owner', repo: 'repo'},
      payload: {
        action: 'created',
        issue: {number: 1},
        comment: {id: 2, body: '请检查这个问题。', user: {login: 'author'}}
      }
    })
    mockedTranslate.mockResolvedValue({text: 'Please check this issue.'})
    await run()
    expect(mockedCore.setFailed).not.toHaveBeenCalled()
    expect(mockedGithub.getOctokit).toHaveBeenCalledWith('workflow-token')
    expect(request).not.toHaveBeenCalled()
    expect(createComment).toHaveBeenCalledWith({
      owner: 'owner',
      repo: 'repo',
      issue_number: 1,
      body: expect.stringContaining('Please check this issue.')
    })
  })
})

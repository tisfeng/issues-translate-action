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
  getTranslationContext,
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
    expect(shouldHandleEvent('issue_comment', 'edited')).toBe(false)
    expect(shouldHandleEvent('pull_request_review_comment', 'edited')).toBe(
      false
    )
    expect(shouldHandleEvent('pull_request', 'opened')).toBe(false)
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
      const request = jest.fn().mockResolvedValue({})
      mockedGithub.getOctokit.mockReturnValue(({
        request,
        rest: {pulls: {getReviewComment, listReviewComments}},
        paginate: {iterator}
      } as unknown) as ReturnType<typeof github.getOctokit>)
      mockedTranslate.mockResolvedValue({text: 'Please check this change.'})
      return {getReviewComment, iterator, request}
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
            /^<!-- issues-translate-action:review-comment:99 -->[\s\S]*Please check this change\./u
          )
        }
      )
      expect(mockedCore.setFailed).not.toHaveBeenCalled()
    })

    test('skips a translation that the bot posted on a previous run', async () => {
      const {iterator, request} = setUpReviewComment()
      iterator.mockReturnValue([
        {data: []},
        {
          data: [
            {
              body:
                '<!-- issues-translate-action:review-comment:99 -->\nTranslated.',
              user: {login: 'github-actions[bot]'}
            }
          ]
        }
      ])

      await run()

      expect(mockedTranslate).not.toHaveBeenCalled()
      expect(request).not.toHaveBeenCalled()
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

  test('extracts review comment translation context', () => {
    const context = ({
      eventName: 'pull_request_review_comment',
      payload: {
        action: 'created',
        pull_request: {
          number: 7,
          html_url: 'https://github.com/owner/repo/pull/7'
        },
        comment: {
          id: 99,
          body: '你好，麻烦看下这里',
          html_url:
            'https://github.com/owner/repo/pull/7#discussion_r3148663226',
          user: {
            login: 'contributor'
          }
        }
      }
    } as unknown) as typeof github.context

    expect(getTranslationContext(context)).toEqual({
      issueNumber: 7,
      issueUser: 'contributor',
      originComment: '你好，麻烦看下这里',
      originTitle: null,
      commentTarget: {
        kind: 'pull_request_review_comment',
        pullNumber: 7,
        commentId: 99,
        htmlUrl: 'https://github.com/owner/repo/pull/7#discussion_r3148663226'
      }
    })
  })

  test('extracts issue comment translation context', () => {
    const context = ({
      eventName: 'issue_comment',
      payload: {
        action: 'created',
        issue: {
          number: 8,
          html_url: 'https://github.com/owner/repo/issues/8'
        },
        comment: {
          id: 100,
          body: '麻烦补充一下日志',
          html_url: 'https://github.com/owner/repo/issues/8#issuecomment-1',
          user: {
            login: 'reviewer'
          }
        }
      }
    } as unknown) as typeof github.context

    expect(getTranslationContext(context)).toEqual({
      issueNumber: 8,
      issueUser: 'reviewer',
      originComment: '麻烦补充一下日志',
      originTitle: null,
      commentTarget: {
        kind: 'issue',
        issueNumber: 8,
        htmlUrl: 'https://github.com/owner/repo/issues/8#issuecomment-1'
      }
    })
  })

  test('extracts issue creation translation context', () => {
    const context = ({
      eventName: 'issues',
      payload: {
        action: 'opened',
        issue: {
          number: 9,
          title: '修复构建问题',
          body: '请帮忙排查一下',
          html_url: 'https://github.com/owner/repo/issues/9',
          user: {
            login: 'author'
          }
        }
      }
    } as unknown) as typeof github.context

    expect(getTranslationContext(context)).toEqual({
      issueNumber: 9,
      issueUser: 'author',
      originComment: '请帮忙排查一下',
      originTitle: '修复构建问题',
      commentTarget: {
        kind: 'issue',
        issueNumber: 9,
        htmlUrl: 'https://github.com/owner/repo/issues/9'
      }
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
      .mockResolvedValueOnce({text: ' '})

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

  test('propagates a rejected batch translation request', async () => {
    const error = new Error('Too Many Requests')
    mockedTranslate.mockRejectedValue(error)

    await expect(translateIssueOrigin('请检查这个改动。')).rejects.toBe(error)
  })

  test('includes the nested HTTP status in a translation error', () => {
    const error = Object.assign(new Error('Too Many Requests'), {
      cause: {response: {status: 429}}
    })

    expect(formatTranslationError(error)).toBe('status=429: Too Many Requests')
  })

  test('translates a mixed-language issue title and body separately', async () => {
    const createComment = jest.fn()
    const update = jest.fn()
    const octokit = {
      rest: {issues: {createComment, update}}
    }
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
    const octokit = {rest: {issues: {createComment}}}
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
        rest: {issues: {createComment, update}}
      } as unknown) as ReturnType<typeof github.getOctokit>)
    }

    beforeEach(() => {
      createComment.mockClear()
      update.mockClear()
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
        .mockRejectedValueOnce(new Error('Upstream rejected the text'))

      await run()

      expect(mockedTranslate.mock.calls.map(([text]) => text)).toEqual([
        first,
        second
      ])
      expect(mockedCore.setFailed).toHaveBeenCalledWith(
        'Upstream rejected the text'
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
    const octokit = {rest: {issues: {createComment}}}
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
    const octokit = {rest: {issues: {createComment}}}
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
      rest: {issues: {createComment}}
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

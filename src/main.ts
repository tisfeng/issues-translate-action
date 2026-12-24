import * as core from '@actions/core'
import * as github from '@actions/github'
import translate, {getCode} from 'google-translate-api-x'
import franc from 'franc-min'
import langs from 'langs'
import {syncReply} from './sync-reply'
import {CommentSource, readCommentSource} from './comment-source'
import {syncTranslation} from './pr-translation'
import {getBotCredentials} from './github-auth'
import {
  getCjkLanguageOverride,
  getLanguageDetectionText
} from './language-detection'
import {
  MAX_TRANSLATION_LENGTH,
  splitTranslationText
} from './translation-chunks'

export {getLanguageDetectionText} from './language-detection'

const ISSUE_COMMENT_EVENT = 'issue_comment'
const ISSUES_EVENT = 'issues'
const REVIEW_COMMENT_EVENT = 'pull_request_review_comment'
const COMMENT_TITLE_SEPARATOR = '@@===='
const DUAL_PART_TRANSLATION = 2
const DEFAULT_PRIMARY_LANGUAGE = 'en'
const DEFAULT_BOT_NOTE = 'Bot automatically translated this content.'
const CODEX_MENTION_PATTERN = /(^|[^A-Za-z0-9_-])@(codex)(?![A-Za-z0-9_-])/giu
const LINE_ENDING_PATTERN = /\r\n?/gu
const LANGUAGE_DETECTION_ALIASES: Record<string, string[]> = {
  ja: ['jpn'],
  ko: ['kor'],
  zh: ['cmn', 'zho'],
  'zh-cn': ['cmn', 'zho'],
  'zh-tw': ['cmn', 'zho']
}

export interface NormalizedLanguage {
  translateCode: string
  detectionCodes: string[]
}

export interface LanguageConfig {
  primary: NormalizedLanguage
  secondary: NormalizedLanguage | null
}

export function shouldHandleEvent(
  eventName: string,
  action: string | undefined
): boolean {
  return (
    ((eventName === 'pull_request_target' || eventName === 'pull_request') &&
      (action === 'opened' || action === 'edited')) ||
    (eventName === 'pull_request_review' &&
      (action === 'submitted' || action === 'edited')) ||
    (eventName === ISSUE_COMMENT_EVENT &&
      (action === 'created' || action === 'edited')) ||
    (eventName === ISSUES_EVENT &&
      (action === 'opened' || action === 'edited')) ||
    (eventName === REVIEW_COMMENT_EVENT &&
      (action === 'created' || action === 'edited'))
  )
}

export function buildTranslateBody(
  translateComment: string | null,
  translateTitle: string | null,
  needCommitComment: boolean,
  needCommitTitle: boolean,
  isModifyTitle: boolean,
  botNote: string
): string | null {
  if (!needCommitComment) {
    if (!isModifyTitle && needCommitTitle && translateTitle !== null) {
      return ` 
> ${botNote}      
----  
**Title:** ${translateTitle}    
      `
    }

    return null
  }

  if (!isModifyTitle && needCommitTitle && translateTitle !== null) {
    return ` 
> ${botNote}      
----  
**Title:** ${translateTitle}    

${translateComment ?? ''}  
      `
  }

  return ` 
> ${botNote}         
----    
${translateComment ?? ''}  
      `
}

export function neutralizeCodexMentions(body: string): string {
  return body.replace(
    CODEX_MENTION_PATTERN,
    (_match, prefix: string, mention: string) => `${prefix}@\u200B${mention}`
  )
}

export function isInputEnabled(input: string): boolean {
  const normalizedInput = input.trim().toLowerCase()
  return (
    normalizedInput === 'true' ||
    normalizedInput === '1' ||
    normalizedInput === 'yes'
  )
}

export async function run(): Promise<void> {
  try {
    const commentIdInput = core.getInput('REVIEW_COMMENT_ID')
    const pullNumberInput = core.getInput('REVIEW_PULL_NUMBER')
    const reviewInput = core.getInput('REVIEW_ID')
    const commentAction = core.getInput('REVIEW_COMMENT_ACTION')
    if (
      commentAction &&
      (!commentIdInput || !['created', 'edited'].includes(commentAction))
    )
      throw new Error(
        'REVIEW_COMMENT_ACTION requires REVIEW_COMMENT_ID and must be created or edited.'
      )
    const explicit = !!(reviewInput || commentIdInput || pullNumberInput)
    const byCommentId = !!commentIdInput
    const commentId = Number(commentIdInput)
    const pullNumber = Number(pullNumberInput)
    if (
      !explicit &&
      !shouldHandleEvent(
        github.context.eventName,
        github.context.payload.action
      )
    ) {
      core.info(
        `Unsupported event: ${github.context.eventName}(${github.context.payload.action}), return`
      )
      return
    }

    if (
      explicit &&
      ((!!reviewInput && byCommentId) ||
        ![commentIdInput || reviewInput, pullNumberInput].every(input =>
          /^[1-9][0-9]*$/u.test(input)
        ) ||
        !Number.isSafeInteger(Number(commentIdInput || reviewInput)) ||
        !Number.isSafeInteger(pullNumber))
    ) {
      throw new Error(
        'Exactly one of REVIEW_COMMENT_ID or REVIEW_ID and REVIEW_PULL_NUMBER must both be positive integer IDs.'
      )
    }

    const {eventName, payload} = github.context
    const isDescription =
      eventName === 'pull_request_target' || eventName === 'pull_request'
    if (
      !explicit &&
      isDescription &&
      payload.action === 'edited' &&
      !payload.changes?.body
    )
      return
    const {token: botToken, login} = getBotCredentials()
    if (
      reviewInput ||
      (!explicit && (isDescription || eventName === 'pull_request_review'))
    ) {
      const client = github.getOctokit(botToken)
      const config = getLanguageConfig(
        core.getInput('PRIMARY_LANGUAGE'),
        core.getInput('SECONDARY_LANGUAGE')
      )
      const skip = core.getInput('SKIP_BOT_AUTHORS')
      await syncTranslation(client, {
        pull: explicit ? pullNumber : payload.pull_request?.number ?? 0,
        review: explicit
          ? Number(reviewInput)
          : isDescription
          ? undefined
          : payload.review?.id ?? 0,
        login: login || (await client.request('GET /user')).data.login,
        note: core.getInput('CUSTOM_BOT_NOTE').trim() || DEFAULT_BOT_NOTE,
        skipBots: skip === '' || isInputEnabled(skip),
        target: text => getTranslationTarget(text, config),
        sanitize: neutralizeCodexMentions
      })
      return
    }
    const kind =
      byCommentId || eventName === REVIEW_COMMENT_EVENT
        ? 'review-comment'
        : eventName === ISSUES_EVENT
        ? 'issue'
        : 'issue-comment'
    const number = byCommentId
      ? pullNumber
      : (payload.issue ?? payload.pull_request)?.number ?? 0
    const id = byCommentId
      ? commentId
      : kind === 'issue'
      ? number
      : payload.comment?.id ?? 0
    const edited = byCommentId
      ? commentAction === 'edited'
      : payload.action === 'edited'
    const author =
      kind === 'issue'
        ? payload.issue?.user?.login
        : payload.comment?.user?.login
    if (!byCommentId && login && author?.toLowerCase() === login.toLowerCase())
      return
    const client = github.getOctokit(botToken)
    const bot = login || (await client.request('GET /user')).data.login
    if (!bot) throw new Error('Missing bot login.')
    if (!byCommentId && author?.toLowerCase() === bot.toLowerCase()) return
    const read = async (): Promise<CommentSource> =>
      readCommentSource(client, kind, number, id)
    const botNote = core.getInput('CUSTOM_BOT_NOTE').trim() || DEFAULT_BOT_NOTE
    const isModifyTitle = isInputEnabled(core.getInput('IS_MODIFY_TITLE'))
    const languageConfig = getLanguageConfig(
      core.getInput('PRIMARY_LANGUAGE'),
      core.getInput('SECONDARY_LANGUAGE')
    )
    // A first translation may race an edit before any marker exists.
    for (let attempt = 0; attempt < 2; attempt++) {
      let changed = false
      const source = await read()
      if (source.author.toLowerCase() === bot.toLowerCase()) return
      const snapshot = JSON.stringify(source)
      const fresh = async (): Promise<boolean> => {
        changed = JSON.stringify(await read()) !== snapshot
        return !changed
      }
      const originComment = source.body
      // Never translate a bot-modified title back on an edit or delayed rerun.
      const originTitle =
        isModifyTitle && (edited || source.title !== payload.issue?.title)
          ? null
          : source.title
      const commentTargetLanguage =
        originComment &&
        /\p{L}/u.test(
          getLanguageDetectionText(
            originComment.replace(/<!--[\s\S]*?-->/gu, '')
          )
        )
          ? getTranslationTarget(originComment, languageConfig)
          : null
      const titleTargetLanguage = originTitle?.trim()
        ? getTranslationTarget(originTitle, languageConfig)
        : null
      let titleToWrite: string | null = null
      const result = await syncReply(client, {
        sourceCreatedAt: source.createdAt,
        key: `${kind}:${id}`,
        number,
        thread: source.thread,
        login: bot,
        protectLegacy: edited || (byCommentId && !commentAction),
        fingerprint: [
          snapshot,
          commentTargetLanguage,
          titleTargetLanguage,
          botNote,
          isModifyTitle
        ],
        fresh,
        render: async () => {
          if (!commentTargetLanguage && !titleTargetLanguage) return null
          const parts = await translateParts(
            originComment,
            originTitle,
            commentTargetLanguage,
            titleTargetLanguage
          )
          if (!parts) return
          if (isModifyTitle) titleToWrite = parts.title
          const body = buildTranslateBody(
            parts.comment,
            parts.title,
            !!parts.comment,
            !!parts.title,
            isModifyTitle,
            botNote
          )
          return body === null ? null : neutralizeCodexMentions(body)
        }
      })
      // A previous run may have published the reply before its title write failed.
      if (
        result === 'current' &&
        isModifyTitle &&
        originTitle &&
        titleTargetLanguage
      ) {
        titleToWrite = await translateIssueOrigin(
          originTitle,
          titleTargetLanguage
        )
      }
      if (!changed && titleToWrite && (await fresh())) {
        await client.rest.issues.update({
          ...github.context.repo,
          issue_number: number,
          title: titleToWrite
        })
      }
      if (!changed || edited) break
    }
    core.setOutput('complete time', new Date().toTimeString())
  } catch (error: unknown) {
    core.setFailed(formatTranslationError(error))
  }
}

async function translateParts(
  originComment: string | null,
  originTitle: string | null,
  commentTargetLanguage: string | null,
  titleTargetLanguage: string | null
): Promise<{comment: string | null; title: string | null} | undefined> {
  let needCommitComment = commentTargetLanguage !== null
  let needCommitTitle = titleTargetLanguage !== null

  let translateComment: string | null = null
  let translateTitle: string | null = null
  const combinedOrigin = `${originComment}${COMMENT_TITLE_SEPARATOR}${originTitle}`

  if (
    needCommitComment &&
    needCommitTitle &&
    commentTargetLanguage !== null &&
    commentTargetLanguage === titleTargetLanguage &&
    combinedOrigin.length <= MAX_TRANSLATION_LENGTH
  ) {
    const translateTmp = await translateIssueOrigin(
      combinedOrigin,
      commentTargetLanguage
    )
    if (translateTmp === '') {
      core.warning(
        'The translated content is empty or unchanged, ignore return.'
      )
      return
    }
    const translateBody = translateTmp.split(COMMENT_TITLE_SEPARATOR)

    if (translateBody.length !== DUAL_PART_TRANSLATION) {
      core.setFailed(
        `Translation failed: unexpected number of parts in translated body. Expected 2 parts, got ${translateBody.length}.`
      )
      return
    }

    if (translateBody.some(part => !part.trim()))
      throw new Error('Translation failed: missing title or body.')
    translateComment = hasMeaningfulTranslation(
      originComment ?? '',
      translateBody[0]
    )
      ? translateBody[0].trim()
      : ''
    translateTitle = hasMeaningfulTranslation(
      originTitle ?? '',
      translateBody[1]
    )
      ? translateBody[1].trim()
      : ''
  } else {
    if (needCommitComment && commentTargetLanguage !== null) {
      translateComment = await translateIssueOrigin(
        originComment ?? '',
        commentTargetLanguage
      )
    }
    if (needCommitTitle && titleTargetLanguage !== null) {
      translateTitle = await translateIssueOrigin(
        originTitle ?? '',
        titleTargetLanguage
      )
    }
  }

  if (translateComment === '' || translateComment === originComment) {
    needCommitComment = false
    translateComment = null
  }
  if (translateTitle === '' || translateTitle === originTitle) {
    needCommitTitle = false
    translateTitle = null
  }
  if (!needCommitTitle && !needCommitComment) {
    core.warning('The translated content is empty or unchanged, ignore return.')
    return
  }

  if (
    (needCommitComment && translateComment === null) ||
    (needCommitTitle && translateTitle === null)
  ) {
    core.setFailed(
      'Translation failed: a translated part is missing after target language selection.'
    )
    return
  }

  return {comment: translateComment, title: translateTitle}
}

export function getLanguageConfig(
  primaryInput: string,
  secondaryInput: string
): LanguageConfig {
  const primary = normalizeLanguage(
    primaryInput.trim() || DEFAULT_PRIMARY_LANGUAGE,
    'PRIMARY_LANGUAGE'
  )
  const secondaryValue = secondaryInput.trim()
  const secondary =
    secondaryValue === ''
      ? null
      : normalizeLanguage(secondaryValue, 'SECONDARY_LANGUAGE')

  if (
    secondary !== null &&
    secondary.translateCode.toLowerCase() ===
      primary.translateCode.toLowerCase()
  ) {
    throw new Error(
      'SECONDARY_LANGUAGE must be different from PRIMARY_LANGUAGE when it is configured.'
    )
  }

  return {primary, secondary}
}

export function getTranslationTarget(
  body: string | null,
  languageConfig: LanguageConfig
): string | null {
  if (body === null || body === 'null') {
    return null
  }

  const detectedLanguage = getDetectedLanguage(body)
  if (detectedLanguage === null) {
    return languageConfig.primary.translateCode
  }

  if (languageConfig.primary.detectionCodes.includes(detectedLanguage)) {
    if (languageConfig.secondary === null) {
      core.info(
        `Detect the content is already in ${languageConfig.primary.translateCode}, ignore.`
      )
      return null
    }

    return languageConfig.secondary.translateCode
  }

  return languageConfig.primary.translateCode
}

export function isEnglishText(body: string | null): boolean {
  if (body === null) {
    return true
  }

  return getDetectedLanguage(body) === 'eng'
}

export function getDetectedLanguage(body: string): string | null {
  const languageDetectionText = getLanguageDetectionText(body)
  const cjkLanguageOverride = getCjkLanguageOverride(languageDetectionText)
  if (cjkLanguageOverride !== null) {
    core.info(
      `Detect comment body language from Unicode script result is: ${cjkLanguageOverride}`
    )
    return cjkLanguageOverride
  }

  const detectResult = franc(languageDetectionText)
  if (
    detectResult === 'und' ||
    detectResult === undefined ||
    detectResult === null
  ) {
    core.warning(`Unable to detect the content language.`)
    return null
  }
  core.info(`Detect comment body language result is: ${detectResult}`)
  return detectResult
}

export function formatTranslationError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  const errorName = error instanceof Error ? error.name : undefined
  const cause =
    error instanceof Error
      ? (error as Error & {cause?: unknown}).cause
      : undefined
  const response =
    typeof cause === 'object' && cause !== null
      ? (cause as {response?: {status?: unknown}}).response
      : undefined
  const status = response?.status
  const statusMessage = typeof status === 'number' ? `status=${status}` : ''
  const nameMessage = errorName && errorName !== 'Error' ? `${errorName}: ` : ''

  return [statusMessage, `${nameMessage}${message}`].filter(Boolean).join(': ')
}

export async function translateIssueOrigin(
  body: string,
  targetLanguage = DEFAULT_PRIMARY_LANGUAGE
): Promise<string> {
  const options = {
    to: targetLanguage,
    forceBatch: true,
    rejectOnPartialFail: true
  }
  if (body.length <= MAX_TRANSLATION_LENGTH) {
    const response = await translate(body, options)
    if (!response.text.trim())
      throw new Error('Translation failed: empty result for a text segment.')
    return hasMeaningfulTranslation(body, response.text) ? response.text : ''
  }

  let translated = ''
  let needsSentenceSpace = false
  for (const chunk of splitTranslationText(body)) {
    if (chunk.text === '') {
      translated += chunk.separator
      continue
    }

    const response = await translate(chunk.text, options)
    const text = response.text.trimEnd()
    if (text.trim() === '') {
      throw new Error('Translation failed: empty result for a text segment.')
    }
    if (needsSentenceSpace && /^[\p{Script=Latin}\p{N}]/u.test(text)) {
      translated += ' '
    }
    translated += text + chunk.separator
    // Adjacent CJK sentences can gain an ASCII sentence ending in translation.
    needsSentenceSpace =
      chunk.endsWithSentence &&
      chunk.separator === '' &&
      /[.!?]$/u.test(text) &&
      !/[.!?]$/u.test(chunk.text)
  }

  return hasMeaningfulTranslation(body, translated) ? translated : ''
}

function hasMeaningfulTranslation(
  original: string,
  translated: string
): boolean {
  return (
    normalizeForTranslationComparison(original) !==
    normalizeForTranslationComparison(translated)
  )
}

function normalizeForTranslationComparison(text: string): string {
  return text.normalize('NFC').replace(LINE_ENDING_PATTERN, '\n')
}

function normalizeLanguage(
  input: string,
  inputName: 'PRIMARY_LANGUAGE' | 'SECONDARY_LANGUAGE'
): NormalizedLanguage {
  if (input.toLowerCase() === 'auto') {
    throw new Error(`${inputName} cannot be auto.`)
  }

  const translateCode = getCode(input)
  if (translateCode === null) {
    throw new Error(
      `${inputName} is not a supported Google Translate language.`
    )
  }

  const languageCode = translateCode.split('-')[0].toLowerCase()
  const language =
    langs.where('1', languageCode) ?? langs.where('3', languageCode)

  const aliases = [
    ...(LANGUAGE_DETECTION_ALIASES[translateCode.toLowerCase()] ?? []),
    ...(LANGUAGE_DETECTION_ALIASES[languageCode] ?? [])
  ]

  return {
    translateCode,
    detectionCodes: Array.from(
      new Set([language?.['3'] ?? languageCode, ...aliases])
    )
  }
}

if (require.main === module) {
  run()
}

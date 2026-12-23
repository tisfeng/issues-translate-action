import * as core from '@actions/core'
import * as github from '@actions/github'
import translate, {getCode} from 'google-translate-api-x'
import franc from 'franc-min'
import langs from 'langs'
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

type Octokit = ReturnType<typeof github.getOctokit>

interface GithubUser {
  login: string
}

interface GithubIssue {
  number: number
  title?: string | null
  body?: string | null
  user: GithubUser
  html_url?: string
}

interface GithubComment {
  id: number
  body: string | null
  user: GithubUser
  html_url?: string
  in_reply_to_id?: number
}

interface GithubPullRequest {
  number: number
  html_url?: string
}

interface IssueCommentTarget {
  kind: 'issue'
  issueNumber: number
  htmlUrl?: string
}

interface ReviewCommentTarget {
  kind: 'pull_request_review_comment'
  pullNumber: number
  commentId: number
  htmlUrl?: string
}

type CommentTarget = IssueCommentTarget | ReviewCommentTarget

interface TranslationContext {
  issueNumber: number
  issueUser: string
  originComment: string | null
  originTitle: string | null
  commentTarget: CommentTarget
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
    (eventName === ISSUE_COMMENT_EVENT && action === 'created') ||
    (eventName === ISSUES_EVENT && action === 'opened') ||
    (eventName === REVIEW_COMMENT_EVENT && action === 'created')
  )
}

export function getTranslationContext(
  context: typeof github.context
): TranslationContext | null {
  const payload = context.payload as Record<string, unknown>

  if (context.eventName === ISSUE_COMMENT_EVENT) {
    const issue = payload.issue as GithubIssue
    const comment = payload.comment as GithubComment
    return {
      issueNumber: issue.number,
      issueUser: comment.user.login,
      originComment: comment.body,
      originTitle: null,
      commentTarget: {
        kind: 'issue',
        issueNumber: issue.number,
        htmlUrl: comment.html_url ?? issue.html_url
      }
    }
  }

  if (context.eventName === REVIEW_COMMENT_EVENT) {
    const pullRequest = payload.pull_request as GithubPullRequest
    const comment = payload.comment as GithubComment
    return reviewTranslationContext(pullRequest, comment)
  }

  if (context.eventName === ISSUES_EVENT) {
    const issue = payload.issue as GithubIssue
    return {
      issueNumber: issue.number,
      issueUser: issue.user.login,
      originComment: issue.body ?? null,
      originTitle: issue.title ?? null,
      commentTarget: {
        kind: 'issue',
        issueNumber: issue.number,
        htmlUrl: issue.html_url
      }
    }
  }

  return null
}

function reviewTranslationContext(
  pullRequest: GithubPullRequest,
  comment: GithubComment
): TranslationContext {
  return {
    issueNumber: pullRequest.number,
    issueUser: comment.user.login,
    originComment: comment.body,
    originTitle: null,
    commentTarget: {
      kind: 'pull_request_review_comment',
      pullNumber: pullRequest.number,
      commentId: comment.in_reply_to_id ?? comment.id,
      htmlUrl: comment.html_url ?? pullRequest.html_url
    }
  }
}

async function fetchReviewTranslationContext(
  pullNumber: number,
  commentId: number,
  octokit: Octokit
): Promise<TranslationContext> {
  const {owner, repo} = github.context.repo
  const {data: comment} = await octokit.rest.pulls.getReviewComment({
    owner,
    repo,
    comment_id: commentId
  })
  if (!comment.pull_request_url.endsWith(`/pulls/${pullNumber}`)) {
    throw new Error('The review comment does not belong to REVIEW_PULL_NUMBER.')
  }
  return reviewTranslationContext({number: pullNumber}, comment)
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
    let octokit: Octokit | null = byCommentId
      ? github.getOctokit(botToken)
      : null
    const translationContext = octokit
      ? await fetchReviewTranslationContext(pullNumber, commentId, octokit)
      : getTranslationContext(github.context)
    if (translationContext === null) {
      core.warning(
        'Can not resolve the translation context from the event payload.'
      )
      return
    }

    const {
      issueNumber,
      issueUser,
      originComment,
      originTitle,
      commentTarget
    } = translationContext

    let botLoginName = login

    if (botLoginName === '') {
      octokit = octokit ?? github.getOctokit(botToken)
      const botInfo = await octokit.request('GET /user')
      botLoginName = botInfo.data.login
    }
    if (botLoginName.toLowerCase() === issueUser.toLowerCase()) {
      core.info(
        `The comment user is bot ${botLoginName} himself, ignore return.`
      )
      return
    }

    const reviewMarker = byCommentId
      ? `<!-- issues-translate-action:review-comment:${commentId} -->\n`
      : ''
    if (octokit && byCommentId) {
      const comments = octokit.paginate.iterator(
        octokit.rest.pulls.listReviewComments,
        {...github.context.repo, pull_number: pullNumber, per_page: 100}
      )
      for await (const {data} of comments) {
        if (
          data.some(
            comment =>
              comment.user.login.toLowerCase() === botLoginName.toLowerCase() &&
              comment.body.startsWith(reviewMarker)
          )
        ) {
          core.info('The review comment already has a translation.')
          return
        }
      }
    }

    let botNote = DEFAULT_BOT_NOTE
    const isModifyTitle = isInputEnabled(core.getInput('IS_MODIFY_TITLE'))
    const languageConfig = getLanguageConfig(
      core.getInput('PRIMARY_LANGUAGE'),
      core.getInput('SECONDARY_LANGUAGE')
    )
    const commentTargetLanguage = getTranslationTarget(
      originComment,
      languageConfig
    )
    const titleTargetLanguage = getTranslationTarget(
      originTitle,
      languageConfig
    )
    let needCommitComment = commentTargetLanguage !== null
    let needCommitTitle = titleTargetLanguage !== null

    if (!needCommitTitle && !needCommitComment) {
      core.info('Detect the issue do not need translated, return.')
      return
    }

    const customBotMessage = core.getInput('CUSTOM_BOT_NOTE').trim()
    if (customBotMessage !== '') {
      botNote = customBotMessage
    }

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
      core.warning(
        'The translated content is empty or unchanged, ignore return.'
      )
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

    if (octokit === null) {
      octokit = github.getOctokit(botToken)
    }

    const translateCommentBody = buildTranslateBody(
      translateComment,
      translateTitle,
      needCommitComment,
      needCommitTitle,
      isModifyTitle,
      botNote
    )

    const safeTranslateCommentBody =
      translateCommentBody === null
        ? null
        : neutralizeCodexMentions(translateCommentBody)

    if (isModifyTitle && translateTitle !== null && needCommitTitle) {
      await modifyTitle(issueNumber, translateTitle, octokit)
    }

    if (safeTranslateCommentBody !== null) {
      await createComment(
        commentTarget,
        reviewMarker + safeTranslateCommentBody,
        octokit
      )
    }

    core.setOutput('complete time', new Date().toTimeString())
  } catch (error: unknown) {
    core.setFailed(formatTranslationError(error))
  }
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

async function createComment(
  commentTarget: CommentTarget,
  body: string,
  octokit: Octokit
): Promise<void> {
  const {owner, repo} = github.context.repo

  if (commentTarget.kind === 'pull_request_review_comment') {
    await octokit.request(
      'POST /repos/{owner}/{repo}/pulls/{pull_number}/comments/{comment_id}/replies',
      {
        owner,
        repo,
        pull_number: commentTarget.pullNumber,
        comment_id: commentTarget.commentId,
        body
      }
    )
    core.info(
      `Posted translated review comment to ${commentTarget.htmlUrl ?? ''}.`
    )
    return
  }

  await octokit.rest.issues.createComment({
    owner,
    repo,
    issue_number: commentTarget.issueNumber,
    body
  })
  core.info(
    `complete to push translate issue comment: ${body} in ${
      commentTarget.htmlUrl ?? ''
    } `
  )
}

async function modifyTitle(
  issueNumber: number,
  title: string,
  octokit: Octokit
): Promise<void> {
  const {owner, repo} = github.context.repo
  const issueUrl = github.context.payload.issue?.html_url ?? ''
  await octokit.rest.issues.update({
    owner,
    repo,
    issue_number: issueNumber,
    title
  })
  core.info(
    `complete to modify translate issue title: ${title} in ${issueUrl} `
  )
}

if (require.main === module) {
  run()
}

const subjects = {
  issue: {en: 'issue', zh: '此 Issue 已自动翻译为中文'},
  pr: {en: 'pull request', zh: '此 PR 已自动翻译为中文'},
  'issue-comment': {en: 'comment', zh: '此评论已自动翻译为中文'},
  review: {en: 'review', zh: '此审查总评已自动翻译为中文'},
  'review-comment': {en: 'review comment', zh: '此行内评论已自动翻译为中文'}
}

interface Reply {
  kind: keyof typeof subjects
  language: string
  translation: string
  note: string
  source?: string
}

function notice(kind: Reply['kind'], language: string): string {
  const subject = subjects[kind]
  if (/^zh(?:-|$)/iu.test(language)) {
    return `🌐 ${subject.zh}`
  }
  const target = /^en(?:-|$)/iu.test(language) ? ' into English' : ''
  return `🌐 Automatically translated this ${subject.en}${target}`
}

export function formatReply({
  kind,
  language,
  translation,
  note,
  source
}: Reply): string {
  const collapse =
    kind === 'issue' || kind === 'pr' || translation.length > 1000
  const summary = notice(kind, language)
  const message = note || (collapse ? '' : summary)
  const header = [message, source]
    .filter(Boolean)
    .map(line => `> ${line}`)
    .join('\n')
  const content = header ? `${header}\n\n${translation}` : translation
  if (!collapse) return content
  return `<details>\n<summary>${summary}</summary>\n\n${content}\n\n</details>`
}

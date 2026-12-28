interface Reply {
  description: boolean
  language: string
  translation: string
  note: string
  source?: string
}

function summary(language: string): string {
  if (/^zh(?:-|$)/iu.test(language)) return '中文翻译'
  if (/^en(?:-|$)/iu.test(language)) return 'English translation'
  return 'Translation'
}

export function formatReply({
  description,
  language,
  translation,
  note,
  source
}: Reply): string {
  const collapse = description || translation.length > 1000
  const message =
    note || (collapse ? '' : 'Bot automatically translated this content.')
  const header = [message, source]
    .filter(Boolean)
    .map(line => `> ${line}`)
    .join('\n')
  const content = header ? `${header}\n\n${translation}` : translation
  if (!collapse) return content
  return `<details>\n<summary>${summary(
    language
  )}</summary>\n\n${content}\n\n</details>`
}

import {GFM, parser} from '@lezer/markdown'
import translate from 'google-translate-api-x'
import {
  MAX_TRANSLATION_LENGTH,
  splitTranslationText
} from './translation-chunks'

const markdown = parser.configure(GFM)
const protectedNodes = new Set([
  'FencedCode',
  'CodeBlock',
  'InlineCode',
  'Image',
  'URL',
  'Autolink',
  'LinkReference',
  'LinkLabel',
  'LinkTitle',
  'HTMLBlock',
  'HTMLTag',
  'Escape',
  'Entity',
  'HorizontalRule',
  'TableDelimiter',
  'TaskMarker',
  'ProcessingInstruction'
])
const literal = /(?:https?:\/\/|www\.)\S+|@[\w-]+(?:\/[\w-]+)?|(?:\b[\w-]+\/[\w.-]+)?#\d+|\b[\da-f]{7,40}\b|:[\w+-]+:|\r?\n/giu

interface Part {
  text: string
  prose: boolean
}

// Keep exact Markdown source ranges locally. Never ask the translator to
// round-trip placeholders, link destinations or code.
export function parseMarkdown(body: string): {visible: string; parts: Part[]} {
  const parts: Part[] = []
  let substantive = false
  let offset = 0
  let inContent = false
  function keep(text: string): void {
    if (text) parts.push({text, prose: false})
  }
  function addText(raw: string): void {
    const text = raw.trim()
    if (!/\p{L}/u.test(text)) {
      keep(raw)
      return
    }
    keep(raw.slice(0, raw.length - raw.trimStart().length))
    if (inContent) substantive = true
    parts.push({text, prose: true})
    keep(raw.slice(raw.trimEnd().length))
  }
  function gap(end: number): void {
    const raw = body.slice(offset, end)
    let start = 0
    for (let match = literal.exec(raw); match; match = literal.exec(raw)) {
      const index = match.index
      addText(raw.slice(start, index))
      keep(match[0])
      start = index + match[0].length
    }
    addText(raw.slice(start))
    offset = end
  }
  // A block comment may end in the middle of a line. Preserve the prose
  // following it and leave literal comment examples inside code untouched.
  if (body.includes('<!--')) {
    const tree = markdown.parse(body)
    let start = 0
    let cleaned = ''
    for (
      let index = body.indexOf('<!--');
      index >= 0;
      index = body.indexOf('<!--', start)
    ) {
      let node = tree.resolveInner(index, 1)
      while (
        node.parent &&
        !['InlineCode', 'FencedCode', 'CodeBlock'].includes(node.name)
      )
        node = node.parent
      if (node.parent) {
        cleaned += body.slice(start, node.to)
        start = node.to
      } else {
        cleaned += body.slice(start, index)
        const end = body.indexOf('-->', index + 4)
        start = end < 0 ? body.length : end + 3
      }
    }
    body = cleaned + body.slice(start)
  }
  markdown.parse(body).iterate({
    enter(node) {
      const {name, from, to} = node
      if (name === 'Comment' || name === 'CommentBlock') {
        gap(from)
        offset = to
        return false
      }
      if (
        protectedNodes.has(name) ||
        name.endsWith('Mark') ||
        // Shortcut and collapsed references use the visible text as their key.
        (name === 'Link' &&
          !node.node.getChild('URL') &&
          (!node.node.getChild('LinkLabel') || body.slice(to - 2, to) === '[]'))
      ) {
        gap(from)
        keep(body.slice(from, to))
        offset = to
        return false
      }
      if (
        name === 'Paragraph' ||
        name === 'TableCell' ||
        (name === 'Task' && /^\[x\]/iu.test(body.slice(from, from + 3)))
      ) {
        gap(from)
        inContent = true
      }
    },
    leave(node) {
      if (inContent && ['Paragraph', 'Task', 'TableCell'].includes(node.name)) {
        gap(node.to)
        inContent = false
      }
    }
  })
  gap(body.length)
  const visible = substantive
    ? parts
        .filter(part => part.prose)
        .map(part => part.text)
        .join('\n')
    : ''
  return {visible, parts}
}

export async function translateMarkdown(
  parts: Part[],
  to: string
): Promise<string | null> {
  let batch: Part[] = []
  let size = 0
  let changed = false
  const output: Part[] = []
  async function flush(): Promise<void> {
    if (!batch.length) return
    const results = await translate(
      batch.map(part => part.text),
      {to, forceBatch: true, rejectOnPartialFail: true}
    )
    if (results.length !== batch.length)
      throw new Error('Incomplete Markdown translation.')
    for (const [index, part] of batch.entries()) {
      const text = results[index]?.text?.trim()
      if (!text) throw new Error('Empty Markdown translation.')
      if (text.normalize() !== part.text.normalize()) {
        part.text = text
        changed = true
      }
    }
    batch = []
    size = 0
  }
  for (const part of parts) {
    if (!part.prose) {
      output.push(part)
      continue
    }
    for (const {text, separator} of splitTranslationText(part.text)) {
      if (size + text.length > MAX_TRANSLATION_LENGTH || batch.length >= 50)
        await flush()
      const segment = {text, prose: true}
      output.push(segment, {text: separator, prose: false})
      batch.push(segment)
      size += text.length
    }
  }
  await flush()
  return changed ? output.map(part => part.text).join('') : null
}

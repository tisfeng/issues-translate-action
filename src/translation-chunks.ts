/// <reference lib="es2022.intl" />

export const MAX_TRANSLATION_LENGTH = 5000

const sentenceSegmenter = new Intl.Segmenter(undefined, {
  granularity: 'sentence'
})

interface TranslationChunk {
  text: string
  separator: string
  endsWithSentence: boolean
}

export function* splitTranslationText(
  body: string
): IterableIterator<TranslationChunk> {
  const paragraphEnds: number[] = []
  const paragraphBreak = /(?:\r?\n|\r(?!\n))(?:[ \t]*(?:\r?\n|\r(?!\n)))+/gu
  for (
    let match = paragraphBreak.exec(body);
    match;
    match = paragraphBreak.exec(body)
  ) {
    paragraphEnds.push(match.index)
  }

  const sentenceEnds = Array.from(
    sentenceSegmenter.segment(body),
    ({index, segment}) => index + segment.trimEnd().length
  ).reverse()
  paragraphEnds.reverse()

  let start = 0
  while (body.length - start > MAX_TRANSLATION_LENGTH) {
    let limit = start + MAX_TRANSLATION_LENGTH
    // Keep both UTF-16 code units of a supplementary character together.
    if ((body.codePointAt(limit - 1) ?? 0) > 0xffff) {
      limit--
    }

    const paragraphEnd = paragraphEnds.find(end => end > start && end <= limit)
    const sentenceEnd = sentenceEnds.find(end => end > start && end <= limit)
    const whitespace = body.slice(start, limit).search(/\s\S*$/u)
    const end =
      paragraphEnd ??
      sentenceEnd ??
      (whitespace > 0 ? start + whitespace : limit)

    const chunk = body.slice(start, end)
    const text = chunk.trimEnd()
    const followingWhitespace = /^\s*/u.exec(body.slice(end))?.[0] ?? ''
    const separator = chunk.slice(text.length) + followingWhitespace
    yield {text, separator, endsWithSentence: end === sentenceEnd}
    start = end + followingWhitespace.length
  }

  if (start < body.length) {
    const chunk = body.slice(start)
    const text = chunk.trimEnd()
    yield {text, separator: chunk.slice(text.length), endsWithSentence: false}
  }
}

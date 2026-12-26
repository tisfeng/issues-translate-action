import * as core from '@actions/core'
import translate from 'google-translate-api-x'

function responseStatus(error: unknown): number | undefined {
  const status = (error as {cause?: {response?: {status?: unknown}}})?.cause
    ?.response?.status
  return typeof status === 'number' ? status : undefined
}

export function formatTranslationError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  const errorName = error instanceof Error ? error.name : undefined
  const status = responseStatus(error)
  const statusMessage = status === undefined ? '' : `status=${status}`
  const nameMessage = errorName && errorName !== 'Error' ? `${errorName}: ` : ''
  return [statusMessage, `${nameMessage}${message}`].filter(Boolean).join(': ')
}

function requireText(result: {text: string} | null): string {
  if (typeof result?.text !== 'string' || !result.text.trim())
    throw new Error('Translation failed: empty result for a text segment.')
  return result.text
}

async function batch(input: string | string[], to: string): Promise<string[]> {
  const options = {to, forceBatch: true, rejectOnPartialFail: true}
  if (typeof input === 'string')
    return [requireText(await translate(input, options))]

  const results = await translate(input, options)
  if (!Array.isArray(results) || results.length !== input.length)
    throw new Error('Incomplete batch translation.')
  // Iterate the input so missing indices in a sparse response also fail.
  return input.map((_, index) => requireText(results[index]))
}

export async function translateTexts(
  input: string | string[],
  to: string
): Promise<string[]> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await batch(input, to)
    } catch (error) {
      const status = responseStatus(error)
      if (
        status &&
        status >= 400 &&
        status < 500 &&
        status !== 408 &&
        status !== 429
      )
        throw error
      if (attempt === 0) {
        core.warning('Batch translation failed. Retrying in one second.')
        await new Promise(resolve => setTimeout(resolve, 1000))
      }
    }
  }

  // Arrays always use the batch endpoint. Disable the library's automatic
  // return to that endpoint if an individual request fails.
  core.warning('Batch retry failed. Translating one segment at a time.')
  const texts = typeof input === 'string' ? [input] : input
  const output: string[] = []
  for (const text of texts) {
    try {
      output.push(
        requireText(
          await translate(text, {to, forceBatch: false, fallbackBatch: false})
        )
      )
    } catch (error) {
      throw new Error(
        `Single translation failed (${output.length + 1}/${
          texts.length
        }): ${formatTranslationError(error)}`
      )
    }
  }
  return output
}

import * as github from '@actions/github'
import {syncReply} from './sync-reply'
import {parseMarkdown, translateMarkdown} from './pr-markdown'

type Octokit = ReturnType<typeof github.getOctokit>
interface Source {
  body: string
  author: string
  bot: boolean
  state: string
  url: string
}
interface Options {
  pull: number
  review?: number
  login: string
  skipBots: boolean
  note: string
  target: (text: string) => string | null
  sanitize: (text: string) => string
}

async function readSource(
  client: Octokit,
  {pull, review}: Options
): Promise<Source> {
  const params = {...github.context.repo, pull_number: pull}
  if (review !== undefined) {
    const {data} = await client.rest.pulls.getReview({
      ...params,
      review_id: review
    })
    const {owner, repo} = github.context.repo
    const path = new URL(data.pull_request_url).pathname.toLowerCase()
    if (
      data.id !== review ||
      !path.endsWith(`/repos/${owner}/${repo}/pulls/${pull}`.toLowerCase())
    ) {
      throw new Error('Review does not belong to REVIEW_PULL_NUMBER.')
    }
    if (
      !data.submitted_at ||
      !['APPROVED', 'CHANGES_REQUESTED', 'COMMENTED', 'DISMISSED'].includes(
        data.state
      ) ||
      !data.user
    ) {
      throw new Error('Expected a submitted review with an author.')
    }
    return {
      body: data.body ?? '',
      author: data.user.login,
      bot: data.user.type === 'Bot',
      state: data.state,
      url: data.html_url
    }
  }
  const {data} = await client.rest.pulls.get(params)
  if (data.number !== pull || !data.user)
    throw new Error('Invalid pull request.')
  return {
    body: data.body ?? '',
    author: data.user.login,
    bot: data.user.type === 'Bot',
    state: '',
    url: data.html_url
  }
}

function render(source: Source, note: string, translation: string): string {
  const label = source.state ? `Review · ${source.state}` : 'PR description'
  const content =
    translation.length > 1000
      ? `<details>\n<summary>Translation</summary>\n\n${translation}\n\n</details>`
      : translation
  return `> ${note}\n> [${label}](${source.url}) by **${source.author}**\n\n${content}`
}

export async function syncTranslation(
  client: Octokit,
  options: Options
): Promise<void> {
  const {pull, review, login, skipBots, note, target, sanitize} = options
  if (
    ![pull, review ?? 1].every(
      value => Number.isSafeInteger(value) && value > 0
    ) ||
    !login
  )
    throw new Error('Invalid PR translation context.')
  const key = review === undefined ? `pr:${pull}` : `review:${review}`
  const source = await readSource(client, options)
  if (
    source.author.toLowerCase() === login.toLowerCase() ||
    (skipBots && (source.bot || /\[bot\]$/iu.test(source.author)))
  )
    return
  const {visible, parts} = parseMarkdown(source.body)
  const language = visible ? target(visible) : null
  const snapshot = JSON.stringify(source)
  await syncReply(client, {
    key,
    number: pull,
    login,
    protectLegacy: false,
    fingerprint: [snapshot, language, note],
    fresh: async () =>
      JSON.stringify(await readSource(client, options)) === snapshot,
    render: async () => {
      if (!language) return null
      const translated = await translateMarkdown(parts, language)
      return translated ? sanitize(render(source, note, translated)) : undefined
    }
  })
}

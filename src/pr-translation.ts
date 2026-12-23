import * as github from '@actions/github'
import {createHash} from 'crypto'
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

interface Reply {
  id: number
  body: string
}

async function replies(
  client: Octokit,
  options: Options,
  prefix: string
): Promise<Reply[]> {
  const found: Reply[] = []
  const pages = client.paginate.iterator(client.rest.issues.listComments, {
    ...github.context.repo,
    issue_number: options.pull,
    per_page: 100
  })
  for await (const {data} of pages) {
    for (const {id, user, body} of data) {
      if (
        user?.login.toLowerCase() === options.login.toLowerCase() &&
        body?.startsWith(prefix) &&
        /^[a-f0-9]{64} -->\r?\n/u.test(body.slice(prefix.length))
      ) {
        found.push({id, body})
      }
    }
  }
  return found.sort((left, right) => left.id - right.id)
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
  const prefix = `<!-- issues-translate-action:${key}:`
  const repo = github.context.repo
  const source = await readSource(client, options)
  if (
    source.author.toLowerCase() === login.toLowerCase() ||
    (skipBots && (source.bot || /\[bot\]$/iu.test(source.author)))
  )
    return
  const {visible, parts} = parseMarkdown(source.body)
  const language = visible ? target(visible) : null
  const snapshot = JSON.stringify(source)
  const digest = createHash('sha256')
    .update(JSON.stringify([snapshot, language, note]))
    .digest('hex')
  const marker = `${prefix}${digest} -->`
  const existing = await replies(client, options, prefix)
  const current = existing.find(reply => reply.body.startsWith(marker))
  if (current && existing.length === 1) return
  let body = current?.body
  if (language && !body) {
    const translated = await translateMarkdown(parts, language)
    if (!translated) return
    body = `${marker}\n${sanitize(render(source, note, translated))}`
  }
  if (!body && !existing.length) return

  // Re-list after translation and check the canonical source immediately
  // before writing. GitHub issue comments have no atomic upsert.
  const fresh = async (): Promise<boolean> =>
    JSON.stringify(await readSource(client, options)) === snapshot
  let matches = await replies(client, options, prefix)
  if (!(await fresh())) return
  if (body) {
    if (!matches.length) {
      await client.rest.issues.createComment({
        ...repo,
        issue_number: pull,
        body
      })
      matches = await replies(client, options, prefix)
    }
    // Concurrent creators all keep the oldest ID. Update it successfully
    // before removing any redundant translations.
    const first = matches.shift()
    if (first && !first.body.startsWith(marker)) {
      if (!(await fresh())) return
      await client.rest.issues.updateComment({
        ...repo,
        comment_id: first.id,
        body
      })
    }
  }
  for (const match of matches) {
    if (!(await fresh())) return
    await client.rest.issues.deleteComment({...repo, comment_id: match.id})
  }
}

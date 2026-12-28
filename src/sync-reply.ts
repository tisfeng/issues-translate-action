import * as github from '@actions/github'
import {createHash} from 'crypto'

type Octokit = ReturnType<typeof github.getOctokit>
interface Options {
  number: number
  thread?: number
  login: string
  key: string
  fingerprint: unknown[]
  protectLegacy: boolean
  sourceCreatedAt?: string
  fresh: () => Promise<boolean>
  // null removes a stale translation, undefined preserves it on failure.
  render: () => Promise<string | null | undefined>
}

interface Reply {
  id: number
  body: string
}

async function replies(
  client: Octokit,
  options: Options,
  prefix: string
): Promise<{matches: Reply[]; ambiguous: boolean}> {
  let ambiguous = false
  const found: Reply[] = []
  const {number, thread, login, key} = options
  const params = {...github.context.repo, per_page: 100}
  const pages = thread
    ? client.paginate.iterator(client.rest.pulls.listReviewComments, {
        ...params,
        pull_number: number
      })
    : client.paginate.iterator(client.rest.issues.listComments, {
        ...params,
        issue_number: number
      })
  for await (const {data} of pages) {
    for (const comment of data) {
      const {id, user, body} = comment
      if (!body || user?.login.toLowerCase() !== login.toLowerCase()) continue
      if (
        thread &&
        (!('in_reply_to_id' in comment) || comment.in_reply_to_id !== thread)
      )
        continue
      // Earlier workflow_run replies already identify the source, without a digest.
      const legacy =
        thread &&
        body
          .replace(/\r\n/gu, '\n')
          .startsWith(`<!-- issues-translate-action:${key} -->\n`)
      if (
        legacy ||
        (body.startsWith(prefix) &&
          /^[a-f0-9]{64} -->\r?\n/u.test(body.slice(prefix.length)))
      ) {
        found.push({id, body})
      } else if (
        options.protectLegacy &&
        !(
          options.sourceCreatedAt &&
          Date.parse(comment.created_at) < Date.parse(options.sourceCreatedAt)
        ) &&
        !/^<!-- issues-translate-action:(?:(?:pr|review|issue|issue-comment|review-comment):[1-9]\d*:[a-f0-9]{64}|review-comment:[1-9]\d*) -->\r?\n/u.test(
          body
        )
      ) {
        // A reply without a source could be a pre-upgrade translation.
        ambiguous = true
      }
    }
  }
  return {matches: found.sort((left, right) => left.id - right.id), ambiguous}
}

export async function syncReply(
  client: Octokit,
  options: Options
): Promise<'current' | void> {
  const {key, number, thread, fingerprint, fresh, render} = options
  const repo = github.context.repo
  const prefix = `<!-- issues-translate-action:${key}:`
  const digest = createHash('sha256')
    // Refresh existing replies in place when the output format changes.
    .update(JSON.stringify(['layout-v3', ...fingerprint]))
    .digest('hex')
  const marker = `${prefix}${digest} -->`
  const {matches: existing, ambiguous} = await replies(client, options, prefix)
  if (!existing.length && ambiguous) return
  const current = existing.find(reply => reply.body.startsWith(marker))
  if (current && existing.length === 1) return 'current'
  let body = current?.body
  if (!body) {
    const content = await render()
    if (content === undefined) return
    if (content !== null) body = `${marker}\n${content}`
  }
  if (!body && !existing.length) return

  // GitHub has no atomic upsert. Recheck after translation and converge
  // concurrent creators on the oldest matching reply before deleting extras.
  const latest = await replies(client, options, prefix)
  let matches = latest.matches
  if (!(await fresh())) return
  if (body) {
    if (!matches.length) {
      if (latest.ambiguous) return
      if (thread) {
        await client.request(
          'POST /repos/{owner}/{repo}/pulls/{pull_number}/comments/{comment_id}/replies',
          {...repo, pull_number: number, comment_id: thread, body}
        )
      } else {
        await client.rest.issues.createComment({
          ...repo,
          issue_number: number,
          body
        })
      }
      matches = (await replies(client, options, prefix)).matches
    }
    const first = matches.shift()
    if (first && !first.body.startsWith(marker)) {
      if (!(await fresh())) return
      const params = {...repo, comment_id: first.id, body}
      if (thread) await client.rest.pulls.updateReviewComment(params)
      else await client.rest.issues.updateComment(params)
    }
  }
  for (const match of matches) {
    if (!(await fresh())) return
    const params = {...repo, comment_id: match.id}
    if (thread) await client.rest.pulls.deleteReviewComment(params)
    else await client.rest.issues.deleteComment(params)
  }
}

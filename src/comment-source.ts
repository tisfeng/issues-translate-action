import * as github from '@actions/github'

export interface CommentSource {
  createdAt: string
  author: string
  body: string | null
  title: string | null
  thread?: number
}

export async function readCommentSource(
  client: ReturnType<typeof github.getOctokit>,
  kind: 'issue' | 'issue-comment' | 'review-comment',
  number: number,
  id: number
): Promise<CommentSource> {
  if (![number, id].every(value => Number.isSafeInteger(value) && value > 0))
    throw new Error('Invalid translation source.')
  const repo = github.context.repo
  const base = `/repos/${repo.owner}/${repo.repo}`.toLowerCase()
  if (kind === 'issue') {
    const {data} = await client.rest.issues.get({...repo, issue_number: number})
    if (data.number !== number || data.pull_request || !data.user)
      throw new Error('Invalid issue.')
    return {
      createdAt: data.created_at,
      author: data.user.login,
      body: data.body ?? null,
      title: data.title
    }
  }
  const params = {...repo, comment_id: id}
  if (kind === 'issue-comment') {
    const {data} = await client.rest.issues.getComment(params)
    if (
      data.id !== id ||
      !data.user ||
      !new URL(data.issue_url).pathname
        .toLowerCase()
        .endsWith(`${base}/issues/${number}`)
    )
      throw new Error('Invalid issue comment.')
    return {
      createdAt: data.created_at,
      author: data.user.login,
      body: data.body ?? null,
      title: null
    }
  }
  const {data} = await client.rest.pulls.getReviewComment(params)
  if (
    data.id !== id ||
    !new URL(data.pull_request_url).pathname
      .toLowerCase()
      .endsWith(`${base}/pulls/${number}`)
  )
    throw new Error('The review comment does not belong to REVIEW_PULL_NUMBER.')
  return {
    createdAt: data.created_at,
    author: data.user.login,
    body: data.body,
    title: null,
    thread: data.in_reply_to_id ?? id
  }
}

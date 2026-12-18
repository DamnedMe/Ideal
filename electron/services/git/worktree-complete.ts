// "Complete worktree" without the dialog: the flow of src/components/worktree/CompleteWorktreeDialog.tsx
// run in main, for the MCP agent (worktree_complete) and the eco_ phone. Stage everything, commit,
// push the branch, merge its base (the parent while stacked, develop otherwise), push again, open
// the pull request when Azure DevOps is set up, then remove the worktree once nothing is left only
// on it. A merge conflict stops the flow with the files: resolve, then call it again (a clean tree
// skips the commit, a PR already open is reused by the caller passing createPr false).
// ponytail: mirrors CompleteWorktreeDialog.run/afterPr; a fix there belongs here too
// No electron import.
import type { GitService } from './git.service'
import type { WorktreeService, RemoveResult } from './worktree.service'

/** Work item id of `feature/<id>` / `bugfix/<id>-text` (src/components/worktree/worktree-cleanup.ts pbiIdFromBranch). */
function pbiIdFromBranch(branch: string): number | null {
  const m = /(?:^|\/)(?:feature|bugfix)\/(\d+)/i.exec(branch)
  return m ? Number(m[1]) : null
}

export interface WorktreePrRequest {
  sourceRef: string
  targetRef: string
  title: string
  description: string
  autoComplete: boolean
  workItemIds?: number[]
}

export interface WorktreePrResult {
  id: number
  title: string
  mode: 'autocomplete' | 'completed' | 'open'
  url: string
}

export interface CompleteDeps {
  git: Pick<GitService, 'status' | 'stageAll' | 'commit' | 'pushWithUpstream' | 'fetch' | 'merge' | 'push' | 'pushBranch' | 'currentBranch'>
  worktree: Pick<WorktreeService, 'list' | 'stack' | 'clearLink' | 'retargetChildren' | 'removeSafe'>
  /** opens the PR on the folder's Azure DevOps repository; a string says why it cannot */
  createPr?: (repoPath: string, req: WorktreePrRequest) => Promise<WorktreePrResult | string>
}

export interface CompleteOptions {
  /** any folder of the repository: the main checkout is looked up */
  repoPath: string
  worktreePath: string
  /** commit (and PR) title; the branch's work item `#<id>` is prefixed when missing */
  message: string
  /** open the pull request (default true) */
  createPr?: boolean
  autoComplete?: boolean
  /** remove the worktree at the end: 'auto' (default) once the PR is open, true also without a PR, false never */
  remove?: boolean | 'auto'
}

export interface CompleteStep {
  step: 'stage' | 'commit' | 'push' | 'fetch' | 'merge' | 'pushAfterMerge' | 'pullRequest' | 'remove'
  status: 'ok' | 'skipped' | 'error' | 'warn'
  detail?: string
}

export interface CompleteResult {
  ok: boolean
  branch: string
  target: string
  steps: CompleteStep[]
  conflicts?: string[]
  pr?: WorktreePrResult
  removed: boolean
  /** the main checkout: Ideal selects it when the removed worktree was the selected one */
  mainPath: string
}

const samePath = (a: string, b: string) =>
  a.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() === b.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()

/** `#<id> : message` when the branch carries a work item and the message names none. */
export function completeMessage(message: string, branch: string): string {
  const id = pbiIdFromBranch(branch)
  const text = message.trim()
  return id !== null && !/#\d+|AB#\d+/i.test(text) ? `#${id} : ${text}` : text
}

/** Every `#<id>` of the message, else the branch's work item. */
export function workItemIdsOf(message: string, branch: string): number[] {
  const ids = new Set<number>()
  for (const m of message.matchAll(/#(\d+)/g)) ids.add(parseInt(m[1], 10))
  const fromBranch = pbiIdFromBranch(branch)
  if (ids.size === 0 && fromBranch !== null) ids.add(fromBranch)
  return [...ids]
}

export async function completeWorktree(deps: CompleteDeps, opts: CompleteOptions): Promise<CompleteResult> {
  const { git, worktree } = deps
  if (!opts.message.trim()) throw new Error('messaggio di commit vuoto')
  const entries = await worktree.list(opts.repoPath)
  const mainPath = entries[0]?.path ?? opts.repoPath
  const entry = entries.find(e => samePath(e.path, opts.worktreePath))
  if (!entry) throw new Error(`"${opts.worktreePath}" non è un worktree di questo repository`)
  if (entry === entries[0] || entry.bare) throw new Error('il checkout principale non si chiude: scegli un worktree')
  const branch = await git.currentBranch(entry.path)
  if (!branch) throw new Error('HEAD detached: il worktree non ha un branch')

  const stack = (await worktree.stack(mainPath).catch(() => [])).find(i => i.branch === branch)
  const stackedOpen = stack?.state === 'open'
  const target = stackedOpen ? stack.parent : 'develop'
  const mergeRef = stackedOpen ? stack.mergeRef : 'origin/develop'
  const title = completeMessage(opts.message, branch)
  const steps: CompleteStep[] = []
  const result = (ok: boolean, extra: Partial<CompleteResult> = {}): CompleteResult =>
    ({ ok, branch, target, steps, removed: false, mainPath, ...extra })

  // 1–2. stage + commit (a clean tree, e.g. a second run after the conflicts, has nothing to commit)
  await git.stageAll(entry.path)
  steps.push({ step: 'stage', status: 'ok' })
  const status = await git.status(entry.path)
  if (status.staged.length > 0 || status.created.length > 0 || status.deleted.length > 0 || status.modified.length > 0) {
    await git.commit(entry.path, title)
    steps.push({ step: 'commit', status: 'ok', detail: title })
  } else {
    steps.push({ step: 'commit', status: 'skipped', detail: 'niente da committare' })
  }

  // 3–4. publish the branch, then read the base
  await git.pushWithUpstream(entry.path)
  steps.push({ step: 'push', status: 'ok' })
  await git.fetch(entry.path)
  steps.push({ step: 'fetch', status: 'ok' })

  // 5. merge the base into the branch: conflicts stop here, nothing else is touched
  const merge = await git.merge(entry.path, mergeRef)
  if (!merge.ok) {
    steps.push({ step: 'merge', status: 'error', detail: merge.conflicts.length ? `conflitti: ${merge.conflicts.join(', ')}` : merge.message.slice(0, 300) })
    return result(false, { conflicts: merge.conflicts })
  }
  steps.push({ step: 'merge', status: 'ok', detail: mergeRef })

  // 6. push again (and the parent: a stacked PR targets it)
  await git.push(entry.path)
  if (stackedOpen) await git.pushBranch(entry.path, target)
  steps.push({ step: 'pushAfterMerge', status: 'ok' })

  // 7. pull request
  let pr: WorktreePrResult | undefined
  if (opts.createPr === false) {
    steps.push({ step: 'pullRequest', status: 'skipped', detail: 'non richiesta' })
  } else if (!deps.createPr) {
    steps.push({ step: 'pullRequest', status: 'warn', detail: 'Azure DevOps non disponibile: PR non creata' })
  } else {
    const ids = workItemIdsOf(title, branch)
    const out = await deps.createPr(entry.path, {
      sourceRef: branch,
      targetRef: target,
      title,
      description: `Automatic PR from worktree complete flow.\n\n${title}`,
      autoComplete: !!opts.autoComplete,
      ...(ids.length ? { workItemIds: ids } : {})
    }).catch((e: unknown) => (e as Error)?.message || String(e))
    if (typeof out === 'string') steps.push({ step: 'pullRequest', status: 'warn', detail: `PR non creata: ${out}` })
    else {
      pr = out
      steps.push({ step: 'pullRequest', status: 'ok', detail: `PR #${out.id} ${out.mode === 'completed' ? 'completata' : out.mode === 'autocomplete' ? 'in autocomplete' : 'aperta'}` })
      // the parent is in develop already: the stack link has done its job
      if (stack && target === 'develop') await worktree.clearLink(mainPath, branch).catch(() => {})
    }
  }

  // 8. remove: only what removeSafe accepts (clean tree, every commit pushed)
  const wantRemove = opts.remove === true || ((opts.remove ?? 'auto') === 'auto' && !!pr)
  let removed = false
  if (!wantRemove) {
    steps.push({ step: 'remove', status: 'skipped', detail: opts.remove === false ? 'non richiesta' : 'worktree tenuto: nessuna PR aperta' })
  } else if ((await worktree.stack(mainPath).catch(() => [])).some(i => i.parent === branch)) {
    steps.push({ step: 'remove', status: 'skipped', detail: 'worktree tenuto: ha worktree impilati sopra' })
  } else {
    const res: RemoveResult = await worktree.removeSafe(mainPath, entry.path)
    removed = res.ok
    steps.push(res.ok
      ? { step: 'remove', status: res.warning ? 'warn' : 'ok', ...(res.warning ? { detail: res.warning } : {}) }
      : { step: 'remove', status: 'warn', detail: `worktree non rimosso: ${res.error ?? 'rimozione fallita'}` })
  }
  return result(true, { ...(pr ? { pr } : {}), removed })
}

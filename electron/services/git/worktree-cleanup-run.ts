// "Clean up worktrees" without the dialog: src/components/worktree/WorktreeCleanupDialog.tsx run in
// main, for the MCP agent (worktree_cleanup_scan / worktree_cleanup) and the eco_ phone. Same rules
// (classifyCleanup): never the main checkout, uncommitted changes or commits on no remote; a worktree
// is proposed when its work item is Done/Closed/Removed or its work is already in the parent branch.
// The removal re-checks everything right before deleting (removeSafe) and brings the worktrees
// stacked on a removed one back to develop.
// ponytail: mirrors WorktreeCleanupDialog's load/removeSelected; a fix there belongs here too
// No electron import.
import type { WorktreeService } from './worktree.service'
import {
  classifyCleanup, folderKind, pbiIdFromBranch, DEFAULT_WORKTREE_LAYOUT, type CleanupVerdict
} from '../../../src/components/worktree/worktree-cleanup'

export interface CleanupDeps {
  worktree: Pick<WorktreeService, 'list' | 'overview' | 'stack' | 'removeSafe' | 'retargetChildren'>
  /** work item id → state on the folder's Azure DevOps project; a string says why they are unknown */
  workItemStates?: (repoPath: string, ids: number[]) => Promise<Map<number, string> | string>
}

export interface CleanupRow {
  path: string
  branch: string
  workItem: number | null
  /** ADO state; null = id not found, absent = not verifiable */
  workItemState?: string | null
  /** remove: proposed; maybe: probably done, check first; keep: still in use */
  verdict: CleanupVerdict
  /** a safety rule holds it: it cannot be removed */
  locked: boolean
  reasons: string[]
  /** worktrees stacked on it: they go back to develop when it is removed */
  children: string[]
}

export interface CleanupScan {
  rows: CleanupRow[]
  /** why the work item states could not be read */
  adoError?: string
}

export interface CleanupRunResult {
  removed: { path: string; branch: string; warning?: string }[]
  failed: { path: string; branch: string; error: string }[]
  /** branches stacked on a removed worktree, now on develop */
  retargeted: string[]
}

const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
const ORDER: Record<CleanupVerdict, number> = { remove: 0, maybe: 1, keep: 2 }

export async function scanCleanup(deps: CleanupDeps, repoPath: string): Promise<CleanupScan> {
  const [overview, stack, list] = await Promise.all([
    deps.worktree.overview(repoPath, { localOnly: true }),
    deps.worktree.stack(repoPath).catch(() => []),
    deps.worktree.list(repoPath)
  ])
  // git lists the main checkout first, wherever the worktrees live
  const main = list[0] && !list[0].bare ? list[0].path : null
  const candidates = overview.filter(o => !main || norm(o.path) !== norm(main))
  const idOf = (o: { path: string; branch: string }) =>
    folderKind(o.path, main ?? repoPath, DEFAULT_WORKTREE_LAYOUT)?.id ?? pbiIdFromBranch(o.branch)
  const ids = candidates.map(idOf).filter((id): id is number => id !== null)
  let states: Map<number, string> | null = null
  let adoError: string | undefined
  if (deps.workItemStates && ids.length > 0) {
    const out = await deps.workItemStates(repoPath, ids).catch((e: unknown) => (e as Error)?.message || String(e))
    if (typeof out === 'string') adoError = out
    else states = out
  }
  const rows: CleanupRow[] = candidates.map(o => {
    const id = idOf(o)
    const state = states && id !== null ? (states.get(id) ?? null) : undefined
    return {
      path: o.path,
      branch: o.branch,
      workItem: id,
      ...(state !== undefined ? { workItemState: state } : {}),
      children: stack.filter(i => i.parent === o.branch).map(i => i.branch),
      ...classifyCleanup({
        isMain: false,
        branch: o.branch,
        dirty: o.dirty,
        localOnly: o.localOnly,
        pbiState: state,
        stackState: stack.find(i => i.branch === o.branch)?.state,
        upstream: o.upstream,
        upstreamGone: o.upstreamGone,
        unmerged: o.unmerged
      })
    }
  })
  const rank = (r: CleanupRow) => (r.locked ? 3 : ORDER[r.verdict])
  rows.sort((a, b) => rank(a) - rank(b) || a.branch.localeCompare(b.branch))
  return { rows, ...(adoError ? { adoError } : {}) }
}

/**
 * Removes `paths` (default: every worktree the scan proposes, verdict "remove"). A path the scan
 * locks, or that is not a worktree of the repository, is refused without touching anything.
 */
export async function runCleanup(deps: CleanupDeps, repoPath: string, paths?: string[]): Promise<CleanupRunResult & { scan: CleanupScan }> {
  const scan = await scanCleanup(deps, repoPath)
  const main = (await deps.worktree.list(repoPath))[0]?.path ?? repoPath
  const result: CleanupRunResult = { removed: [], failed: [], retargeted: [] }
  const targets = paths
    ? paths.map(p => {
      const row = scan.rows.find(r => norm(r.path) === norm(p))
      if (!row) result.failed.push({ path: p, branch: '', error: 'non è un worktree rimovibile di questo repository' })
      else if (row.locked) result.failed.push({ path: row.path, branch: row.branch, error: row.reasons.join(', ') })
      return row && !row.locked ? row : null
    }).filter((r): r is CleanupRow => !!r)
    : scan.rows.filter(r => r.verdict === 'remove' && !r.locked)
  for (const row of targets) {
    try {
      // re-checks clean + no local-only commits right before deleting
      const res = await deps.worktree.removeSafe(main, row.path)
      if (!res.ok) {
        result.failed.push({ path: row.path, branch: row.branch, error: res.error || 'rimozione fallita' })
        continue
      }
      result.removed.push({ path: row.path, branch: row.branch, ...(res.warning ? { warning: res.warning } : {}) })
      // after the removal, so a refused one keeps its children linked
      if (row.children.length > 0) result.retargeted.push(...await deps.worktree.retargetChildren(main, row.branch).catch(() => [] as string[]))
    } catch (e) {
      result.failed.push({ path: row.path, branch: row.branch, error: (e as Error)?.message || 'rimozione fallita' })
    }
  }
  return { ...result, scan }
}

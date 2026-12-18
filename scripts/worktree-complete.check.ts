// Self-check for the worktree tools of the MCP agent and the phone (electron/services/remote/commands.ts
// worktree.add / worktree.complete / worktree.cleanup, worktree-complete.ts, worktree-cleanup-run.ts) on real git
// repositories: create with the default folder and select it, close with commit + push + merge of
// develop + PR (a fake Azure DevOps) + removal, a merge conflict that stops the flow, a stacked
// worktree whose PR targets its parent, the cleanup of the useless ones.
// Run: node --experimental-strip-types scripts/worktree-complete.check.ts
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { mkdtempSync, writeFileSync, existsSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import ts from 'typescript'

registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context)
    } catch (e) {
      if (/^\.\.?\//.test(specifier) && !/\.[cm]?[jt]s$/.test(specifier)) return next(`${specifier}.ts`, context)
      throw e
    }
  },
  load(url, context, next) {
    if (!/\/electron\/.*\.ts$/.test(url)) return next(url, context)
    const { outputText } = ts.transpileModule(readFileSync(fileURLToPath(url), 'utf-8'), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
    })
    return { format: 'module', source: outputText, shortCircuit: true }
  }
})
const { RemoteCommands, remoteScopeFor } = await import('../electron/services/remote/commands.ts')
const { PairingService } = await import('../electron/services/remote/auth/pairing.ts')
const { WorkspaceState } = await import('../electron/services/remote/workspace-state.ts')
const { GitService } = await import('../electron/services/git/git.service.ts')
const { DiffService } = await import('../electron/services/git/diff.service.ts')
const { WorktreeService } = await import('../electron/services/git/worktree.service.ts')
const { completeMessage, workItemIdsOf } = await import('../electron/services/git/worktree-complete.ts')

setTimeout(() => { console.error('worktree complete check: hard timeout'); process.exit(2) }, 60000).unref()

// ── pure rules ──
assert.equal(completeMessage(' login fix ', 'feature/1234'), '#1234 : login fix')
assert.equal(completeMessage('login #99', 'feature/1234'), 'login #99', 'a message naming a work item is kept')
assert.equal(completeMessage('chore', 'release/2024.11'), 'chore')
assert.deepEqual(workItemIdsOf('#1 : a #2', 'feature/3'), [1, 2])
assert.deepEqual(workItemIdsOf('x', 'bugfix/7-login'), [7])
assert.equal(remoteScopeFor('worktree.complete'), 'git')

// ── repository with a remote ──
const root = mkdtempSync(join(tmpdir(), 'ideal-wt-complete-'))
const remote = join(root, 'remote.git')
const repo = join(root, 'repo')
const other = join(root, 'other')
const run = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, windowsHide: true }).toString()
const identity = (cwd: string) => { run(cwd, ['config', 'user.email', 'test@test.local']); run(cwd, ['config', 'user.name', 'test']) }
run(root, ['init', '--bare', '-q', remote])
run(root, ['clone', '-q', remote, repo])
identity(repo)
writeFileSync(join(repo, 'a.txt'), 'a\n')
writeFileSync(join(repo, 'shared.txt'), 'base\n')
run(repo, ['add', '.'])
run(repo, ['commit', '-q', '-m', 'init'])
run(repo, ['branch', '-M', 'develop'])
run(repo, ['push', '-q', '-u', 'origin', 'develop'])
run(root, ['clone', '-q', '-b', 'develop', remote, other])
identity(other)
/** someone else moves develop on the remote */
const pushDevelop = (file: string, content: string) => {
  run(other, ['pull', '-q'])
  writeFileSync(join(other, file), content)
  run(other, ['commit', '-q', '-am', `develop: ${file}`])
  run(other, ['push', '-q'])
}

const workspace = new WorkspaceState()
workspace.update({ repoPath: repo })
const applied: { type: string; path?: string }[] = []
const apply = workspace.apply.bind(workspace)
workspace.apply = (change) => { applied.push(change as { type: string; path?: string }); return apply(change) }
const prs: Record<string, unknown>[] = []
const adoStates: Record<number, string> = { 900: 'Done', 77: 'Active' }
const release = {
  workItemStates: async (_repoPath: string, ids: number[]) => new Map(ids.filter(id => id in adoStates).map(id => [id, adoStates[id]])),
  worktreePr: async (_repoPath: string, req: Record<string, unknown>) => {
    prs.push(req)
    return { id: 40 + prs.length, title: String(req.title), mode: 'open' as const, url: 'https://dev.azure.com/x' }
  }
}
const commands = new RemoteCommands({
  git: new GitService(),
  worktree: new WorktreeService(),
  diff: new DiffService(),
  sql: {} as never,
  workspace,
  pairing: new PairingService(),
  appVersion: '0',
  platform: process.platform,
  getSqlConnections: () => [],
  release: release as never
})
const device = { id: 'mcp-agent', name: 'Agente MCP', platform: 'mcp', scopes: ['view', 'edit', 'git'] as never, createdAt: 0, lastSeen: null }
const exec = (cmd: string, args: Record<string, unknown>) => commands.execute(cmd, args, device) as Promise<any>
/** what the MCP server does without "also confirm in Ideal": run again with the challenge */
const confirmed = async (cmd: string, args: Record<string, unknown>) => {
  try {
    return await exec(cmd, args)
  } catch (e) {
    const err = e as { code?: string; challenge?: { id: string } }
    assert.equal(err.code, 'confirmation_required', `${cmd}: ${(e as Error).message}`)
    return exec(cmd, { ...args, confirm: err.challenge!.id })
  }
}

// ── create: default folder <main>/.worktrees/<branch>, selected in Ideal ──
const created = await exec('worktree.add', { branch: 'feature/1234', select: true })
const wt = join(repo, '.worktrees', 'feature', '1234')
assert.deepEqual(created, { path: wt, branch: 'feature/1234', base: 'origin/develop', selected: true })
assert.ok(existsSync(join(wt, 'a.txt')))
assert.equal(workspace.get().selectedWorktree, wt, 'the new worktree is selected')
assert.deepEqual(applied.at(-1), { type: 'workspace.openWorktree', path: wt })
await assert.rejects(() => exec('worktree.add', { branch: '--upload-pack=x' }), /Branch non valido/)

// ── close: develop moved meanwhile, the work goes in with a merge ──
pushDevelop('a.txt', 'a from develop\n')
writeFileSync(join(wt, 'feature.txt'), 'feature\n')
const done = await confirmed('worktree.complete', { repoPath: wt, message: 'login fix', autoComplete: true })
assert.equal(done.ok, true, JSON.stringify(done.steps))
assert.deepEqual(done.steps.map((s: { step: string; status: string }) => `${s.step}:${s.status}`),
  ['stage:ok', 'commit:ok', 'push:ok', 'fetch:ok', 'merge:ok', 'pushAfterMerge:ok', 'pullRequest:ok', 'remove:ok'])
assert.deepEqual(prs[0], {
  sourceRef: 'feature/1234', targetRef: 'develop', title: '#1234 : login fix',
  description: 'Automatic PR from worktree complete flow.\n\n#1234 : login fix', autoComplete: true, workItemIds: [1234]
})
assert.equal(done.pr.id, 41)
assert.equal(done.removed, true)
assert.equal(existsSync(wt), false, 'the worktree folder is gone')
const pushed = run(repo, ['log', '--format=%s', 'origin/feature/1234'])
assert.match(pushed, /#1234 : login fix/, 'the commit is on the remote')
assert.match(pushed, /Merge remote-tracking branch 'origin\/develop'/, 'develop was merged into the branch')
assert.equal(workspace.get().selectedWorktree, repo, 'Ideal is back on the main checkout')

// ── conflict: nothing after the merge runs, the files are returned; a second call finishes ──
await exec('worktree.add', { branch: 'bugfix/77-shared', select: true })
const wt2 = join(repo, '.worktrees', 'bugfix', '77-shared')
pushDevelop('shared.txt', 'develop side\n')
writeFileSync(join(wt2, 'shared.txt'), 'bugfix side\n')
const stopped = await confirmed('worktree.complete', { repoPath: wt2, message: 'shared' })
assert.equal(stopped.ok, false)
assert.deepEqual(stopped.conflicts, ['shared.txt'])
assert.equal(stopped.steps.at(-1).step, 'merge')
assert.equal(prs.length, 1, 'no PR with conflicts')
assert.ok(existsSync(wt2), 'the worktree is kept')
writeFileSync(join(wt2, 'shared.txt'), 'both sides\n')
const resumed = await confirmed('worktree.complete', { repoPath: wt2, message: 'shared', remove: false })
assert.equal(resumed.ok, true, JSON.stringify(resumed.steps))
assert.equal(resumed.steps.find((s: { step: string }) => s.step === 'commit').status, 'ok', 'the resolution is committed')
assert.equal(prs[1].title, '#77 : shared')
assert.equal(resumed.removed, false, 'remove: false keeps it')
assert.ok(existsSync(wt2))

// ── stacked: the PR targets the parent, which is pushed too; no ADO → worktree kept ──
await exec('worktree.add', { branch: 'feature/500', select: false })
const parent = join(repo, '.worktrees', 'feature', '500')
writeFileSync(join(parent, 'p.txt'), 'p\n')
run(parent, ['add', '.'])
run(parent, ['commit', '-q', '-m', 'parent work'])
await exec('worktree.add', { branch: 'feature/501', base: 'feature/500', select: false })
const child = join(repo, '.worktrees', 'feature', '501')
writeFileSync(join(child, 'c.txt'), 'c\n')
const noAdo = new RemoteCommands({
  git: new GitService(), worktree: new WorktreeService(), diff: new DiffService(), sql: {} as never, workspace,
  pairing: new PairingService(), appVersion: '0', platform: process.platform, getSqlConnections: () => []
})
const ask = await noAdo.execute('worktree.complete', { worktreePath: child, message: 'child' }, device).catch((e: { challenge: { id: string } }) => e)
const stacked = await noAdo.execute('worktree.complete', { worktreePath: child, message: 'child', confirm: (ask as { challenge: { id: string } }).challenge.id }, device) as any
assert.equal(stacked.ok, true, JSON.stringify(stacked.steps))
assert.equal(stacked.target, 'feature/500')
assert.match(stacked.steps.find((s: { step: string }) => s.step === 'pullRequest').detail, /Azure DevOps non disponibile/)
assert.equal(stacked.removed, false, 'no PR: the worktree stays')
assert.match(run(repo, ['ls-remote', 'origin', 'feature/500']), /refs\/heads\/feature\/500/, 'the parent is published for the PR')

// the main checkout cannot be closed
await assert.rejects(() => confirmed('worktree.complete', { worktreePath: repo, message: 'x' }), /checkout principale/)

// ── cleanup: work item Done → proposed and deleted; dirty → locked; work item Active → kept ──
await exec('worktree.add', { branch: 'feature/900', select: true })
const done900 = join(repo, '.worktrees', 'feature', '900')
writeFileSync(join(done900, 'n.txt'), 'n\n')
run(done900, ['add', '.'])
run(done900, ['commit', '-q', '-m', '900'])
run(done900, ['push', '-q', '-u', 'origin', 'feature/900'])
await exec('worktree.add', { branch: 'feature/901', select: false })
const dirty901 = join(repo, '.worktrees', 'feature', '901')
writeFileSync(join(dirty901, 'wip.txt'), 'wip\n')
const scan = await exec('worktree.cleanupScan', { repoPath: repo })
const row = (branch: string) => scan.rows.find((r: { branch: string }) => r.branch === branch)
assert.equal(scan.rows.some((r: { path: string }) => r.path === repo), false, 'the main checkout is never listed')
assert.deepEqual([row('feature/900').verdict, row('feature/900').locked, row('feature/900').workItemState], ['remove', false, 'Done'])
assert.equal(row('feature/901').locked, true)
assert.match(row('feature/901').reasons[0], /uncommitted/)
assert.deepEqual([row('bugfix/77-shared').verdict, row('bugfix/77-shared').workItemState], ['keep', 'Active'])
assert.equal(scan.rows[0].branch, 'feature/900', 'the proposed ones come first')
const cleaned = await confirmed('worktree.cleanup', { repoPath: repo })
assert.deepEqual(cleaned.removed.map((r: { branch: string }) => r.branch), ['feature/900'], 'only the proposed one goes')
assert.deepEqual(cleaned.failed, [])
assert.equal(existsSync(done900), false)
assert.ok(existsSync(dirty901) && existsSync(wt2))
assert.equal(workspace.get().selectedWorktree, repo, 'the deleted worktree was selected: back to the main checkout')
const refused = await confirmed('worktree.cleanup', { repoPath: repo, paths: [dirty901] })
assert.deepEqual([refused.removed.length, refused.failed[0].branch], [0, 'feature/901'], 'a locked worktree is refused')
assert.ok(existsSync(join(dirty901, 'wip.txt')))
await assert.rejects(() => confirmed('worktree.cleanup', { repoPath: repo, paths: [join(root, 'elsewhere')] }), /fuori/)
// an explicit "keep" (work item Active, everything pushed) can be deleted when the user picks it
const picked = await confirmed('worktree.cleanup', { repoPath: repo, paths: [wt2] })
assert.deepEqual(picked.removed.map((r: { branch: string }) => r.branch), ['bugfix/77-shared'])

rmSync(root, { recursive: true, force: true })
console.log('ok — worktree complete and cleanup')

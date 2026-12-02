import { execFile } from 'node:child_process';
import { cp, mkdir, readdir, rm, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
                                                     

const execFileAsync = promisify(execFile);

const SKIP_COPY_DIRS = new Set([
  '.git',
  'node_modules',
  '.dsh-swarm',
  '.next',
  'dist',
  'build',
  'target',
  '.turbo',
]);

async function runGit(args          , cwd        )                                              {
  const res = await execFileAsync('git', args, {
    cwd,
    windowsHide: true,
    timeout: 60_000,
    maxBuffer: 8 * 1024 * 1024,
  });
  return { stdout: res.stdout.trim(), stderr: res.stderr.trim() };
}

async function detectGitRoot(cwd        )                              {
  try {
    const { stdout } = await runGit(['rev-parse', '--show-toplevel'], cwd);
    return stdout ? resolve(stdout) : undefined;
  } catch {
    return undefined;
  }
}

async function copyWorkspaceFiltered(srcDir        , destDir        )                {
  await mkdir(destDir, { recursive: true });
  const entries = await readdir(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    if (SKIP_COPY_DIRS.has(entry.name)) continue;
    const srcPath = join(srcDir, entry.name);
    const destPath = join(destDir, entry.name);
    if (entry.isDirectory()) {
      await copyWorkspaceFiltered(srcPath, destPath);
    } else if (entry.isFile()) {
      await cp(srcPath, destPath, { force: true });
    }
  }
}

                                       
                        
                          
                      
               
 

export async function provisionWorkerWorkspace(options   
                           
                  
                         
                     
 )                                {
  const { mode, baseCwd, workspacesRoot, workerName } = options;
  const resolvedBase = resolve(baseCwd);

  if (mode === 'inherit') {
    return {
      workspacePath: resolvedBase,
      ownedWorkspace: false,
      note: `Sharing workspace at ${resolvedBase}`,
    };
  }

  await mkdir(workspacesRoot, { recursive: true });
  const targetRoot = resolve(workspacesRoot, workerName);
  await rm(targetRoot, { recursive: true, force: true });

  const gitRoot = await detectGitRoot(resolvedBase);
  const branchName = `swarm/${workerName}`;

  if (gitRoot !== undefined) {
    try {
      const cloneArgs =
        mode === 'share'
          ? ['clone', '--local', gitRoot, targetRoot]
          : ['clone', '--no-hardlinks', gitRoot, targetRoot];
      await runGit(cloneArgs, workspacesRoot);
      await runGit(['checkout', '-B', branchName], targetRoot);

      const relSubdir = relative(gitRoot, resolvedBase);
      const workerCwd =
        relSubdir && !relSubdir.startsWith('..') && !isAbsolute(relSubdir)
          ? resolve(targetRoot, relSubdir)
          : targetRoot;

      const exists = await stat(workerCwd).then(
        () => true,
        () => false,
      );
      return {
        workspacePath: exists ? workerCwd : targetRoot,
        ownedWorkspace: true,
        branchName,
        note:
          mode === 'share'
            ? `Working copy cloned from ${gitRoot} HEAD on branch "${branchName}" at ${exists ? workerCwd : targetRoot}`
            : `Isolated git clone on branch "${branchName}" at ${exists ? workerCwd : targetRoot}`,
      };
    } catch {
      // Fall back to filtered directory copy if git clone fails (e.g. empty repo with 0 commits)
    }
  }

  await copyWorkspaceFiltered(resolvedBase, targetRoot);
  return {
    workspacePath: targetRoot,
    ownedWorkspace: true,
    note: `Isolated directory copy of ${resolvedBase} at ${targetRoot}`,
  };
}

export async function cleanupWorkerWorkspace(
  workspacesRoot        ,
  workspacePath        ,
  ownedWorkspace         ,
)                {
  if (!ownedWorkspace) return;
  const root = resolve(workspacesRoot);
  const target = resolve(workspacePath);
  const rootPrefix = root.endsWith(sep) ? root.toLowerCase() : (root + sep).toLowerCase();

  // Walk up to the direct child directory under workspacesRoot if workerCwd was a nested subdir
  if (!target.toLowerCase().startsWith(rootPrefix)) return;
  const rel = relative(root, target);
  const topSegment = rel.split(/[\\/]/)[0];
  if (!topSegment || topSegment === '.' || topSegment === '..') return;
  const containerDir = resolve(root, topSegment);
  await rm(containerDir, { recursive: true, force: true });
}


//# sourceURL=host\workspace.js
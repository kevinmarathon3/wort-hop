import { execFile, spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { ID, validateEntry, validateFamily } from '../dist/family-hub/model.mjs';
import { HubError, MAX_ENTRIES, MAX_FILE_BYTES } from '../dist/family-hub/github.mjs';

const exec = promisify(execFile);
const BRANCH = 'refs/heads/main';
const TRACKING = 'refs/remotes/origin/main';
const BLOB = /^[a-f0-9]{40}$/;
const ENTRY_PATH = /^entries\/([a-f0-9-]+)\.json$/;

async function gitInput(repo, env, args, input) {
  const child = spawn('git', ['-C', repo, ...args], { env, stdio: ['pipe', 'pipe', 'ignore'] });
  child.stdin.on('error', () => {});
  child.stdin.end(input);
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', code => code === 0 ? resolve() : reject(new HubError('githubError')));
  });
  return output.trim();
}

function recordPath(id) {
  if (typeof id !== 'string' || !ID.test(id)) throw new HubError('invalidEntry', 400);
  return 'entries/' + id + '.json';
}

function checkSha(value, optional = false) {
  if ((optional && value === undefined) || (typeof value === 'string' && BLOB.test(value))) return;
  throw new HubError('invalidEntry', 400);
}

function json(value) {
  const content = JSON.stringify(value, null, 2) + '\n';
  if (Buffer.byteLength(content) > MAX_FILE_BYTES) throw new HubError('tooLarge', 413);
  return content;
}

export async function createGitStore({ remote, privateKey, knownHosts, temporaryDirectory = tmpdir() }) {
  const root = await mkdtemp(join(temporaryDirectory, 'family-hub-git-'));
  const env = {
    ...process.env, LC_ALL: 'C', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_TERMINAL_PROMPT: '0', GIT_AUTHOR_NAME: 'Family Hub', GIT_COMMITTER_NAME: 'Family Hub',
    GIT_AUTHOR_EMAIL: 'family-hub@users.noreply.github.com',
    GIT_COMMITTER_EMAIL: 'family-hub@users.noreply.github.com'
  };
  if (privateKey) {
    const key = join(root, 'id_ed25519');
    await writeFile(key, privateKey, { mode: 0o600 });
    env.GIT_SSH_COMMAND = 'ssh -F /dev/null -o BatchMode=yes -o StrictHostKeyChecking=yes' +
      ' -o IdentitiesOnly=yes -o ConnectTimeout=7 -o HostKeyAlgorithms=ssh-ed25519' +
      ' -o UserKnownHostsFile=' + knownHosts + ' -i ' + key;
  }
  async function git(args, extra = {}) {
    try {
      return (await exec('git', ['-C', root, ...args], {
        env: { ...env, ...extra }, timeout: 12000, maxBuffer: 2 * 1024 * 1024
      })).stdout.trimEnd();
    } catch {
      throw new HubError('githubError');
    }
  }
  await git(['init', '--bare', '--quiet', '--object-format=sha1']);
  await git(['remote', 'add', 'origin', remote]);

  let queue = Promise.resolve();
  function run(callback) {
    const next = queue.then(callback);
    queue = next.catch(() => {});
    return next;
  }

  async function snapshot() {
    await git(['fetch', '--quiet', '--no-tags', '--depth=1', 'origin', '+' + BRANCH + ':' + TRACKING]);
    const head = await git(['rev-parse', TRACKING]);
    const tree = new Map();
    const output = await git(['ls-tree', '-r', '-l', '-z', head, '--', 'family.json', 'entries/']);
    for (const item of output.split('\0').filter(Boolean)) {
      const tab = item.indexOf('\t');
      if (tab < 0) throw new HubError('invalidJson');
      const [mode, type, sha, size] = item.slice(0, tab).trim().split(/\s+/);
      const path = item.slice(tab + 1);
      const match = ENTRY_PATH.exec(path);
      if (path !== 'family.json' && (!match || !ID.test(match[1]))) continue;
      if (type !== 'blob' || mode !== '100644' || !BLOB.test(sha)) throw new HubError('invalidJson');
      if (Number(size) > MAX_FILE_BYTES) throw new HubError('tooLarge');
      tree.set(path, { sha, id: match?.[1] });
    }
    if (tree.size > MAX_ENTRIES + 1) throw new HubError('tooMany');
    if (!tree.has('family.json')) throw new HubError('missingFamily');
    return { head, tree };
  }

  const cache = new Map();
  async function read(sha) {
    if (cache.has(sha)) return cache.get(sha);
    let record;
    try {
      record = JSON.parse(await git(['cat-file', 'blob', sha]));
    } catch {
      throw new HubError('invalidJson');
    }
    if (cache.size >= MAX_ENTRIES * 2) cache.clear();
    cache.set(sha, record);
    return record;
  }

  async function load() {
    const { tree } = await snapshot();
    const familySha = tree.get('family.json').sha;
    const family = validateFamily(await read(familySha));
    const entries = [];
    for (const { id, sha } of tree.values()) {
      if (id) entries.push({ sha, entry: validateEntry(await read(sha), id) });
    }
    return { family, familySha, entries };
  }

  async function write(path, content, previous, message) {
    const hash = content === null ? undefined : await gitInput(root, env, ['hash-object', '-w', '--stdin'], content);
    for (let attempt = 0; attempt < 2; attempt++) {
      const { head, tree } = await snapshot();
      const current = tree.get(path)?.sha;
      if (current === hash) return hash;
      if (current !== previous) throw new HubError('writeConflict', 409);
      if (current === undefined && tree.size >= MAX_ENTRIES + 1) throw new HubError('tooMany', 409);
      const indexDirectory = await mkdtemp(join(root, 'index-'));
      const index = { GIT_INDEX_FILE: join(indexDirectory, 'index') };
      let commit;
      try {
        await git(['read-tree', head], index);
        if (hash) {
          await git(['update-index', '--add', '--cacheinfo', '100644,' + hash + ',' + path], index);
        } else {
          await gitInput(root, { ...env, ...index }, ['update-index', '--index-info'],
            '0 ' + '0'.repeat(40) + '\t' + path + '\n');
        }
        const next = await git(['write-tree'], index);
        commit = await git(['commit-tree', next, '-p', head, '-m', message], index);
      } finally {
        await rm(indexDirectory, { recursive: true, force: true });
      }
      try {
        await git(['push', '--quiet', 'origin', commit + ':' + BRANCH]);
        return hash;
      } catch (error) {
        if (attempt) throw error;
      }
    }
  }

  return {
    load: () => run(load),
    saveEntry(entry, sha) {
      const path = recordPath(entry?.id);
      checkSha(sha, true);
      return run(() => write(path, json(validateEntry(entry, entry.id)), sha, 'Update Family Hub entry ' + entry.id));
    },
    saveFamily(family, sha) {
      checkSha(sha);
      return run(() => write('family.json', json(validateFamily(family)), sha, 'Update Family Hub settings'));
    },
    deleteEntry(id, sha) {
      const path = recordPath(id);
      checkSha(sha);
      return run(() => write(path, null, sha, 'Remove Family Hub entry ' + id));
    },
    close: () => run(() => rm(root, { recursive: true, force: true }))
  };
}

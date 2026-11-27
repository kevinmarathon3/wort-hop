import { ID, validateEntry, validateFamily } from './model.mjs';

const ROOT = 'https://api.github.com';
export const DEFAULT_REPO = 'kevinmarathon3/family-hub-data';
export const MAX_FILE_BYTES = 180000;
export const MAX_ENTRIES = 2000;
const jsonEncoder = new TextEncoder();
const jsonDecoder = new TextDecoder('utf-8', { fatal: true });

export class HubError extends Error {
  constructor(code, status = 0) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

function readJson(content) {
  try {
    const bytes = Uint8Array.from(atob(content), character => character.charCodeAt(0));
    if (bytes.length > MAX_FILE_BYTES) throw new HubError('tooLarge');
    return JSON.parse(jsonDecoder.decode(bytes));
  } catch (error) {
    if (error instanceof HubError) throw error;
    throw new HubError('invalidJson');
  }
}

function writeJson(value) {
  const bytes = jsonEncoder.encode(JSON.stringify(value, null, 2) + '\n');
  if (bytes.length > MAX_FILE_BYTES) throw new HubError('tooLarge');
  return btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));
}

async function limitedMap(values, callback) {
  const result = new Array(values.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(6, values.length) }, async () => {
    while (next < values.length) {
      const index = next++;
      result[index] = await callback(values[index]);
    }
  }));
  return result;
}

export class GitHubStore {
  #token;
  #abort = new AbortController();
  #cache = new Map();
  #root = '';
  #branch = '';
  #repo;
  #repoId;
  #fetch;

  constructor(repo, token, fetcher = globalThis.fetch.bind(globalThis)) {
    if (!/^[a-z\d](?:[a-z\d-]{0,38})\/[a-z\d_.-]{1,100}$/i.test(repo) ||
        repo.split('/')[1].match(/^\.{1,2}$/)) throw new HubError('badRepo');
    if (!/^[A-Za-z0-9_]{15,255}$/.test(token)) throw new HubError('badToken');
    this.#repo = repo;
    this.#root = '/repos/' + repo;
    this.#token = token;
    this.#fetch = fetcher;
  }

  close() {
    this.#abort.abort();
    this.#token = '';
    this.#cache.clear();
  }

  async #request(path, method = 'GET', body) {
    let response;
    try {
      response = await this.#fetch(ROOT + path, {
        method, signal: this.#abort.signal, cache: 'no-store', credentials: 'omit', redirect: 'error',
        referrerPolicy: 'no-referrer',
        headers: {
          Authorization: 'Bearer ' + this.#token,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          ...(body ? { 'Content-Type': 'application/json' } : {})
        },
        body: body ? JSON.stringify(body) : undefined
      });
    } catch {
      throw new HubError('network');
    }
    if (response.ok) return response.json();
    const status = response.status;
    if (status === 429 || (status === 403 && response.headers.get('x-ratelimit-remaining') === '0')) {
      throw new HubError('rateLimit', status);
    }
    if (status === 401) throw new HubError('unauthorized', status);
    if (method !== 'GET' && [404, 409, 422].includes(status)) throw new HubError('writeConflict', status);
    if (status === 403 || status === 404) throw new HubError('accessDenied', status);
    throw new HubError('githubError', status);
  }

  async #repository() {
    const repo = await this.#request(this.#root);
    if (repo.private !== true || repo.visibility !== 'private') throw new HubError('privateRequired');
    if (repo.archived || repo.disabled) throw new HubError('unavailableRepo');
    if (repo.full_name?.toLowerCase() !== this.#repo.toLowerCase() || (this.#repoId && this.#repoId !== repo.id)) {
      throw new HubError('badRepo');
    }
    this.#repoId = repo.id;
    this.#branch = repo.default_branch;
    return repo;
  }

  async #blob(item, validate) {
    if (item.type !== 'blob' || item.mode !== '100644') throw new HubError('invalidJson');
    if (item.size > MAX_FILE_BYTES) throw new HubError('tooLarge');
    if (this.#cache.has(item.sha)) return this.#cache.get(item.sha);
    const blob = await this.#request(this.#root + '/git/blobs/' + item.sha);
    if (blob.encoding !== 'base64' || blob.sha !== item.sha) throw new HubError('invalidJson');
    return validate(readJson(blob.content));
  }

  async load() {
    await this.#repository();
    const branch = await this.#request(this.#root + '/branches/' + encodeURIComponent(this.#branch));
    const tree = await this.#request(this.#root + '/git/trees/' + branch.commit.commit.tree.sha + '?recursive=1');
    if (tree.truncated) throw new HubError('tooMany');
    const familyFile = tree.tree.find(item => item.path === 'family.json');
    if (!familyFile) throw new HubError('missingFamily');
    const files = tree.tree.filter(item => item.path.startsWith('entries/') &&
      item.path.endsWith('.json') && ID.test(item.path.slice(8, -5)));
    if (files.length > MAX_ENTRIES) throw new HubError('tooMany');
    const family = await this.#blob(familyFile, validateFamily);
    const entries = await limitedMap(files, async item => {
      const id = item.path.slice(8, -5);
      const entry = await this.#blob(item, value => validateEntry(value, id));
      return { sha: item.sha, entry: validateEntry(entry, id) };
    });
    this.#cache = new Map(entries.map(({ sha, entry }) => [sha, entry]));
    this.#cache.set(familyFile.sha, family);
    return { family, familySha: familyFile.sha, entries };
  }

  async saveEntry(entry, sha) {
    validateEntry(entry);
    return this.#write('entries/' + entry.id + '.json', 'Update Family Hub entry ' + entry.id, entry, sha);
  }

  async saveFamily(family, sha) {
    validateFamily(family);
    return this.#write('family.json', 'Update Family Hub settings', family, sha);
  }

  async deleteEntry(id, sha) {
    if (!ID.test(id) || !sha) throw new HubError('invalidEntry');
    await this.#repository();
    return this.#request(this.#root + '/contents/entries/' + id + '.json', 'DELETE', {
      sha, branch: this.#branch, message: 'Remove Family Hub entry ' + id
    });
  }

  async #write(path, message, value, sha) {
    await this.#repository();
    const result = await this.#request(this.#root + '/contents/' + path, 'PUT', {
      message, branch: this.#branch, content: writeJson(value), ...(sha ? { sha } : {})
    });
    return result.content.sha;
  }
}

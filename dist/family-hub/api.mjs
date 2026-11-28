import { HubError } from './github.mjs';

const API_ORIGIN = 'https://family-hub-api-153145247348.us-central1.run.app';

export class FamilyHubStore {
  #session = '';
  #abort = new AbortController();

  async #request(path, method = 'GET', body, keepalive = false) {
    let response;
    try {
      response = await fetch(API_ORIGIN + '/v1' + path, {
        method, ...(keepalive ? { keepalive } : { signal: this.#abort.signal }),
        cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        headers: {
          ...(this.#session ? { Authorization: 'Bearer ' + this.#session } : {}),
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' })
        },
        body: body === undefined ? undefined : JSON.stringify(body)
      });
    } catch {
      throw new HubError('network');
    }
    if (response.status === 204) return null;
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) throw new HubError(data?.error || (response.status === 401 ? 'unauthorized' : 'githubError'), response.status);
    return data;
  }

  async signIn(username, password) {
    const result = await this.#request('/session', 'POST', { username, password });
    this.#session = result.token;
  }

  close() {
    if (this.#session) void this.#request('/session', 'DELETE', undefined, true).catch(() => {});
    this.#session = '';
    this.#abort.abort();
  }

  load() {
    return this.#request('/planner');
  }

  async saveEntry(entry, sha) {
    const result = await this.#request('/entries/' + entry.id, 'PUT', { entry, sha: sha || undefined });
    return result.sha;
  }

  async saveFamily(family, sha) {
    const result = await this.#request('/settings', 'PUT', { family, sha });
    return result.sha;
  }

  deleteEntry(id, sha) {
    return this.#request('/entries/' + id, 'DELETE', { sha });
  }
}

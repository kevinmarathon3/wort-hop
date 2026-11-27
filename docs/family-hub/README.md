# Family Hub

Open [Family Hub](https://kevinmarathon3.github.io/wort-hop/family-hub/) to use the planner. The Pages site serves the app and the fictional demo. Family records live in the separate [private data repository](https://github.com/kevinmarathon3/family-hub-data).

## Give both family members access

1. The repository owner opens the Collaborators settings, invites the other family member by GitHub username, and has them accept with their own account. [Collaborators](https://github.com/kevinmarathon3/family-hub-data/settings/access)
2. **Repository owner**. In [Fine-grained tokens](https://github.com/settings/personal-access-tokens/new), create a short-lived token. Select `kevinmarathon3` as the resource owner and **Only select repositories → family-hub-data**. Set repository **Contents** to **Read and write**. GitHub grants read access to Metadata automatically.
3. **Invited collaborator on this personal repository**. GitHub documents a limitation on using fine-grained tokens to contribute as a repository collaborator. Use an individual, short-lived [classic token](https://github.com/settings/tokens/new) with the **repo** scope if you want to connect to the current personal repository. That scope covers the private repositories the account can access. For repository-scoped tokens for both family members, use a dedicated **GitHub Free organization**, with both family accounts as organization members and write access to its private planner repository. Both members can then select that organization and just its planner repository when issuing their own fine-grained tokens. Use the organization repository's `owner/name` in the connection form.
4. Each person opens the [planner](https://kevinmarathon3.github.io/wort-hop/family-hub/), selects **Connect to GitHub**, confirms the repository name, and enters their own token in the masked field. In **Settings**, set the shared display names. In GitHub, revoke a token if a device or token is lost.

Keep each token in its owner's password manager and paste it only into the verified Pages URL. The app holds the active token and loaded records in the current page's memory. Closing, reloading, or signing out clears that session. Browser storage holds the language and theme preferences. The service worker caches the public app shell. Editing and refreshing the private planner require an internet connection.

On iPhone, open the planner in Safari and choose **Share → Add to Home Screen**. On Android, open it in Chrome and choose **Install app** or **Add to Home screen**. Open the installed app and connect there. English and Spanish and light and dark themes are available from the top bar.

[GitHub token permissions and collaborator limitations](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens) · [GitHub organization roles](https://docs.github.com/en/organizations/managing-peoples-access-to-your-organization-with-roles/roles-in-an-organization)

## GitHub configuration

The existing wort-hop Pages workflow publishes `dist/` from `main`. Family Hub lives at `dist/family-hub/`. Leave **wort-hop → Settings → Pages** on **GitHub Actions**. If the site is disabled in the future, restore that source and run the existing **Publish Wort Hop** workflow. The public repository is eligible for Pages on GitHub Free.

The data repository uses a private default branch named `main`, with `family.json` and an empty `entries/` directory at setup. Keep its visibility **Private** and its Pages feature disabled. An alternative private data repository needs the same structure. The browser writes to the configured repository's default branch, so allow both family accounts to commit changes to that branch through the Contents API.

Only trusted maintainers should be able to change the Pages code in wort-hop. GitHub Pages uses the same web origin for the two apps, and a compromised deployment could run code at that origin. Personal records remain in the private Git history after edits and deletion from the planner. Keep private content and credentials out of the public source, commit messages, issues and pull requests.

[GitHub Pages publishing sources](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site) · [GitHub Contents API](https://docs.github.com/en/rest/repos/contents)

## Data and ChatGPT

- [JSON schema and editing rules](SCHEMA.md)
- [Connect ChatGPT and schedule deadline checks](CHATGPT.md)

## Local validation

Run `node --test tests/family-hub.test.mjs` and `node --test tests/quick-run.test.cjs` from the wort-hop checkout. Serve `dist/` on a loopback HTTP server and open `/family-hub/` to try the demo or connect directly to GitHub. Use a trusted local origin before entering credentials.

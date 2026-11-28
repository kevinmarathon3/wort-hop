# Family Hub

Open [Family Hub](https://kevinmarathon3.github.io/wort-hop/family-hub/) to use the planner. The Pages site serves the app and the fictional demo. Family records live in the separate [private data repository](https://github.com/kevinmarathon3/family-hub-data).

## Sign in on both phones

Open the planner and select **Sign in**. Use your assigned Family Hub username and the shared password set by the owner. Each person can save their login in their phone's password manager. Signing out or reloading ends the browser's session. Family Hub stores language and theme preferences on the device. Editing and refreshing the private planner require an internet connection.

The website uses an authenticated Cloud Run API. The browser sends the login over HTTPS and holds its session token in memory. The API stores salted, iterated password verifiers and uses a repository-scoped Git credential held in Google Secret Manager. ChatGPT accesses the private repository through its own GitHub connection. [Architecture diagram](ARCHITECTURE.md)

On iPhone, open the planner in Safari and choose **Share → Add to Home Screen**. On Android, open it in Chrome and choose **Install app** or **Add to Home screen**. Open the installed app and connect there. English and Spanish and light and dark themes are available from the top bar.

## GitHub configuration

The existing wort-hop Pages workflow publishes `dist/` from `main`. Family Hub lives at `dist/family-hub/`. Leave **wort-hop → Settings → Pages** on **GitHub Actions**. If the site is disabled in the future, restore that source and run the existing **Publish Wort Hop** workflow. The public repository is eligible for Pages on GitHub Free.

The data repository uses a private default branch named `main`, with `family.json` and an empty `entries/` directory at setup. Keep its visibility **Private** and its Pages feature disabled. An alternative private data repository needs the same structure. The browser writes to the configured repository's default branch, so allow the Family Hub deploy key and the authorized ChatGPT GitHub installation to write to that branch.

Only trusted maintainers should be able to change the Pages code in wort-hop. GitHub Pages uses the same web origin for the two apps, and a compromised deployment could run code at that origin. Personal records remain in the private Git history after edits and deletion from the planner. Keep private content and credentials out of the public source, commit messages, issues and pull requests.

[GitHub Pages publishing sources](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site) · [GitHub Contents API](https://docs.github.com/en/rest/repos/contents)

## Data and ChatGPT

- [JSON schema and editing rules](SCHEMA.md)
- [Connect ChatGPT and schedule deadline checks](CHATGPT.md)

## Local validation

Run `node --test tests/family-hub.test.mjs` and `node --test tests/quick-run.test.cjs` from the wort-hop checkout. Serve `dist/` on a loopback HTTP server and open `/family-hub/` to try the demo. Run `node --test tests/family-hub-auth.test.mjs` to check the sign-in API and exercise Git writes against a temporary local repository.

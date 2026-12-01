# Family Hub

Open [Family Hub](https://family-hub-bb.web.app/) to use the planner. Firebase Hosting serves the app and the fictional demo. Family records live in the separate [private data repository](https://github.com/kevinmarathon3/family-hub-data).

## Sign in on both phones

Open the planner and select **Sign in**. Use your assigned Family Hub username and the shared password set by the owner. Each person can save their login in their phone's password manager. Signing out or reloading ends the browser's session. Family Hub stores language and theme preferences on the device. Editing and refreshing the private planner require an internet connection.

The website uses an authenticated Cloud Run API. The browser sends the login over HTTPS and holds its session token in memory. The API stores salted, iterated password verifiers and uses a repository-scoped Git credential held in Google Secret Manager. ChatGPT accesses the private repository through its own GitHub connection. [Architecture diagram](ARCHITECTURE.md)

On iPhone, open the planner in Safari and choose **Share → Add to Home Screen**. On Android, open it in Chrome and choose **Install app** or **Add to Home screen**. Open the installed app and connect there. English and Spanish and light and dark themes are available from the top bar.

## Enable phone notifications

Open the installed Family Hub app, sign in and choose **Settings → Enable notifications**. Allow Family Hub notifications when your phone asks, then choose **Send test notification**. On iPhone, use the Home Screen app on iOS 16.4 or later. Each phone enables notifications separately. You can turn them off in Family Hub Settings or your device settings. [Web Push on iOS](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)

Family Hub checks every five minutes for reminders and updates to ChatGPT requests. Timed appointments send a reminder an hour before by default. If an appointment has its own reminder times, Family Hub uses those. Notifications use generic text and open the app for details.

## See the family agenda in Apple Calendar

Each person signs in to Family Hub, opens **Settings → Apple Calendar**, chooses **Create private link**, and copies the link. On iPhone, go to **Calendar → Calendars → Add Calendar → Add Subscription Calendar**, paste the link, and follow the prompt to add the subscription. For a Lock Screen glance, touch and hold the Lock Screen, choose **Customize → Lock Screen**, tap the widget area, and add a Calendar widget. [Calendar subscriptions](https://support.apple.com/guide/iphone/use-multiple-calendars-iph3d1110d4/ios) · [Lock Screen widgets](https://support.apple.com/en-gb/118610)

Calendar shows appointments, confirmed Activo visits, dated open tasks and reminders, and pending occurrences of recurring items. It also shows up to three open tasks without due dates as individual all-day entries on today's date. Family Hub selects them by priority and then by oldest creation date. Check off tasks in Family Hub to remove them from the feed. Their due dates stay blank.

Entries with a time use Mexico City time. Entries without a time appear all day. The read-only subscription covers the past 7 days and next 90 days for dated items. Apple controls when it refreshes and what appears in the Lock Screen widget. Use Family Hub notifications for time-sensitive reminders. Anyone with the link can read the event titles and dates. If you need to disconnect a subscription or get a new link, use **Revoke link** or **Replace link** in Family Hub.

## Plan an Activo visit

In **Activo → Add Activo date**, pick a visit, the two people and when to start checking for the passes. Times use Mexico City time. Enabled phones get a booking-window alert on the next five-minute notification check. Reserve in AgendaPro and pay at Activo. ChatGPT Work asks for approval before submitting the reservation. [Activo Chapultepec booking](https://activo.site.agendapro.com/mx) · [ChatGPT browser approvals](https://learn.chatgpt.com/docs/browser)

Use **Record confirmation** for each person and enter the actual date and time from the booking. The tab shows which passes are confirmed, and the shared calendar displays those confirmed visits. If both passes share a slot, the agenda shows one appointment with both names.

## Deployment and data access

The Family Hub web app lives at `dist/family-hub/` in the source repository. To publish it to its dedicated Firebase Hosting site, run `firebase deploy --project monday-webhook-dcd8d --only hosting --config firebase.family-hub.json` from the repository root. The config points to `family-hub-bb` and forwards `/v1/**` to the `family-hub-api` Cloud Run service in `us-central1`. Verify the dedicated target before deploying. [Firebase Hosting and Cloud Run](https://firebase.google.com/docs/hosting/cloud-run)

The data repository uses a private default branch named `main`, with `family.json` and an empty `entries/` directory at setup. Keep its visibility **Private** and its Pages feature disabled. Allow the repository-scoped Family Hub deploy key and the authorized ChatGPT GitHub installation to write to the default branch. [GitHub deploy keys](https://docs.github.com/en/authentication/connecting-to-github-with-ssh/managing-deploy-keys)

Only trusted maintainers should be able to publish the Family Hub site. Personal records remain in the private Git history after edits and deletion from the planner. Keep private content and credentials out of the public source, commit messages, issues and pull requests.

## Data and ChatGPT

- [JSON schema and editing rules](SCHEMA.md)
- [Connect ChatGPT and schedule deadline checks](CHATGPT.md)

## Local validation

Run `npm ci --prefix family-hub-server`, then `node --test tests/family-hub*.test.mjs tests/quick-run.test.cjs` from the wort-hop checkout. Serve `dist/family-hub/` on a loopback HTTP server to try the demo. The tests cover sign-in, planner edits, device opt-in and notification delivery rules.

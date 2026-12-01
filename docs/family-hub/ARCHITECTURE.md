# Family Hub architecture

```mermaid
flowchart LR
  People["Two family members"]
  Hosting["Firebase Hosting<br/>Family Hub website"]
  Run["Google Cloud Run<br/>Sign-in, planner API, calendar feed and push"]
  Secrets["Google Secret Manager<br/>Password verifiers, session key<br/>and repository deploy key"]
  Data["Private GitHub repository<br/>family-hub-data JSON files"]
  Chat["ChatGPT scheduled task<br/>Authorized GitHub plugin"]
  Timer["Cloud Scheduler<br/>5-minute notification check"]
  Devices["Private Cloud Storage bucket<br/>Push subscriptions and calendar link hashes"]
  Push["Web Push<br/>Opted-in devices"]
  Calendar["Apple Calendar<br/>Subscribed iPhones"]

  People -->|"Open website"| Hosting
  Hosting -->|"Forward sign-in and planner requests"| Run
  Secrets -->|"Runtime reads its own secrets"| Run
  Run -->|"Read and write over Git SSH"| Data
  Chat -->|"Read and write through GitHub"| Data
  Timer -->|"Signed Google identity token"| Run
  Run -->|"Manage push subscriptions and calendar links"| Devices
  Run -->|"Send generic alerts"| Push
  Push --> People
  People -->|"Subscribe with a private URL"| Calendar
  Calendar -->|"Fetch the read-only iCalendar feed"| Run
```

Firebase Hosting serves the interface, app icons and other public assets. The browser sends the username and password over HTTPS, and Firebase Hosting forwards the request to Cloud Run on the same website origin. The API compares a salted PBKDF2-HMAC-SHA256 verifier and issues a signed session valid for up to eight hours. The website keeps that session in memory and signs the user out on reload. The API throttles sign-in attempts per service instance. A password manager can save the live login separately.

The Cloud Run runtime uses a dedicated service account. Secret Manager holds the password verifiers and session signing key, the SSH deploy key scoped to the private data repository, and the Web Push signing key. The API checks the current Git blob SHA before updating or removing a file. GitHub rejects a non-fast-forward write, and the API retries once against the refreshed branch.

ChatGPT uses its own GitHub installation to access the same structured JSON. The scheduled task reads the planner and processes explicitly queued requests. Website credentials and the Cloud Run session stay outside the ChatGPT connection.

Cloud Scheduler invokes the separate notification endpoint with its dedicated service account. The API verifies a Google-signed ID token and sends generic Web Push alerts to opted-in web apps. The private Cloud Storage bucket holds device subscriptions and a short delivery history. Personal planner records stay in GitHub. [Cloud Scheduler HTTP authentication](https://docs.cloud.google.com/scheduler/docs/http-target-auth)

Cloud Run uses request-based billing, zero minimum instances and one maximum instance. Cloud Build builds the image from a committed source snapshot and stores it in a dedicated Artifact Registry repository. The Google Cloud and Firebase free allowances are shared with other workloads.

## Apple Calendar

The signed-in website creates or revokes one calendar subscription link per Family Hub username. Cloud Run issues a random 256-bit token and stores only its hash and creation time in the private Cloud Storage bucket. The token is returned once to the creator. The direct HTTPS feed serves titles and times for dated planner items and renders up to three undated tasks on the current Mexico City date. The undated events keep their identifiers and move forward each day without writing any planner data. The feed excludes notes, confirmation references and assignee information. Revoking or replacing a link stops future fetches with that link. Calendar clients may keep entries they already downloaded.

Set `FAMILY_HUB_CALENDAR_ORIGIN` to the direct HTTPS Cloud Run origin. Keep the `family-hub-calendar-link` exclusion on the project's `_Default` log sink for the `family-hub-api` Cloud Run request log and `/calendar/feed/` URLs. Preserve that exclusion in any additional sink or proxy that handles requests to the feed. The URL itself grants read access and must stay out of retained request logs. [Cloud Logging routing](https://docs.cloud.google.com/logging/docs/routing/overview)

## From Notes to Done

Either family member can use **Notes → Ask ChatGPT** to leave a planner request. The existing **Family Hub Agenda & Reminders** scheduled task reads the queue, makes the requested planner edits, and writes a short reply and the **Done** status together. **Needs input** shows a question that the family can answer by editing and requeuing the request. Change the task's hours, reminders and standing instructions in ChatGPT Scheduled.

## Activo and Walmart

- **Activo** holds the requested visit, booking window and a separate confirmation per person in one private record. The opening alert directs you to the booking tab. Both the web calendar and the agenda task use the confirmed times. AgendaPro handles the reservation and the family pays at Activo. ChatGPT may need approval to submit the reservation. [ChatGPT browser approvals](https://learn.chatgpt.com/docs/browser)
- **Walmart** can start from the shared shopping list and items from favorites or a past order the family selects. After the user connects the Walmart account, a shopping workflow could match products, package sizes and quantities, flag substitutions, and prepare the cart. The family would review the cart, delivery slot and total before checking out. [Walmart México app](https://play.google.com/store/apps/details?hl=es_MX&id=com.walmart.mg)

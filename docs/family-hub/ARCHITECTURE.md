# Family Hub architecture

```mermaid
flowchart LR
  People["Two family members"]
  Hosting["Firebase Hosting<br/>Family Hub website"]
  Run["Google Cloud Run<br/>Sign-in, planner API and push"]
  Secrets["Google Secret Manager<br/>Password verifiers, session key<br/>and repository deploy key"]
  Data["Private GitHub repository<br/>family-hub-data JSON files"]
  Chat["ChatGPT scheduled task<br/>Authorized GitHub plugin"]
  Timer["Cloud Scheduler<br/>15-minute notification check"]
  Devices["Private Cloud Storage bucket<br/>Device subscriptions and delivery history"]
  Push["Web Push<br/>Opted-in devices"]

  People -->|"Open website"| Hosting
  Hosting -->|"Forward sign-in and planner requests"| Run
  Secrets -->|"Runtime reads its own secrets"| Run
  Run -->|"Read and write over Git SSH"| Data
  Chat -->|"Read and write through GitHub"| Data
  Timer -->|"Signed Google identity token"| Run
  Run -->|"Manage device subscriptions"| Devices
  Run -->|"Send generic alerts"| Push
  Push --> People
```

Firebase Hosting serves the interface, app icons and other public assets. The browser sends the username and password over HTTPS, and Firebase Hosting forwards the request to Cloud Run on the same website origin. The API compares a salted PBKDF2-HMAC-SHA256 verifier and issues a signed session valid for up to eight hours. The website keeps that session in memory and signs the user out on reload. The API throttles sign-in attempts per service instance. A password manager can save the live login separately.

The Cloud Run runtime uses a dedicated service account. Secret Manager holds the password verifiers and session signing key, the SSH deploy key scoped to the private data repository, and the Web Push signing key. The API checks the current Git blob SHA before updating or removing a file. GitHub rejects a non-fast-forward write, and the API retries once against the refreshed branch.

ChatGPT uses its own GitHub installation to access the same structured JSON. The scheduled task reads the planner and processes explicitly queued requests. Website credentials and the Cloud Run session stay outside the ChatGPT connection.

Cloud Scheduler invokes the separate notification endpoint with its dedicated service account. The API verifies a Google-signed ID token and sends generic Web Push alerts to opted-in web apps. The private Cloud Storage bucket holds device subscriptions and a short delivery history. Personal planner records stay in GitHub. [Cloud Scheduler HTTP authentication](https://docs.cloud.google.com/scheduler/docs/http-target-auth)

Cloud Run uses request-based billing, zero minimum instances and one maximum instance. Cloud Build builds the image from a committed source snapshot and stores it in a dedicated Artifact Registry repository. The Google Cloud and Firebase free allowances are shared with other workloads.

## From Notes to Done

Either family member can use **Notes → Ask ChatGPT** to leave a planner request. The existing **Family Hub Agenda & Reminders** scheduled task reads the queue, makes the requested planner edits, and writes a short reply and the **Done** status together. **Needs input** shows a question that the family can answer by editing and requeuing the request. Change the task's hours, reminders and standing instructions in ChatGPT Scheduled.

## Proposed integrations

- **Activo** can reuse the existing ChatGPT booking skill. A Family Hub request would supply the preferred class or appointment, date, time and acceptable alternatives. The skill would check availability and return any choice that needs review. A confirmed booking would become a Family Hub calendar entry, with a confirmation reference in the request reply. Use the request ID and provider confirmation to reconcile a retried run.
- **Walmart** can start from the shared shopping list and items from favorites or a past order the family selects. After the user connects the Walmart account, a shopping workflow could match products, package sizes and quantities, flag substitutions, and prepare the cart. The family would review the cart, delivery slot and total before checking out. [Walmart México app](https://play.google.com/store/apps/details?hl=es_MX&id=com.walmart.mg)

# Family Hub architecture

```mermaid
flowchart LR
  People["Two family members"]
  Hosting["Firebase Hosting<br/>Family Hub website"]
  Run["Google Cloud Run<br/>Sign-in and planner API"]
  Secrets["Google Secret Manager<br/>Password verifiers, session key<br/>and repository deploy key"]
  Data["Private GitHub repository<br/>family-hub-data JSON files"]
  Chat["ChatGPT<br/>Authorized GitHub plugin"]

  People -->|"Open website"| Hosting
  Hosting -->|"Forward sign-in and planner requests"| Run
  Secrets -->|"Runtime reads its own secrets"| Run
  Run -->|"Read and write over Git SSH"| Data
  Chat -->|"Read and write through GitHub"| Data
```

Firebase Hosting serves the interface, app icons and other public assets. The browser sends the username and password over HTTPS, and Firebase Hosting forwards the request to Cloud Run on the same website origin. The API compares a salted PBKDF2-HMAC-SHA256 verifier and issues a signed session valid for up to eight hours. The website keeps that session in memory and signs the user out on reload. The API throttles sign-in attempts per service instance. A password manager can save the live login separately.

The Cloud Run runtime uses a dedicated service account that can access the two Family Hub secrets. One secret holds the password verifiers and the session signing key. The other holds an SSH deploy key scoped to the private data repository. The API accepts planner data operations and checks the current Git blob SHA before updating or removing a file. GitHub rejects a non-fast-forward write, and the API retries once against the refreshed branch.

ChatGPT uses its own GitHub installation to access the same structured JSON. Website credentials and the Cloud Run session stay outside the ChatGPT connection. Scheduled reads use ChatGPT's authorized repository connection.

Cloud Run uses request-based billing, zero minimum instances and one maximum instance. Cloud Build builds the image from a committed source snapshot and stores it in a dedicated Artifact Registry repository. The Google Cloud and Firebase free allowances are shared with other workloads.

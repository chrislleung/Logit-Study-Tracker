<p align="center">
  <a href="https://github.com/chrislleung/Logit-Study-Tracker/releases/latest"><img src="docs/assets/hero.svg" alt="Logit — study with intention. Illustrated timer, activity chart and grade planning." width="100%" /></a>
</p>

<h1 align="center">Logit</h1>

<p align="center">
  Track your study time, stay focused, and plan your grades.<br />
  A free, local-first study workspace for Windows, built with React and Electron.
</p>

<p align="center">
  <a href="https://github.com/chrislleung/Logit-Study-Tracker/releases/latest"><img src="docs/assets/button-windows.svg" alt="Download for Windows" height="46" /></a>
</p>

<p align="center">
  <a href="https://github.com/chrislleung/Logit-Study-Tracker/releases/latest"><img src="https://img.shields.io/github/v/release/chrislleung/Logit-Study-Tracker?style=flat&amp;logo=github&amp;label=release&amp;labelColor=20242b&amp;color=2563b5" alt="Latest release" height="26" /></a>&nbsp;
  <a href="https://github.com/chrislleung/Logit-Study-Tracker/releases"><img src="https://img.shields.io/github/downloads/chrislleung/Logit-Study-Tracker/total?style=flat&amp;label=downloads&amp;labelColor=20242b&amp;color=15803d" alt="Total downloads" height="26" /></a>&nbsp;
  <img src="https://img.shields.io/badge/platform-Windows-0078D4?style=flat&amp;labelColor=20242b" alt="Windows" height="26" />&nbsp;
  <img src="https://img.shields.io/badge/license-MIT-1d4ed8?style=flat&amp;labelColor=20242b" alt="MIT (project declaration)" height="26" />
</p>

<p align="center">
  <a href="#your-study-sessions">Study</a> ·
  <a href="#your-grades">Grades</a> ·
  <a href="#stay-focused">Focus</a> ·
  <a href="#make-it-yours">Customize</a> ·
  <a href="#across-your-devices">Sync preview</a> ·
  <a href="#download">Download</a>
</p>

---

## Your study sessions

Start a timer for a class and assignment type, then get back to work. Logit records the session and keeps a running total for each subject and semester. Forgot to start the timer? Add a session manually or edit its timestamps later.

Organize classes by semester, archive old semesters without losing their history, and filter your sessions by subject or assignment type. A monthly heatmap shows study consistency; a weekly time-block view shows when you studied. Set a daily goal and make progress visible.

## Your grades

Keep assignments, exams and quizzes alongside the time you spend on them. Set your own assignment categories and weights, calculate normalized or absolute averages, and find the score you need on remaining work to reach a target grade.

Logit also compares historical study hours with grades through scatter plots, efficiency metrics and category-level charts. Its regression-based time estimator uses your previous study performance to estimate how much time a future goal may require. These are planning estimates, not guarantees of academic outcomes.

## Stay focused

The Windows release includes an optional **AI Focus Enforcer (beta)**. A local Python computer-vision service uses YOLOv8 object detection and pose estimation to identify potential distractions, such as looking down or using a phone.

If sustained distraction is detected, Logit can pause the study timer and display a reminder video. Choose your own video, show or hide the camera preview, or turn the monitor off altogether. The camera-active indicator tells you when monitoring is enabled.

Inference runs locally; the packaged Windows release does not require a separate Python installation. A webcam is needed only for this feature. Detection is heuristic and may misclassify normal study activity.

## Make it yours

Choose your own button, accent, background and text colors. Add GIF decorations to either side of the timer, adjust their spacing and size, and set a custom daily goal color. Preferences persist locally, so your workspace looks the same when you reopen it.

<details>
<summary>All features in the current release</summary>

| Area | Features |
| --- | --- |
| Study tracking | Live timer, session history, manual logs, editing, class and category filters |
| Organization | Semesters, classes, archived semesters, assignment categories |
| Calendar | Monthly heatmap, weekly timeline, daily study goals |
| Grades | Weighted averages, target-grade calculator, remaining assignments |
| Analytics | Points per hour, correlation plots, category-level efficiency, regression estimates |
| Focus | Optional local YOLOv8 monitoring, distraction alerts, configurable preview and reminder video |
| Appearance | Custom colors, GIF decorations, adjustable layout and saved preferences |
| Storage | Local IndexedDB through Dexie.js; no account needed for the released version |

</details>

## Across your devices

**Development preview — not included in the v2.0.0 installer.**

Logit is evolving into an offline-first workspace with optional cross-device synchronization. The goal is to let a student move between computers without losing study records, grades or settings, while retaining a usable local workspace when the network is unavailable.

| Development area | Status |
| --- | --- |
| Cross-device data transfer | Bidirectional study-record synchronization verified with two local Electron clients and Supabase/PostgreSQL |
| Offline recovery | Durable outbox, replay after restart, stable record identities and conflict handling exercised locally |
| Shared study timers | Core timer coordination and offline timer flows tested locally |
| Account and workspace security | Account-isolated storage, encrypted workspace vaults, offline unlock and device revocation under development |
| Media and backups | WebRTC and temporary Storage transfer, encrypted backups and document recovery exercised locally |
| Hosted availability | Staging and production deployment verification pending |

The local acceptance documentation records a two-client synchronization run converging to **127 study hours on each peer**. This is synthetic test data, not usage telemetry. Hosted provider delivery, live relay traversal, physical camera checks and signed upgrade verification remain outstanding.

Follow the [cloud-sync branch](https://github.com/chrislleung/Logit-Study-Tracker/tree/cloud-sync) or read its [architecture](https://github.com/chrislleung/Logit-Study-Tracker/blob/cloud-sync/CLOUD_SYNC_ARCHITECTURE.md), [development progress](https://github.com/chrislleung/Logit-Study-Tracker/blob/cloud-sync/CLOUD_SYNC_PROGRESS.md), [sync protocol](https://github.com/chrislleung/Logit-Study-Tracker/blob/cloud-sync/SYNC_PROTOCOL.md) and [security model](https://github.com/chrislleung/Logit-Study-Tracker/blob/cloud-sync/SECURITY_MODEL.md). Additional experimental recovery work is available on [cloud-sync-freellmapi](https://github.com/chrislleung/Logit-Study-Tracker/tree/cloud-sync-freellmapi).

## Download

### Windows

1. Open the [latest release](https://github.com/chrislleung/Logit-Study-Tracker/releases/latest).
2. Download the Windows installer, currently [`logit.Setup.2.0.0.exe`](https://github.com/chrislleung/Logit-Study-Tracker/releases/download/v2.0.0/logit.Setup.2.0.0.exe).
3. Run the installer and launch Logit. Create a semester, add your classes and start studying.

The current release is designed to work offline with local storage and no account. Cloud synchronization is not part of this installer. There is no published macOS or Linux installer in this repository.

## Under the hood

| Layer | Technology |
| --- | --- |
| Desktop | Electron, Node.js |
| Interface | React, CSS, Lucide |
| Local storage | Dexie.js / IndexedDB |
| Visualization | Recharts |
| Computer vision | Python, OpenCV, YOLOv8 object and pose models |
| Local service | Flask-SocketIO, loopback WebSocket communication |
| Distribution | PyInstaller for the AI service, electron-builder / NSIS for Windows |
| Sync development | Supabase, PostgreSQL, WebRTC, durable queues and encrypted local workspaces |

<details>
<summary>Build from source</summary>

Install Node.js and npm, then:

```bash
git clone https://github.com/chrislleung/Logit-Study-Tracker.git
cd Logit-Study-Tracker
npm ci
npm start
```

The React development server runs at `http://localhost:3000`.

For Electron development with the local focus service, install Python and its dependencies:

```bash
python -m pip install ultralytics opencv-python flask flask-socketio
npm run electron:dev
```

Run the JavaScript test suite:

```bash
npm test -- --watchAll=false --runInBand
```

For Windows packaging, the Electron runtime expects a bundled `extraResources/distraction_detector.exe` with its required model assets. The repository does not include that compiled service; prepare it with PyInstaller before building a complete focus-enabled installer.

```bash
npm run electron:build
```

The installer is written to the `dist` directory. For the experimental sync branch, follow its separate [Supabase setup guide](https://github.com/chrislleung/Logit-Study-Tracker/blob/cloud-sync/SUPABASE_SETUP.md); the release and development configurations are not interchangeable.

</details>

## Known limitations

The focus monitor is optional and in beta. Grade and study-time estimates depend on the quality and amount of past data. The current released desktop app is local-only; back up important records before changing profiles or installations. Cloud synchronization and its security hardening are still being validated in development, not a production service.

Found a bug or have a feature idea? [Open an issue](https://github.com/chrislleung/Logit-Study-Tracker/issues), ideally with the version, steps to reproduce and a screenshot without personal academic data.

## The people behind it

Logit is developed by [Chris Leung](https://github.com/chrislleung). Contributions and thoughtful bug reports are welcome. For major changes, open an issue to discuss the scope before submitting a pull request.

<a href="https://github.com/chrislleung/Logit-Study-Tracker/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=chrislleung/Logit-Study-Tracker" alt="Logit contributors" />
</a>

<a href="https://www.star-history.com/#chrislleung/Logit-Study-Tracker&amp;Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=chrislleung/Logit-Study-Tracker&amp;type=Date&amp;theme=dark" />
    <img src="https://api.star-history.com/svg?repos=chrislleung/Logit-Study-Tracker&amp;type=Date" alt="Logit star history" width="620" />
  </picture>
</a>

## License and credits

The project README declares the [MIT license](https://choosealicense.com/licenses/mit/). Third-party libraries and model weights, including Ultralytics YOLO, remain subject to their respective license terms. The banner is an illustration of Logit's feature areas, not a screenshot or measured dataset.

# Creator Studio

Desktop studio for YouTube creators (Windows).

- **Channels** — paste any channel / @handle / video link, get public stats, history charts, VPH and outliers.
- **Calendar** — posting patterns (weekdays + times) generate upcoming slots with Windows reminders.
- **Auto-update** — the app checks GitHub Releases on start and installs new versions itself.
- **Unity projects** — add a project folder; the app finds the right Unity editor, lists the simulations
  (through `CreatorStudioBridge.cs` inside the project), records the compilation with Unity Recorder in one click
  (progress per simulation + ETA), then builds the thumbnail ("1 BALL vs N BALLS") from captured frames and the
  title / description with timestamps / tags. A finished video can be attached to a calendar slot.
- Dark / light theme.

Coming next: AI production pipeline with Claude (stage 3), YouTube Analytics dashboards (stage 4).

Two kinds of projects: **compilation** (several items in one video, e.g. simulations) and **single**
(one film per video with its own options, e.g. Sprunki). The bridge declares it in the manifest (`mode`),
together with item `options` (int / bool / text), `expected` length, and thumbnail/title `hints`.

### Unity bridge protocol (`<project>/Library/CreatorStudio/`)
`manifest.json` (bridge → app: items), `job.json` (app → bridge: what/how to record), `status.json`
(bridge → app: progress, chapters, frames), `cancel` (app → bridge).

## Install
Download `Creator Studio Setup x.y.z.exe` from [Releases](../../releases) and run it.

## Develop
```
npm install
npm run dev
```
Release: bump `version` in package.json and push to `main` — GitHub Actions builds the installer and publishes release `vX.Y.Z`.

# Creator Studio

Desktop studio for YouTube creators (Windows).

- **Channels** — paste any channel / @handle / video link, get public stats, history charts, VPH and outliers.
- **Calendar** — posting patterns (weekdays + times) generate upcoming slots with Windows reminders.
- **Auto-update** — the app checks GitHub Releases on start and installs new versions itself.
- Dark / light theme.

Coming next: Unity projects + automated recording (stage 2), AI production pipeline with Claude (stage 3), YouTube Analytics dashboards (stage 4).

## Install
Download `Creator Studio Setup x.y.z.exe` from [Releases](../../releases) and run it.

## Develop
```
npm install
npm run dev
```
Release: bump `version` in package.json, then push a tag `vX.Y.Z` — GitHub Actions builds and publishes the installer.

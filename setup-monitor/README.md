<img src="https://raw.githubusercontent.com/stevecastaneda/paseo-plugins/main/setup-monitor/icon.png" alt="" width="64" height="64">

# setup-monitor

Paseo 0.15 live view of worktree setup. Paseo already tracks `worktree.setup` from `paseo.json`. After 0.3 it only opens the built-in Setup tab when that script fails, so a long `npm install` is silent. This plugin reads the same `workspace_setup_status` stream and shows it while it runs.

- A button in the workspace top bar from the moment the worktree opens, before you've sent a message: a spinner and elapsed time while setup runs, then a green check or a red alert. It turns amber when Paseo holds setup back for a pull request from another repository. It stays until you dismiss it from the popover.
- Click it for a popover: each setup command with its status and duration, a live log, and the failure reason if it failed. Click a command to see its log. For a held-back setup, the popover explains why and has a Run setup button.

<img src="images/button.png" alt="The setup button in the workspace top bar, with a spinner and the time setup has been running" width="111">

<img src="images/popover.png" alt="The setup popover while setup runs: install and migrations done, the seed step running with its live log" width="316"> <img src="images/popover-failed.png" alt="The setup popover after a migration failed, with that command's log ending in the error" width="421">

## Install

```bash
paseo plugin add npm:@stevecastaneda/paseo-setup-monitor
```

Or from Paseo's plugin registry: `paseo plugin add stevecastaneda/setup-monitor`.

Turn on **Settings → Plugins → Enable plugins** on the daemon first.

## Updates

Workspace and agent changes arrive through subscriptions rather than repeated
list requests. Setup status refreshes every two seconds while the plugin is
active. Each workspace has at most one pending status request, and its button
and popover share that result instead of making separate requests.

## Changelog

### 1.2.1

- [Fixed] **The setup popover has room around its text again.** Since Paseo 0.20, its text touched the popover's edges. The title and **Dismiss** now stay at the top while the commands and the log scroll under them.

### 1.2.0

- [Improved] **Needs Paseo 0.15 or later.** Setup Monitor now uses the plugin hook names from Paseo 0.15, so it keeps working after Paseo drops the old names in April 2027. On an older Paseo, the version you already have keeps working. Nothing else changes.

### 1.1.1

- [Fixed] **Setup status on phones.** On a phone, Paseo lists the setup button as a row in the workspace ··· menu. That row now reads "Worktree setup 42s" or "Worktree setup failed". It used to read only "Worktree setup". The desktop tooltip shows the same words.
- [Fixed] **Setup timer when no window was open.** If a worktree's setup started while no Paseo window was open, the timer started when you first opened one. Now it counts from when setup started.
- [Fixed] **Screen readers on web and desktop.** They now hear which setup command's log is showing and when the Run button is busy. Before, they heard neither. Phones already did.

### 1.1.0

- Needs Paseo 0.13 or later. Setup Monitor now uses the plugin interface from Paseo 0.13, because Paseo stops supporting the older one in April 2027. On an older Paseo, the version you already have keeps working. Nothing else changes.

### 1.0.0

- Version 1.0. From now on, a new first number means an update breaks something, a new middle number means a new feature, and a new last number means a fix.
- The setup timer counts from when setup started, in every window. It used to start over at 0s when you reloaded or opened another window.
- The running command's row shows how long that command has run. It used to show the time for all of setup.
- **Dismiss** is in the popover's header now, so a long failure can't push it out of view.
- When a command fails, its error shows once, at the end of its log. It used to show in red above the log as well.
- Paseo holds back setup for a pull request from another repository until you choose to run it. Setup Monitor used to show nothing then. Now its button turns amber, and the popover says where the pull request comes from and has a **Run setup** button.
- New screenshots in this README.

### 0.5.0

- Needs Paseo 0.11 or later. The plugin now carries its own icon and screenshots, and Paseo 0.9 and 0.10 refuse to load a plugin that does. On an older Paseo, the version you already have keeps working.
- The plugin store now takes the icon and screenshots from each release, so they match the version you install.
- New screenshots in this README.

### 0.4.4

- Installing the plugin no longer downloads any other npm packages. The plugin used to install `@getpaseo/client` just for its types; it now gets them from the plugin SDK that Paseo already provides.

### 0.4.3

- The package description now says setup progress lives in a top-bar button. It used to say Explorer, where the plugin showed it before 0.4.0.

### 0.4.2

- The plugin's page in Paseo's plugin store now uses the plugin's own description instead of text the store copied from paseo.cafe.

### 0.4.1

- Installs again with npm 12. Installing failed with `npm ci` asking for a `package-lock.json`, because npm 12 no longer reads the lockfile this plugin shipped ([#53](https://github.com/stevecastaneda/paseo-plugins/issues/53)). The plugin no longer runs its own install step; Paseo's npm install already brings in what it needs.
- Install from npm or Paseo's plugin registry. Installing straight from GitHub no longer works.

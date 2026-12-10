<img src="https://raw.githubusercontent.com/stevecastaneda/paseo-plugins/main/time-since/icon.png" alt="" width="64" height="64">

# time-since

Paseo composer pill that ticks elapsed time since the last `user_message` or `assistant_message` in the agent thread.

It sits in the track above the composer. The plugin's server records when each agent turn ends, so after closing and reopening Paseo the clock still counts from the agent's last reply. Turns that ended before this plugin was installed fall back to the last user message, then the agent's creation time; those read older than the true reply, never newer. Live thread messages advance the clock while Paseo is open. It does not replace Paseo's message renderer.

Shows `4m 12s` for the first five minutes, then `12m` / `4h 12m` with no seconds. Hidden while a turn is running. Press the pill to open a popover with the absolute timestamp.

<img src="images/composer-pill.png" alt="The Time Since pill reading 3m 11s, between the task count and the diff pill above the message box" width="600">

<img src="images/popover.png" alt="The pill's popover, showing the date and time of the last message" width="600">

Run **Time Since Options** in Command Center. It opens the **Time Since** tab, where you can show or hide the clock icon and add an optional `ago` suffix, such as `4m 12s ago`. The tab includes a preview. Changes apply to all workspaces on the connected host and persist across restarts. The icon starts on and the suffix starts off.

<img src="images/options.png" alt="The Time Since tab in the Explorer: Show clock icon on, Show &quot;ago&quot; suffix off, and a preview of the pill" width="320">

## Install

Paseo 0.15 or later. Enable plugins in **Settings → Plugins**, then:

```bash
paseo plugin add npm:@stevecastaneda/paseo-time-since
```

Or from Paseo's plugin registry: `paseo plugin add stevecastaneda/time-since`.

## Updates

Agent changes arrive through a subscription rather than repeated list requests.
Elapsed time is calculated locally; the clock does not request settings from
the daemon every second, and it never reads an agent timeline, which would
start that agent's provider process. At launch it makes one request for the
recorded turn ends of every agent. Labels update only when their displayed
value changes.

Saved options apply immediately in the current client. Other connected clients
pick them up when they next load the options or reload the plugin.

## Changelog

### 1.2.1

- The pill's popover shows the time again. Since Paseo 0.20, on a desktop the popover was 12 px tall and cut off its text, and on a phone the text touched the sheet's edges.

### 1.2.0

- Needs Paseo 0.15 or later. Time Since now uses the plugin hook names from Paseo 0.15, so it keeps working after Paseo drops the old names in April 2027. On an older Paseo, the version you already have keeps working. Nothing else changes.

### 1.1.1

- The options tab is now called Time Since, so its name fits on phones. On desktop it shows in full unless the Explorer is at its narrowest with three tabs open. Command Center still lists it as Time Since Options.
- Screen readers in the web and desktop apps now say whether each option is on or off. Before, they read only the option's name.

### 1.1.0

- Needs Paseo 0.13 or later. Time Since now uses the plugin interface from Paseo 0.13, because Paseo stops supporting the older one in April 2027. On an older Paseo, the version you already have keeps working. Nothing else changes.

### 1.0.0

- Version 1.0. Nothing you use changes. From now on, a new first number means an update breaks something, a new middle number means a new feature, and a new last number means a fix.
- The preview in Time Since Options is the same size and shape as the real pill above the message box. It used to be a smaller pill.
- Time Since Options no longer starts with a faint "Time Since" heading. The tab already names the panel.
- While the options load, the spinner no longer touches the tab bar. If they fail to load, the error lines up with its Retry button.
- New screenshot of Time Since Options in this README.

### 0.4.0

- Needs Paseo 0.11 or later. The plugin now carries its own icon and screenshots, and Paseo 0.9 and 0.10 refuse to load a plugin that does. On an older Paseo, the version you already have keeps working.
- The plugin store now takes the icon and screenshots from each release, so they match the version you install.
- New screenshots in this README.

### 0.3.3

- Installing the plugin no longer downloads any other npm packages. The plugin used to install `@getpaseo/client` just for its types; it now gets them from the plugin SDK that Paseo already provides.

### 0.3.2

- The plugin's page in Paseo's plugin store now uses the plugin's own description instead of text the store copied from paseo.cafe.

### 0.3.1

- Installs again with npm 12. Installing failed with `npm ci` asking for a `package-lock.json`, because npm 12 no longer reads the lockfile this plugin shipped ([#53](https://github.com/stevecastaneda/paseo-plugins/issues/53)). The plugin no longer runs its own install step; Paseo's npm install already brings in what it needs.
- Install from npm or Paseo's plugin registry. Installing straight from GitHub no longer works.

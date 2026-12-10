<img src="https://raw.githubusercontent.com/stevecastaneda/paseo-plugins/main/workspace-links/icon.png" alt="" width="64" height="64">

# Workspace Links

A small Paseo plugin (0.13 or later) that reads `workspace-links.json` from the active workspace and puts those URLs on the Links trigger. Press the composer pill or header button to see each link's name with its URL underneath, then choose one to open it in your browser, or copy its URL. The settings button in the popover (or **Add links** when the file is empty or missing) opens the setup panel in Explorer. The Command Center item **Workspace Links** opens that panel too.

<img src="images/popover.png" alt="The Links popover with seven links, five showing a green running dot, and a copy button on the hovered row" width="280">

The trigger stays available when the workspace has no links yet, so the setup guide is always one click away. The panel never opens automatically.

Under **Show as**, switch between the composer pill and a workspace header button. Header buttons can hide the **Links** label. Changes apply to all workspaces on the connected host and persist across restarts. The composer pill is the default.

<img src="images/explorer.png" alt="The Links panel in Explorer, with setup steps for workspace-links.json and the Show as option set to Header Button" width="320">

## Install

```sh
paseo plugin add npm:@stevecastaneda/paseo-workspace-links
```

From Paseo's plugin registry: `paseo plugin add stevecastaneda/workspace-links`.

Enable plugins under **Settings → Plugins** on the Paseo host.

## Configuration

Put this file at the workspace root:

```json
[
  { "label": "App", "url": "http://localhost:3000" },
  { "label": "Admin", "url": "http://localhost:3001" },
  { "label": "Docs", "url": "https://example.com/docs" }
]
```

Use fixed URLs or have your existing setup/dev script generate this same file with the workspace's current URLs. Gitignore it if it contains workspace-specific values. The popover and the panel reread the file every two seconds while they are open, so there is nothing to refresh. The plugin does not execute scripts.

Links open on the **device you're using**, the same way Paseo opens its own links: your default browser in the desktop app, a new tab in the web app, or the phone's browser in the mobile app.

`localhost` therefore refers to that device. When the daemon runs on another machine, or you use Paseo from your phone, `localhost` links reach the daemon's dev server only if that port is forwarded to your device.

The status dots are checked from the machine running Paseo, so a `localhost` link can show as running even when it won't open on your phone.

Only HTTP(S) URLs are supported, with up to 100 links. Missing configuration, empty lists, and invalid files have visible panel states.

## Updates

Workspace and agent changes arrive through subscriptions rather than repeated
list requests. The Links popover and panel reread the file every two seconds
while they are open.

Placement changes apply immediately in the current client. Other connected
clients pick up saved options when they next load the options or reload the
plugin.

## Changelog

### 1.1.3

- The Links popover has room around its text again. Since Paseo 0.20, the links touched the popover's edges. The Links header now stays at the top while a long list scrolls under it.

### 1.1.2

- Links show the site they open. A URL with a name and `@` in front of the site could show that name where the site goes. Now the Links list says "Couldn't read links" for a file with such a URL.
- Workspace Links reads `workspace-links.json` only when it's a regular file of 64 KB or less. For a symlink or a bigger file, the Links list says "Couldn't read links" instead.

### 1.1.1

- On a phone, the Links sheet shows its title once. Paseo already titles it Workspace Links, so the plugin's own "Links 7" line is gone, and **Manage links** is a row under the list.
- Copy buttons show on every row on a phone, including in a phone's web browser, where there's no hover to reveal them.
- On a phone, the copy buttons, **Manage links**, **Show as** and its choices, and **Setup guide** are at least 44 points tall, big enough for a finger.
- The Links panel on a phone no longer shows the **Show label** switch. Paseo never shows header button labels at phone width, so the switch did nothing there.
- Screen readers now hear whether **Show label** is on or off, whether **Show as** and the setup guide are open, and which **Show as** choice is picked. On the web and desktop, Space now picks a **Show as** choice. Before, only Enter did.

### 1.1.0

- Needs Paseo 0.13 or later. Workspace Links now uses the plugin interface from Paseo 0.13, because Paseo stops supporting the older one in April 2027. On an older Paseo, the version you already have keeps working. Nothing else changes.

### 1.0.0

- Version 1.0. Nothing you use changes. From now on, a new first number means an update breaks something, a new middle number means a new feature, and a new last number means a fix.
- The button, the Explorer tab, the Command Center entry and the empty states all use the same flat chain icon now. The tab and Command Center used an open-in-browser arrow, and the button a slanted chain.
- The Links panel no longer opens with a "Workspace Links" bar and a Refresh button. The panel already rereads `workspace-links.json` every two seconds, so the button did nothing you'd notice.
- The setup guide says the panel picks up changes on its own, instead of asking you to refresh.
- New screenshot of the Links panel in this README.

### 0.6.0

- Needs Paseo 0.11 or later. The plugin now carries its own icon and screenshots, and Paseo 0.9 and 0.10 refuse to load a plugin that does. On an older Paseo, the version you already have keeps working.
- The plugin store now takes the icon and screenshots from each release, so they match the version you install.
- New screenshots in this README.

### 0.5.3

- Installing the plugin no longer downloads any other npm packages. The plugin used to install `@getpaseo/client` just for its types; it now gets them from the plugin SDK that Paseo already provides.

### 0.5.2

- The plugin's page in Paseo now explains that Paseo checks the status dots on the computer where the workspace runs, so a green `localhost` link may still not open on your phone.
- A screenshot of the Links popover, with its status dots and copy button, at the top of this README.

### 0.5.1

- Installs again with npm 12. Installing failed with `npm ci` asking for a `package-lock.json`, because npm 12 no longer reads the lockfile this plugin shipped ([#53](https://github.com/stevecastaneda/paseo-plugins/issues/53)). The plugin no longer runs its own install step; Paseo's npm install already brings in what it needs.
- Install from npm or Paseo's plugin registry. Installing straight from GitHub no longer works.

### 0.5.0

- The Links popover shows each link's URL under its name. Long URLs are shortened in the middle.
- Each link gets an icon picked from its name or URL: docs, admin, auth, database, storage, API and more.
- A green dot shows which links are running. Paseo checks them every few seconds while the popover is open. A hollow dot means nothing answered.
- Hover a link to copy its URL.
- A friendlier empty state with an **Add links** button.

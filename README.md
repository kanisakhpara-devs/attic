# Attic

Projects, notes and to-dos in your own private GitHub repo, with a place for Claude's notes on every page. Runs on Windows and Android.

Two repos are involved:

- **This one** holds the code. No notes, tokens or passwords belong here.
- **A private data repo** holds your notes as markdown files. Attic refuses to use a public one.

## Set up

1. On GitHub, create an empty **private** repo, for example `attic-data`. Don't add a README.
2. Under Settings > Developer settings > Fine-grained tokens, make a token with access to **only that repo** and **Contents: Read and write**. Make a separate token for each device and for the connector, so you can cancel one without touching the others.
3. Install Attic, then enter the repo, the token and a password for the app.
4. To bring in Notion, in Notion open Settings > General > Export. Choose Markdown & CSV, and turn on **Include private pages** and **Create folders for subpages**. Then use Settings > Import from Notion.

On a laptop the notes are in the `Attic` folder inside your user folder, outside OneDrive so the two syncs do not fight. Claude Code can edit them there directly, and Attic syncs the changes when it runs. The app password locks the window only. It does not encrypt those files.

## Connector for Claude chats

This lets regular Claude chats read and save. It runs on Cloudflare Workers.

1. In the `connector` folder, copy `wrangler.jsonc` to `wrangler.private.jsonc`, which git ignores. In the copy, set `GITHUB_REPO` to your data repo and `MCP_RESOURCE` to `https://attic-connector.<your workers.dev name>.workers.dev/mcp`.
2. Run `npm install`, then `npx wrangler login`, then `npx wrangler deploy -c wrangler.private.jsonc`. The first deploy prints your address, so if you guessed it wrong, fix `MCP_RESOURCE` and deploy again.
3. Run `npx wrangler secret put GITHUB_TOKEN -c wrangler.private.jsonc` and the same for `ATTIC_PASSWORD`. Use a long random password of at least 16 characters, different from the app password.
4. In Claude, add a custom connector with the `MCP_RESOURCE` address and log in with that password.

To cut off all access at once, cancel the connector's token on GitHub.

## How syncing decides

- Changes to different parts of a page are merged.
- If you and Claude changed the same lines, yours stay.
- If two of your own devices changed the same lines, the newest stays.
- An edit beats a delete.
- Whatever loses is still in the data repo's history. Attic never force-pushes.

## Work on it

```
npm install
npm test                 # sync, to-dos, import and connector tools
npm run dev              # the interface in a browser, with sample pages
npm run tauri dev        # the real app
npm run tauri build      # Windows installer
npm run tauri android build -- --apk --target aarch64
```

`core/` is shared by the app and the connector. `src/` is the interface, `src-tauri/` the native part, `connector/` the Cloudflare Worker.

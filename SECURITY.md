# Protecting classroom data

## Before a lesson

- Use a fresh checkout for demonstrations. The normal data directory is `data/`. The `PULSE_DATA` setting can move it elsewhere. Keep that directory, its backups and the initial teacher password outside any shared folder.
- For a local trial, start with `python3 server.py --tunnel --open` and leave the tunnel provider unselected. The teacher server binds to loopback. Running without `--tunnel` allows connections on other network interfaces.
- For a remote lesson, use the student gateway in Pulse. Share the student link only with intended participants. Never forward the teacher port through an external tunnel.

## Credentials and records

- The macOS launcher enables a Keychain lookup for optional OpenAI grading. Other configurations can use a server-side environment variable. Keep credentials out of browser code, lesson JSON, screenshots and Git.
- Configure ngrok through its local agent. Do not paste an agent token into startup scripts or support requests.
- Treat databases, exported reports, recordings, chat, backups and live lesson URLs as private. Check staged files and history before sharing a repository. Ignore rules do not remove previously tracked files.
- If a credential was exposed, revoke or rotate it with the provider. Removing the latest copy alone cannot invalidate it.

## Report a concern

Use GitHub’s **Report a vulnerability** option if available, or contact the maintainer through an established private channel. If neither is available, request a private contact method without disclosing the issue. Include the commit, affected workflow and a description using fictional data. Never post credentials, real student work or identifying screenshots in a public issue.

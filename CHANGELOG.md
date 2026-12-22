# Changelog

All notable changes to the Portcullis Hub. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Security
- **A template source URL's credential no longer leaks.** `https://user:token@host/repo` (a private template repository) used to reach git's argv (visible in `ps` and `/proc`), the clone's `.git/config`, `state.yaml`, `GET /api/sources` and, through git's output, the Hub log. The Hub now splits the credential off the URL when the source is added, keeps it in `<data>/source-credentials/<name>.json` (0600, directory 0700; removed with the source) and hands it to git only through a credential helper that reads the git process's environment, scoped to the source's scheme and host (clone and every sync). `GET /api/sources` shows URLs without user info, query or fragment, and git's output is scrubbed before it is logged. Source URLs that can't be kept secret are refused with fixed text that never echoes them: user info on `http://` (use `https://`), a password on `ssh://` (use an SSH key), any query or fragment, and user info with control characters or invalid UTF-8. To change a source's token, add it again with the same name and URL and the new credential: the Hub checks it with `git ls-remote` and replaces the stored one, leaving the source and its apps as they are (the default source included).

# Keyholder privacy policy

Last updated: 22 December 2026

Keyholder is an Atlassian Forge app made by Kopano Kheswa (Mémoire Create). This page explains what
data Keyholder uses and where it is kept.

## What Keyholder reads

When an admin runs a scan, or when someone uses Keyholder or its Rovo agent, Keyholder reads, from
your own Atlassian site only:

- Jira issues, comments, epics, components and labels in the projects you scan
- Confluence pages and labels used for handover guides
- The names and Atlassian account IDs of the people who worked on those issues and pages, so it can
  show who holds knowledge in each area

Keyholder only reads what the signed-in person is allowed to see, and the Ask box and MCP tools only
answer from guides that person can read.

## Where data is kept

- Scan results (areas, risk levels, the resilience score and its history) are kept in Forge storage,
  which Atlassian hosts for your site.
- Handover guides are saved as pages in your own Confluence, and handover requests as tasks in your
  own Jira.
- Keyholder has no servers of its own and sends no data outside Atlassian. It does not use any
  outside AI service: the interview runs on Atlassian Rovo.
- Keyholder removes things that look like passwords, tokens and keys before it saves a guide.

## How long data is kept

Scan results stay in Forge storage until a newer scan replaces them or the app is uninstalled.
When Keyholder is uninstalled, Atlassian deletes its Forge storage. Guides and tasks in your Jira and
Confluence stay there until you delete them, like any other page or issue.

## Sharing

Keyholder does not sell, share or send your data to anyone. The developer has no access to your
site's data. If an admin turns on log sharing in Atlassian admin, Atlassian may share the app's
error logs with the developer to help fix problems.

## MCP tools

If an admin turns on "Expose tools to MCP-compatible apps", an AI app the person connects (such as
Claude, Cursor or VS Code) can call Keyholder's three read-only tools as that person, through
Atlassian's MCP server. What that AI app does with the answers is covered by that app's own policy.

## Contact

Questions about this policy: open an issue at https://github.com/kopano92-afk/keyholder or use the
support contact on Keyholder's installation page.

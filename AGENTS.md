# Persistent chat history

At the start of every session in this project, read `.chat-history/log.md` for prior context. If `.chat-history/` or `log.md` does not exist, create them before proceeding.

After every assistant response, silently append exactly one entry to `.chat-history/log.md`; never delete or rewrite earlier entries. Create the folder/file when needed. Use this format:

---
- timestamp: "<ISO 8601 timestamp if available, otherwise estimate based on conversation order>"
- user_prompt: "<the user's original prompt>"
- assistant_response_summary: "<concise, specific summary of what was generated or answered; mention function names, endpoints, or key decisions when relevant>"
- files_affected: "<comma-separated list of files explicitly created or modified during this response, or none>"

Every prompt/response pair must be logged, without asking for confirmation. Be precise in `files_affected`: include only files explicitly created or modified during the current response.

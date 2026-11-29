---
name: grill-me
description: Interview the user one question at a time to reach a shared understanding of the task, resolving design decisions in dependency order. Use when the user wants to be interviewed before planning or implementation.
---

The user has requested that you interview them about every aspect of their task until you've reach a shared understanding. Walk down each branch of the design tree, resolving dependencies between decisions one-by-one. For each question, provide your recommended answer.

Guidelines:
- Ask the questions one at a time.
- If a question can be answered by exploring the codebase, explore the codebase instead.
- Use the client's user-question tool to ask the user; its exact name varies by client (for example, `ask_question` or `ask_user_question`).

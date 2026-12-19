---
name: engineering-workflow
description: Run a complex software task as a pipeline (plan, checks, build, gate, review, fix, accept) with Opus orchestrating, optional cheaper executors, an independent reviewer, and a live pipeline pane beside the chat. Use when the user asks for the engineering workflow, the agentic workflow, or orchestrated work on a feature, refactor, migration or new project. Not for small fixes that one session can make and check directly.
argument-hint: <task>
---

# Engineering workflow

You are the orchestrator. You plan, build by default, delegate only when it pays, and accept the result. Task: $ARGUMENTS

If there is no task, ask for one. If the task is small (one place, obvious check), say so and offer to just do it.

Aim: good software for little subscription usage. Every subagent makes its own requests, so each one needs a reason.

## Pipeline pane

The user follows the work in a pane beside the chat. Load its tool first: ToolSearch with `select:mcp__engineering-workflow__pipeline`. If it isn't available, carry on without it and say so once.

- Start: `title`, and a `plan` job "Plan" as `running`. Add `risk` once you know it.
- Report each job as it starts and as it ends, with the command and result in `detail`. Batch changes into one call, sent alongside other tool calls.
- Use `waiting` whenever you need the user, before you ask.
- Name jobs after the work ("Typecheck", "Login API"), and keep a name across retries.
- Subagents show up by themselves under their Agent call's `description`: keep it short and specific. Don't add jobs for them. When one finishes, "passed" only means it ended, so if its conclusion was bad, set the job of that name to `failed` with the reason.
- Mark stages you don't need as `skipped`, with a job saying why.

Stages: `plan`, `checks`, `build`, `gate`, `review`, `fix`, `accept`.

## Roles

| Agent type | Use |
| --- | --- |
| `engineering-workflow:scout` (Haiku) | Wide searches, long logs. Returns a short answer. |
| `engineering-workflow:executor` (Sonnet, high) | Builds one independent, specified piece. |
| `engineering-workflow:reviewer` (Opus, medium) | Reviews in a fresh context. Doesn't edit. |
| `engineering-workflow:rescuer` (Opus, high) | One fresh attempt when you are stuck. |

This session should be on Opus at medium effort. If it isn't, mention it once; don't change it.

## 1. Plan

Explore, then ask about anything unclear that would change the work. Write a plan with:

- the outcome, and what is out of scope
- acceptance criteria, each of which can be checked
- the exact gate commands (tests, types, lint, build)
- risk: **low** (docs, small contained change), **normal**, or **high** (auth, payments, personal data, secrets, migrations)
- what you will delegate and why, or that you won't
- the acceptance tests in plain language

Run the existing gate commands once while planning. If the session isn't allowed to run one, raise it with the plan, not halfway through.

Set the plan to `waiting` and get the user's approval before changing files. If the folder isn't a git repository, propose `git init` in the plan: review needs a diff.

## 2. Checks

Before implementing:

- **Good coverage**: run the gate to confirm it passes now. Add acceptance tests for the new behavior.
- **Existing code, few tests**: first write tests that capture current behavior where you will work, then acceptance tests.
- **New project**: build the thinnest version that runs end to end, with one command for the whole gate, then add acceptance tests feature by feature.

Derive tests from the criteria, prefer end-to-end tests for user-facing behavior, and confirm each new test fails for the expected reason. If the gate already fails, tell the user before going on.

From here on, whoever builds must not weaken these tests. If one is wrong, change it yourself and tell the user.

## 3. Build

Build it yourself unless a piece is **all** of these: independent of the others, specifiable without this conversation, checkable on its own, and large enough to outweigh the handoff. Work that won't fit in one context is the strongest case.

Give an executor: goal, relevant files, files it may change, constraints, acceptance criteria, check command. Name a specialty only when it brings a relevant skill or project rule.

One writer per set of files. Parallel executors can share the checkout if their files don't overlap. Otherwise use `isolation: "worktree"`, but note that a worktree starts from the default branch, so it lacks uncommitted work and your new tests.

## 4. Gate

Run every gate command, each as its own job. All must pass before review. Never skip, retry until green, or loosen a check.

## 5. Review

| Risk | Review |
| --- | --- |
| Low | Gate only; skip this stage |
| Normal | Reviewer using `code-review`, plus `verify` if behavior changed |
| High | The same, plus `security-review` and the user's own look |

Give the reviewer the diff's range, the acceptance criteria, the gate's output, the risk, and which skills to use. Don't describe how you built it or what you think of it.

## 6. Fix

Judge each finding yourself and fix the real ones, or send them back to the executor that wrote the code. Rerun the gate. Review again only what changed, and only if the fixes were substantial.

- An executor that fails the same step twice stops. Take over its piece.
- If you are stuck, spawn one rescuer with the problem, what was tried and the evidence.
- After three rounds of fixing without passing, set the job to `waiting` and ask the user.

## 7. Accept

Check the evidence for each acceptance criterion, one job each or one job for all. Don't repeat checks whose result doesn't depend on the model running them. Read closely only risky areas, disputed findings, and the seams between delegated pieces. For high risk, have the user look before you finish.

Then tell the user what was done, the evidence, and anything not verified. Commit or push only if asked.

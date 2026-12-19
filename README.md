# Engineering Workflow for Claude Code

A [Claude Code](https://code.claude.com/docs) skill that takes a complex software task from plan to accepted result, with a live panel showing each step.

One capable model plans the work and usually builds it. Automated checks must pass before anything is reviewed, and the review is done by an agent that didn't see the code being written. Other agents join only when the work justifies the extra tokens.

> **Early version (0.2.0).** It has been tried on one small practice project, not yet on real work. See [What has been tested](#what-has-been-tested).

## When to use it

Use it for features, refactors, migrations and new projects that span several files, start with unclear requirements, or would be costly to get wrong.

For a small fix with an obvious check, use an ordinary Claude Code session. The skill will suggest that itself.

## Install

You need Claude Code with access to Opus, Sonnet and Haiku. The skill was tested with Claude Code 2.1.352.

```bash
git clone https://github.com/jkpm/agentic-engineering-workflow.git ~/.claude/skills/engineering-workflow
```

Keep the folder name `engineering-workflow`, because the skill refers to its agents and panel by that name. Then start a new Claude Code session.

To update it later:

```bash
git -C ~/.claude/skills/engineering-workflow pull
```

## Use

Start a session on Opus at medium effort, since the skill can't change the main session's model. Then describe the task:

```text
/engineering-workflow Add password reset by email, with rate limiting
```

| Command | What it does |
| --- | --- |
| `/engineering-workflow <task>` | Starts the workflow |
| `/pipeline` | Reopens the panel |

You can also ask for "the engineering workflow" in plain language. Claude is told to wait for your approval of the plan before changing files, and to commit or push only if you ask.

## How it works

```mermaid
flowchart TD
    Plan["Plan, then you approve it"] --> Checks --> Build --> Gate
    Gate -->|passes| Review
    Gate -->|fails| Fix
    Review -->|problems found| Fix
    Fix --> Gate
    Review -->|clear| Accept
    Gate -.->|low risk| Accept
```

1. **Plan.** Claude explores the code, asks about anything unclear, and proposes the outcome, the acceptance criteria, the check commands and a risk level.
2. **Checks.** Acceptance tests are written before the code, and each must first fail for the right reason. If existing code has few tests, its current behavior is captured first. A new project starts as a minimal version that runs end to end.
3. **Build.** The main session builds. It hands over a piece only if that piece is independent, can be specified and checked on its own, and is large enough to be worth the handoff.
4. **Gate.** Tests, type checks, lint and build must all pass.
5. **Review.** A separate agent looks for problems, given the diff, the criteria and the gate output, but not an account of how the code was built.
6. **Fix.** The main session decides which findings are real, has them fixed and runs the gate again. After three rounds without passing, it stops and asks you.
7. **Accept.** Each criterion is checked against evidence. You get a summary that includes anything left unverified.

The risk level set in the plan decides how much review a change gets:

| Risk | Examples | Review |
| --- | --- | --- |
| Low | Documentation, small contained changes | Gate only |
| Normal | Most features and refactors | Gate and code review, plus running the app if behavior changed |
| High | Sign-in, payments, personal data, secrets, migrations | All of that, a security review, and your own look |

### Agents

| Agent | Model and effort | Job |
| --- | --- | --- |
| Orchestrator (your session) | Opus, medium | Plans, builds by default, judges findings, accepts the result |
| `scout` | Haiku, medium | Searches code and reads long logs |
| `executor` | Sonnet, high | Builds one well-defined piece, and stops if the same step fails twice |
| `reviewer` | Opus, medium | Reports problems without fixing them |
| `rescuer` | Opus, high | Makes one fresh attempt when the others are stuck |

To change a model or effort level, edit the agent's file in [`agents/`](agents).

## The panel

The panel opens beside the chat when a run starts, and shows the seven stages with a card for each job. Select a card to see its details. For an agent, that includes the task it was given, its recent tool calls, its report, and a button to open its full conversation.

- **Agents appear automatically**, recorded by hooks that use no model tokens.
- **Other jobs**, such as the plan and each gate command, are reported by the main session. If it forgets one, the panel won't show it.
- **"Passed" on an agent** means that it finished normally, not that its work is correct.

### Token counts

Each agent's tokens are shown in two parts:

- **Own work**: its task, what it read and what it wrote.
- **Shared start**: what Claude Code loads into every agent before its task, such as the system prompt, tool definitions and skill descriptions.

In our runs, the shared start was about 30,000 tokens in a plain terminal session and 46,000 in a desktop session with many connected tools. For a short task that can outweigh the work itself, which is one reason the skill doesn't delegate by default.

Totals come from Claude Code's reported usage, and figures marked ≈ are estimates. The main session's own tokens aren't included, so use `/usage` for those.

## Why it works this way

The workflow combines published guidance with a few rules of our own. Most of the figures below are Anthropic's internal results, which it describes as directional rather than guaranteed.

**Start simple, and delegate for a reason.** [Anthropic](https://www.anthropic.com/research/building-effective-agents) and [Google](https://antigravity.google/docs/learn/choosing-an-agent-pattern/) both advise trying the simplest setup before adding agents. In [Anthropic's cost measurements](https://platform.claude.com/docs/en/about-claude/models/optimizing-for-cost-and-intelligence), delegating came out ahead in only two situations: work too large for one context window, and routine work where a few tasks cost far more than the rest. In [one developer's benchmark](https://akitaonrails.com/en/2026/04/25/llm-benchmarks-vale-a-pena-misturar-2-modelos/), no planner and executor pairing scored higher than the strong model alone, although one tied with it.

**Let Opus build, and use Sonnet for well-defined pieces.** On [one coding benchmark](https://platform.claude.com/docs/en/about-claude/models/optimizing-for-cost-and-intelligence), Opus at low effort matched Sonnet at high effort (87.4% and 87.6% of tasks solved) at almost the same cost. On a second, Opus at medium effort scored 86.6% and Sonnet at high 77.8%, with Sonnet costing about 40% as much.

**Write the tests first, and protect them.** The [Claude Code team](https://claude.dev/blog/how-the-claude-code-team-thinks-about-verification/) favors end-to-end tests, because they are hard to pass with a broken feature. It also argues that a change must not be able to alter the check that judges it. Here that is an instruction to the agents, not a technical block.

**Run the gate before the review.** [One study](https://arxiv.org/abs/2610.01023) (a preprint) found that most of the weaker reviewers it tested judged code better when given official test results. Real projects rarely have tests that decisive, so good acceptance tests matter.

**Review with fresh eyes, and let one agent write.** [Anthropic's guidance](https://code.claude.com/docs/en/best-practices) is that handing over a task doesn't produce a smarter answer, but a reviewer who hasn't seen the reasoning does help. [Cognition](https://cognition.com/blog/multi-agents-working) reports the same benefit, and finds that multi-agent work goes best when only one agent writes. This skill relaxes that slightly, allowing one writer per set of files.

**Don't save effort on review.** When searching for defects, Opus scored [34 points lower](https://platform.claude.com/docs/en/about-claude/models/optimizing-for-cost-and-intelligence) at low effort than at medium.

**Know when to stop.** The limit of three rounds follows the [Claude Code team's practice](https://claude.dev/blog/how-the-claude-code-team-thinks-about-verification/) of bringing in a person when a check still fails by then.

The delegation checklist, the risk levels and the two-failure limit for executors are our own judgment. Model choices will date fastest, so revisit them when new models are released.

## Limits

- **Most rules are instructions, not enforcement.** The scout and reviewer have no file-editing tools, but they can still run shell commands.
- **For unattended runs, add your own protection**, such as deny rules, a sandbox and required CI. [Rethinking Claude Code best practices](https://claude.dev/blog/rethinking-claude-code-best-practices) explains the options.
- **It usually costs more than a plain session.** Every agent makes its own model requests.

## What has been tested

Checked in December 2026:

- The six automated tests pass, and the code passes a strict TypeScript check.
- One full run built a small Node module and command-line tool, with one executor and one reviewer. It cost about $1.38 at API list prices, and the task was too small to need this workflow.
- Token counts matched Claude Code's own request log in a run with two scouts.
- The panel was checked by eye in the desktop app at version 0.1.0.

Not yet tested: real projects, executors working in parallel, the rescuer, high-risk reviews, and how the token counts look in the desktop app.

## Development

| Path | Contents |
| --- | --- |
| [`SKILL.md`](SKILL.md) | Instructions for the main session |
| [`agents/`](agents) | The four agents |
| [`hooks/`](hooks) | The panel, its hooks and its tests |
| [`types/`](types) | The data the panel stores |

After a change, run these from the repository folder:

```bash
claude plugin validate .
claude plugin test .
```

Running `tsc` directly reports missing modules, because the panel's types come from Claude Code and aren't included in this repository.

## License

[GNU General Public License v3.0](LICENSE). You can use, change and share this skill, but if you distribute it or a version based on it, you must do so under the same license and make the source available.

# Context summary latency and integrity

Core owns compression. Bind low for the summary when advertised, keeping the original
model selection on the main turn. Request one concise summary of decisions, progress,
constraints, unresolved requests and verified next steps. Preserve explicit compact
instructions. With low available cap generation at 4096 tokens, subject to model limits.
Keep the existing ceiling for models with other reasoning controls. A partial output
at the length limit cannot replace history or trigger an identical automatic retry.
Existing context-overflow reselection and cancellation rules still apply.

```text
active history → summary request → validate finish and text → persist boundary → replace history
                                 ↘ cancelled or incomplete → keep active history
```

Desktop live and mobile replay share the existing timeline. Verify the compact binding
is independent, overrides survive, and a partial summary fails before persistence.

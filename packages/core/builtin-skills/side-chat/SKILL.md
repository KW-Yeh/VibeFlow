---
name: side-chat
description: Open a side chat for the person — a fork of this VibeFlow card's conversation in its own terminal beside the card, where they can ask aside questions or try another direction without touching this conversation. Use when the person asks for a side chat, a fork or branch of the conversation, a parallel chat, or says "開個 side chat", "開 side chat", "分岔對話", "分岔一下", "另開一個對話", "fork this conversation". Not for creating another card, and not for a sub-agent you run yourself.
---

# Side chat

Talk to the person in their language.

The fork is made by VibeFlow, not by you. Run the board CLI once from your shell:

```sh
if [ -n "$VIBEFLOW_CLI_LOADER" ]; then
  node --experimental-strip-types --import "$VIBEFLOW_CLI_LOADER" "$VIBEFLOW_CLI" task fork
else
  node "$VIBEFLOW_CLI" task fork
fi
```

It prints one JSON line and returns at once. Then:

- `inWorkspace: true`: tell the person the side chat is open beside this one, holding the
  conversation up to now. Carry on with what you were doing, if anything.
- `inWorkspace: false`: the card's workspace already shows four terminals, so the side chat
  is only on the 終端機 page. Say so.
- An `error` object: tell the person its `message`. `NOT_SUPPORTED` means this card does not
  run Claude Code; `HOST_NOT_RUNNING` means the VibeFlow host is down.

When `VIBEFLOW_CLI` is not set, the board is read-only for this session: say that VibeFlow
cannot open a side chat from here, and that they can use 分岔對話 on the card instead.

Do not fork more than once per request, and never fork on your own initiative.

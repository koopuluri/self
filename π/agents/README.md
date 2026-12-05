# agents

π is the root agent. Each child owns a responsibility, its callable operations and any brief, memory or children it needs. A call can be ordinary code. Agents share work by calling the owner, not by copying a prompt or reaching into its database.

- [process-message](process-message/README.md) interprets a writer message and coordinates its next step through `processMessage`.
- [manage-threads](manage-threads/README.md) reads or changes work through `manageThreads` and lists its state through `composeStatus`.
- [update-thread](update-thread/README.md) maintains one resumable card through `organizeThreads`.
- [consume](consume/README.md) scouts on its existing schedule and exposes saved finds through `consume_shelf`.
- [tweet](tweet/README.md) selects and drafts posts; its publication path requires approval of the exact preview.
- [organize-information](organize-information/README.md) owns stream retrieval and the derived index. `view_image` reads a visible image, and `query_stream` searches visible beats and episodes by words and meaning.

The [root agent](../api.mjs) exposes shared operations and connects the child APIs to the existing tools. The [host](../host/README.md) runs one process and holds private platform adapters. There is no second services API or generic permission to call every operation.

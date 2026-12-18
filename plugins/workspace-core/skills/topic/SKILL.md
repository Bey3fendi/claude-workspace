---
name: topic
description: Pick up a topic where the last session left it - its Resume here block, decision titles and the changes recorded since. Run by the developer only.
argument-hint: "<topic>  (none: list the topics)"
disable-model-invocation: true
---

# Pick up a topic

Topic: $ARGUMENTS

workspace-core appends what it loaded below: the topic's "Resume here" block from its status file, the titles of its decisions, and the changes recorded since the block was written. It also makes this the conversation's current topic.

## Steps
1. **Nothing loaded** (the text below lists topics, says a name matched several, or says this project has no topics): show that list or message as is, ask which topic in one line, and stop.
2. **Read only the files on the block's `Files:` line.** Do not search for others yet. A decision whose title matters to the next step: read that section of the topic's decisions.md.
3. **Changes recorded since the block** are facts the block does not know yet. Say in one line if they change the picture.
4. **Open question** in the block (not "none"): restate it word for word, with its options, and wait for the answer. Do nothing else.
5. **No open question:** say in at most three lines where the topic stands (goal, verified, next), then start the `Next:` step. If that step needs a decision only the user can make, ask it instead.

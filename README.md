# Claudia Peek

Claudia peeks over the prompt box in the Claude desktop app and acts out what Claude is doing. You can boop her nose.

![Claudia peeking](docs/peek.gif) ![Claudia getting booped](docs/boop.gif) ![Claudia dancing](docs/dance.gif)

## Install

In the desktop app, click **+** next to the prompt box, then **Plugins**. Choose **Add marketplace**, enter `duke-arioch/claudia-peek`, then choose **Add plugin**.

At the prompt of a terminal session:

```
/plugin install claudia-peek --marketplace duke-arioch/claudia-peek
```

From a shell:

```
claude plugin install claudia-peek --marketplace duke-arioch/claudia-peek
```

She appears in new sessions. In a session that is already open, run `/reload-plugins`.

She draws only in the desktop app's Code tab, not in a terminal or on a phone. She was built and tested on Windows with Claude Code 2.1.345. She should work on a Mac, but nobody has tried that yet.

## What she does

| When | Claudia |
| --- | --- |
| Claude reads or searches files | reads |
| Claude edits files | types |
| Claude runs a command | talks into her mic |
| Claude works on anything else | thinks |
| Something fails | facepalms |
| A turn of a minute or more ends well | dances |
| Nothing happens for 10 minutes | falls asleep |
| Claude waits for you | chimes and calls you over, her lips in time with the words |
| Your mouse is over her | watches it, warily near her nose |
| You click her nose | objects |

## Commands

| Command | Effect |
| --- | --- |
| `/claudia on`, `/claudia off` | Shows or hides her |
| `/claudia sound voice` | She chimes, then speaks (the default) |
| `/claudia sound chime` | Chime only, and silent boops |
| `/claudia sound off` | No sound |
| `/claudia dance` | Plays a pose. `/claudia` alone lists them all |

## Changing her

`tools/draw.py` draws her and writes `hooks/frames.ts`. `tools/chime.py` writes the chime. `tools/lips.py` times her mouth to each spoken line with [Rhubarb Lip Sync](https://github.com/DanielSWolf/rhubarb-lip-sync) and writes `hooks/lips.ts`. Run it again after changing a line. Run the tests with `claude plugin test .`

## Credits

Claudia is an open character by anabology ([claudia.gallery](https://claudia.gallery)). This is a fan-made mod, not an official Claudia or anabology release.

The code and pixel art were made with Claude. Her mouth timings come from Rhubarb Lip Sync by Daniel Wolf. Her voice is AI-generated: Qwen3-TTS copied it from her spoken lines in FABLE and performed each phrase of her lines. No audio from the film is included.

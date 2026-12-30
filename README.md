# english-helper

A [Claude Code](https://claude.com/claude-code) plugin for Russian speakers who want to write their prompts in English. It works inside the prompt box and never holds a prompt back: you can always send Russian.

[Описание на русском](README.ru.md)

![A Russian draft with its translation above, and an English draft with hints beside the Russian words](assets/demo.png)

## What it does

- **You forgot a word.** Type it in Russian inside an English prompt and pause: the translation appears beside it. Once you have looked a word up twice, only its first letters are shown, so you have to recall the rest.
- **You wrote the whole prompt in Russian.** Press Enter to send it as it is. If you pause instead, the English version appears above the prompt box: press Tab to replace your text with it, or retype it yourself.
- **You want a mixed prompt in English.** Tab replaces the whole prompt with its English version there too.
- **You wrote it in English.** The prompt goes at once. If it has a mistake, the corrected sentence appears above the prompt box with a short explanation in Russian.
- **You want to know what to work on.** `/english` shows, week by week, how much you write in English and how many of your checked prompts had a mistake. It lists the kinds of mistakes you made in the last 4 weeks (articles, prepositions, verb forms, word order and others) and gives advice on the most frequent one. It also shows the words you look up most and your latest corrections.

```
Week of     Prompts  In English  On your own  With a mistake
2026-12-14       10      80%            50%             80%

Your mistakes in the last 4 weeks:
  3  articles            merge the linter
  1  prepositions        wait for the build

Work on articles: 3 of 4 mistakes.
```

Only the main mistake of a prompt is counted, and translations inserted with Tab are not counted at all. The kind of each mistake is chosen by the model, so treat the counts as a guide.

Tab works once the translation has arrived, and not in a prompt with an attachment, because replacing the text would lose the attachment. Code, paths, quoted text and slash commands are left alone. The target is British English: American spellings are reported as mistakes.

## Install

At the prompt of a terminal session:

```
/plugin install english-helper --marketplace bogdanmg4/english-helper
```

Or from a shell:

```
claude plugin install english-helper --marketplace bogdanmg4/english-helper
```

Tested with Claude Code 2.1.358 in the terminal on macOS. Other versions, systems and the desktop app have not been tested.

## What it sends and stores

- Translations and checks are made by Claude Haiku through your own Claude Code session, and count towards your usage. A draft with Russian in it is sent when you pause for 0.4 seconds, before you press Enter. English prompts of three words or more are sent for a check after you submit them.
- The words you looked up, daily counts of prompts and of kinds of mistakes, the latest example of each kind and your last 10 corrections are kept on your computer, in Claude Code's plugin storage. The plugin has no server and no analytics.

## Development

```
claude plugin validate .
claude plugin test .
```

The instructions for the model are the `TRANSLATE` and `CHECK` constants in [`hooks/register.tsx`](hooks/register.tsx).

## Licence

[MIT](LICENSE)

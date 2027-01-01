# Pulse · English with Antony

**Run an English lesson from your own computer.** Pulse lets a teacher prepare a quiz, follow students’ answers during class and turn mistakes into the next practice activity. Students use a browser. The teacher runs a Python server with a local SQLite database.

I built Pulse for my online English classes. In a listening lesson, I want students to try the task by ear before they see the transcript. I also want to know *why* they picked a distractor. Pulse lets me keep the script hidden during the attempt, then bring it back for discussion.

[Try a three-question lesson](#try-a-three-question-lesson) · [Development and tests](CONTRIBUTING.md) · [Data and credentials](SECURITY.md) · [Инструкция на русском](ИНСТРУКЦИЯ.txt)

## A lesson in Pulse

| Stage | What the teacher does | What the student sees |
| --- | --- | --- |
| Prepare | Import a JSON quiz, check its answer key and optionally attach recordings. | A draft stays with the teacher. |
| Teach | Start the activity and follow attempts in the live monitor. | Questions, playback controls for attached audio and a way to submit answers. |
| Review | Open the transcript for review after listening. | After submission, the released script and vocabulary for the lesson. |
| Follow up | Use the error review and student history to plan practice. | A targeted follow-up instead of repeating the whole test. |

The interface is primarily in Russian. Lesson content can be in English. The examples below give the exact Russian labels to look for.

## Start a local session

Use Python 3.10 or newer with SQLite and a current browser. Run the commands from the repository root. The compiled interface is included. You do not need Node.js, an AI key or a tunnel account for this walkthrough.

**macOS or Linux**

```sh
python3 server.py --tunnel --open
```

**Windows with the Python launcher**

```powershell
py -3 server.py --tunnel --open
```

Here `--tunnel` binds the teacher server to loopback and enables a separate student gateway. Leave the provider unselected for a local trial. No external tunnel starts with the commands above. Without this flag, the server listens on all network interfaces.

1. Open [the teacher dashboard](http://127.0.0.1:3000/) if the browser does not open automatically. Use the address printed in the terminal if the port differs.
2. Sign in with the initial password in `data/teacher.txt`. A fresh database includes demonstration activities.
3. Keep the terminal open during the lesson. Press Ctrl+C to stop the server. Students cannot access this local installation while it is offline.

## Try a three-question lesson

[**A change of plans · A2 · JSON**](docs/change-of-plans.json) is a short listening task with three questions, answer explanations and four English–Russian vocabulary entries. It includes a script for you to read aloud. No audio file is bundled.

1. Copy the JSON from the link above. Open [the import page](http://127.0.0.1:3000/import.html) and expand **Вставить JSON вручную** (paste JSON).
2. Paste the text, select **Проверить файл** (validate) and check the three answers. Tick the review checkbox and select **Создать черновик и открыть редактор** (create draft and open editor).
3. Activate the activity and open its student link in a separate private browser window on the same computer. Use a fictional name. Keep the teacher screen private.
4. Read the message twice. Submit the student answers, then enable script review from the teacher account.

> I'm running late. We said five, but I can't get there until six. Meet me outside the library. We can walk to the café from there.

**Discussion prompt** — A student chooses *six* for the original meeting time. Ask, “Which words tell you what we agreed on first?” Then have the student leave a new voice message changing the time and place.

## Project history

The linked changes show how classroom tasks translate into implementation and tests.

- [Listening review #19](https://github.com/AnatoliyBurdasov/Pulse/pull/19) puts mistakes beside the recording script.
- [Student history #22](https://github.com/AnatoliyBurdasov/Pulse/pull/22) brings a learner’s work together in one row.
- [Import matching #24](https://github.com/AnatoliyBurdasov/Pulse/pull/24) handles duplicate downloads renamed with a `(1)` suffix.

## Development priorities

Proposed next steps include making the listening workflow easier to try, expanding the English interface guide and adding more tests for vocabulary matching and transcript visibility. See the [contributor guide](CONTRIBUTING.md) for a map of the code and reproducible checks.

## Maintainer and license

Maintained by [Anatoliy Burdasov](https://github.com/AnatoliyBurdasov) · English with Antony.

Copyright © 2026–2027 Anatoliy Burdasov. Original Pulse software is licensed under the [GNU Affero General Public License, version 3 only](LICENSE) (`AGPL-3.0-only`). You may use the software commercially. If you modify it and let users interact with that version over a network, you must prominently offer those users access to the corresponding source at no charge, as described in section 13.

The [teaching materials notice](TEACHING-MATERIALS.md) identifies separate lesson files and explains how to try the demo. The software license does not give you rights to other teachers’ lesson content or student records.

Bundled third-party components retain their own licenses. See the notices for the [interface](frontend/LICENSES.txt), [OCR tools](public/ocr/LICENSES.txt), [report fonts](report_fonts/LICENSE.txt) and [pypdf](vendor/pypdf/licenses/LICENSE).

# Working on Pulse

Start with the [local lesson](README.md#try-a-three-question-lesson) in a clean checkout. Use fictional learners and a disposable database for development. Never point a test session at a teacher’s working data directory.

## Find the relevant code

| Task | Start here | Check with |
| --- | --- | --- |
| Import and validate a lesson | [server.py](server.py), [public/import.js](public/import.js) | [test_audio_scripts.py](test_audio_scripts.py) |
| Match a phrase to a transcript | [frontend/vocabulary.js](frontend/vocabulary.js) | [test_vocabulary_ui.js](test_vocabulary_ui.js) |
| Control when students see scripts | [audio_scripts.py](audio_scripts.py), [server.py](server.py) | [test_vocabulary.py](test_vocabulary.py) |
| Review listening mistakes | [frontend/listening-review.jsx](frontend/listening-review.jsx) | [test_listening_review.py](test_listening_review.py) |

## Run focused checks

From the repository root, run the Python tests for import, storage and student visibility. On Windows, replace `python3` with `py -3`.

```sh
python3 -m unittest test_vocabulary test_audio_scripts test_listening_review
```

For vocabulary matching and the browser interface harness, use a current Node.js release.

```sh
node test_vocabulary_ui.js
```

For React changes, edit the source in `frontend/`. Rebuild the three bundles before running the UI checks. Review the generated diff alongside the source.

```sh
cd frontend
npm ci
npm run build
cd ..
```

## Review a classroom change

- Describe the teacher action, the expected student experience and what happened instead. Include a minimal synthetic example and the relevant browser or Python version.
- Keep older JSON lessons usable. When adding a question, include a clear `studentTip` explaining the answer and a likely mistake.
- For a change to script access, check a new attempt, a submitted attempt and a copied activity. A copy must start with its script closed.
- List the checks you ran and anything you could not verify. Keep screenshots free of student details and active lesson links.

For a sensitive report, follow [SECURITY.md](SECURITY.md).

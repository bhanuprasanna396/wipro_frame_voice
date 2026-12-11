# Framevoice

Framevoice is a browser-based voice assistant that can see the webcam, answer spoken questions, and respond when the user interrupts. The project uses the free tier of the Google Gemini Developer API. A Node.js server connects to Gemini Live with the default model `gemini-3.1-flash-live-preview`. The API key stays on the server. Live sessions send microphone audio and selected camera frames to Google.

The submitted benchmark received six spoken answers across three sessions. It did **not** meet the challenge latency targets: median time to first audio was **750 ms** (target: under 500 ms), and median interruption cancellation acknowledgment was **258 ms** (target: under 150 ms). The benchmark passed the strict visual transcript check on **2 of 6** answers. These figures come from the saved three-run benchmark; see the report for the measurement method, per-run results, and limitations. [Markdown report](REPORT.md) | [LaTeX report source](report.tex) | [Demo video](results/live-demo.webm) | [Raw measurements](results/live.json)

## Run locally

You need Node.js 22 or later, npm, desktop Chrome, a microphone, a webcam, and internet access. Create an API key in Google AI Studio and choose a project with free-tier quota for the model. Check the quota for your project before benchmarking. [AI Studio API keys](https://aistudio.google.com/apikey) | [Gemini API pricing](https://ai.google.dev/gemini-api/docs/pricing)

From the project directory, enter these commands one line at a time in Bash. Paste the key at the hidden prompt.

```bash
npm ci
read -rsp 'Gemini API key: ' GEMINI_API_KEY
echo
export GEMINI_API_KEY
npm start
```

Open **http://127.0.0.1:8080** in Chrome. The server binds to the loopback interface. To change the port, set `PORT` before startup. To select another compatible Gemini Live model, set `GEMINI_LIVE_MODEL` to a model available to your project.

## Try a conversation

1. Select **Automatic**, click **Start session**, and grant camera and microphone access. Wait for **Session ready**.
2. Hold an object in view and ask "What am I holding?" Pause for the answer. The page displays the assistant transcript, first-audio timing, and the number of frames forwarded.
3. While the assistant is speaking, replace the object and ask "What changed?" The same Gemini session supplies the conversational context for the follow-up.
4. Click **Stop** to close the session and release the devices.

**Click to talk** lets you set the turn boundaries yourself. Click **Begin question**, speak, and click **Send question**. If Automatic hears nothing, check whether the meter beside the microphone name moves as you speak. If it stays flat, check Chrome's selected input and the system microphone mute setting. If it moves, the **Session events** panel shows whether speech ended and whether the first response audio arrived.

## Test and reproduce the benchmark

Run the local checks from the project directory. The browser tests launch Chrome with virtual devices and a local test service. They use no Gemini quota.

```bash
npm test
npm run test:browser
```

With Framevoice still running, execute the hosted benchmark in a second terminal. Writing to a separate directory preserves the submitted results.

```bash
npm run bench -- --server http://127.0.0.1:8080 --runs 3 --video --out results/my-run
```

The benchmark uses the running server's Gemini key and consumes API quota. It supplies two recorded user questions and a changing camera scene to Automatic mode. Gemini generates every answer live. Each run starts a fresh session. Set `CHROME_BIN` if Chrome is installed under a different executable name.

Open `live.json` in the output directory for transcripts, retry counts, frame counts, and timings. With `--video`, `live-demo.webm` records the first session with input and output audio. A completed benchmark can return a nonzero exit code when it misses a latency target, lacks an interruption sample, or fails a visual-answer check. Inspect the JSON to see which condition failed.

## Submission files

- `server.js`, `providers.js`, `public/`, `scripts/`, and `test/` contain the application, benchmark tooling, and local regression checks.
- `REPORT.md` is the written implementation and evaluation report. `report.tex` is its LaTeX source.
- `results/live-demo.webm` is the recorded demo, and `results/live.json` contains its raw benchmark measurements.
- `package-lock.json` pins the npm dependency used by `npm ci`.

The latency and cancellation targets were not met in the submitted run. The saved measurements are reported as observed, including missing interruption samples and the benchmark's failed acceptance result.
